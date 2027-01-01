import {createHash} from 'node:crypto';
import {lstat, link, mkdir, mkdtemp, open, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {unzipSync} from 'fflate';
import type {IncomingMessage} from 'node:http';
import type {LibTVInstallation} from '../libtvInstallTypes';

// Official /plugin page's 1.2.0 documentation and same-origin release, verified 2027-01-02.
// The stale latest manifest points to 1.0.2, which lacks the required status command.
// This is a reviewed byte pin, not a vendor signature. Never execute a remote installer.
export const LIBTV_RELEASE = Object.freeze({
  version: '1.2.0',
  url: 'https://liblibai-web-static.liblib.cloud/cli/1.2.0/libtv-windows-amd64.zip',
  sha256: '01e3bdf36c77d224593eef8fbca822aaa98ad79af0094d81d37f4aabf4b42247',
  bytes: 22701961,
  entry: 'libtv-win-x64/libtv.exe',
  executableBytes: 61017193
});
export const managedLibTVPath = (directory:string) => path.join(directory,'libtv-cli','bin','libtv.exe');

const loopback = (address?:string) => !!address && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address);
// Installation is more restrictive than ordinary Studio RPC. Do not trust forwarded headers.
export function localLibTVInstallRequest(request:Pick<IncomingMessage,'headers'|'socket'>, expectedHost:string) {
  let localHost=false;
  try { localHost=['127.0.0.1','localhost','[::1]'].includes(new URL('http://'+expectedHost).hostname); } catch { /* invalid */ }
  return localHost && loopback(request.socket.remoteAddress) && loopback(request.socket.localAddress)
    && !Object.keys(request.headers).some(name => name==='forwarded' || name.startsWith('x-forwarded-'));
}

export function extractLibTVRelease(bytes:Uint8Array) {
  if(bytes.length!==LIBTV_RELEASE.bytes || createHash('sha256').update(bytes).digest('hex')!==LIBTV_RELEASE.sha256)
    throw Error('发布包校验失败');
  const files=unzipSync(bytes,{filter:entry=>entry.name===LIBTV_RELEASE.entry && entry.originalSize===LIBTV_RELEASE.executableBytes});
  const executable=files[LIBTV_RELEASE.entry];
  if(!executable || executable.length!==LIBTV_RELEASE.executableBytes || executable[0]!==0x4d || executable[1]!==0x5a)
    throw Error('发布包格式无效');
  return executable;
}

async function privateDirectory(directory:string) {
  await mkdir(directory,{recursive:true,mode:0o700});
  const info=await lstat(directory);
  if(!info.isDirectory() || info.isSymbolicLink())throw Error('安装目录不可用');
}

type Options = {
  fetchImpl?:typeof fetch;
  supported?:boolean;
  // Host-only dependency injection; not accepted by the bridge or HTTP endpoint.
  probe(file:string,cwd:string):Promise<string>;
  installed():Promise<boolean>;
  recheck():Promise<void>;
};
export function createLibTVInstaller(directory:string,options:Options) {
  const supported=options.supported ?? (process.platform==='win32' && process.arch==='x64' && !process.env.JARVIS_LIBTV_EXECUTABLE);
  let state:LibTVInstallation={supported,stage:'idle',received:0};
  let active:Promise<void>|undefined;
  const root=path.join(directory,'libtv-cli');
  async function install() {
    let staging:string|undefined,lock:Awaited<ReturnType<typeof open>>|undefined;
    const lockPath=path.join(root,'install.lock');
    try {
      if(await options.installed()) {
        await options.recheck();
        state={supported,stage:'succeeded',received:0,message:'已检测到可用的 LibTV CLI，无需重复安装。'};
        return;
      }
      await privateDirectory(root);
      try { lock=await open(lockPath,'wx',0o600); }
      catch { throw Error('安装锁不可用'); }
      await privateDirectory(path.join(root,'bin'));
      staging=await mkdtemp(path.join(root,'install-'));
      const response=await (options.fetchImpl??fetch)(LIBTV_RELEASE.url,{redirect:'error',signal:AbortSignal.timeout(120000)});
      if(!response.ok || !response.body)throw Error('下载失败');
      const length=response.headers.get('content-length');
      if(length!==null && Number(length)!==LIBTV_RELEASE.bytes)throw Error('发布包大小不符');
      const chunks:Uint8Array[]=[];
      const reader=response.body.getReader();
      try {
        for(;;) {
          const {done,value}=await reader.read();
          if(done)break;
          const received=state.received+value.length;
          if(received>LIBTV_RELEASE.bytes)throw Error('下载超出限制');
          chunks.push(value);state={...state,received};
        }
      } finally { await reader.cancel().catch(()=>{});reader.releaseLock(); }
      state={...state,stage:'verifying'};
      const executable=extractLibTVRelease(Buffer.concat(chunks));
      state={...state,stage:'installing'};
      const candidate=path.join(staging,'libtv.exe');
      await writeFile(candidate,executable,{flag:'wx',mode:0o700});
      // Only a local version command, with isolated HOME. No account/model/network commands here.
      const version=(await options.probe(candidate,staging)).trim();
      if(!/(?:^|\s)v?1\.2\.0(?:\s|$)/.test(version))throw Error('CLI 版本探测失败');
      const destination=managedLibTVPath(directory);
      // Never overwrite an existing install (another process may have completed first).
      try { await lstat(destination);throw Error('安装目标已存在，请重新检测'); }
      catch(error) { if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error; }
      await link(candidate,destination);
      await options.recheck();
      state={...state,stage:'succeeded',version:LIBTV_RELEASE.version,message:'安装完成，已自动重新检测。'};
    } catch {
      state={...state,stage:'failed',message:'安装未完成，请检查网络和本机目录权限后重试；若有其他窗口正在安装，请先等待其完成。也可使用官方安装入口。'};
    } finally {
      if(staging)await rm(staging,{recursive:true,force:true}).catch(()=>{});
      if(lock) { await lock.close().catch(()=>{});await rm(lockPath,{force:true}).catch(()=>{}); }
    }
  }
  function action(input:unknown):LibTVInstallation {
    if(input!=='status' && input!=='start')throw Error('未知的 LibTV 安装操作');
    if(input==='start') {
      if(!supported)throw Error('当前宿主不支持自动安装，请使用官方入口');
      if(!active) {
        state={supported,stage:'downloading',received:0,total:LIBTV_RELEASE.bytes};
        active=install().finally(()=>{active=undefined;});
      }
    }
    return {...state};
  }
  return {action,wait:()=>active};
}
