// @vitest-environment node
import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,readFile,rm,writeFile,access} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {IncomingMessage} from 'node:http';
import {createLibTVInstaller,extractLibTVRelease,LIBTV_RELEASE,localLibTVInstallRequest,managedLibTVPath} from '../libtv/install';
import {invokeFile,createLibTVClient} from '../libtv/client';
const dirs:string[]=[];
afterEach(async()=>{await Promise.all(dirs.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
async function setup(installed=false){
  const directory=await mkdtemp(path.join(os.tmpdir(),'studio-libtv-install-'));dirs.push(directory);
  const fetchImpl=vi.fn<typeof fetch>().mockRejectedValue(Error('offline'));
  const probe=vi.fn<(file:string,cwd:string)=>Promise<string>>(async()=> LIBTV_RELEASE.version);
  const recheck=vi.fn(async()=>{});
  const installer=createLibTVInstaller(directory,{supported:true,fetchImpl,probe,recheck,installed:async()=>installed});
  return {directory,fetchImpl,probe,recheck,...installer};
}
it('status is read-only, rejects arbitrary inputs and unsupported starts',async()=>{
  const f=await setup();
  expect(f.action('status').stage).toBe('idle');expect(f.fetchImpl).not.toHaveBeenCalled();
  for(const input of [{action:'start',url:'https://evil.invalid'},'start; echo hi',null,{},['start']])expect(()=>f.action(input)).toThrow();
  const no=createLibTVInstaller(f.directory,{supported:false,probe:f.probe,recheck:f.recheck,installed:async()=>false});
  expect(no.action('status').supported).toBe(false);expect(()=>no.action('start')).toThrow();
});
it('does not download, replace or probe a working installation',async()=>{
  const f=await setup(true);f.action('start');await f.wait();
  expect(f.action('status').stage).toBe('succeeded');expect(f.fetchImpl).not.toHaveBeenCalled();expect(f.probe).not.toHaveBeenCalled();expect(f.recheck).toHaveBeenCalledOnce();
});
it('deduplicates concurrent clicks, reports failure and permits retry with a fixed URL',async()=>{
  const f=await setup();f.action('start');f.action('start');await f.wait();
  expect(f.fetchImpl).toHaveBeenCalledOnce();expect(f.action('status').stage).toBe('failed');
  f.action('start');await f.wait();expect(f.fetchImpl).toHaveBeenCalledTimes(2);
  expect(f.fetchImpl.mock.calls[0]).toEqual([LIBTV_RELEASE.url,expect.objectContaining({redirect:'error',signal:expect.any(AbortSignal)})]);
  expect(f.probe).not.toHaveBeenCalled();await expect(access(managedLibTVPath(f.directory))).rejects.toThrow();
});
it('fails closed on oversized content, redirects and bad bytes; releases installation lock',async()=>{
  const f=await setup();
  f.fetchImpl.mockResolvedValueOnce(new Response('bad',{headers:{'content-length':'999999999'}}));
  f.action('start');await f.wait();expect(f.action('status').stage).toBe('failed');
  f.fetchImpl.mockResolvedValueOnce(new Response('bad'));
  f.action('start');await f.wait();expect(f.action('status').stage).toBe('failed');
  expect(f.probe).not.toHaveBeenCalled();expect(()=>extractLibTVRelease(new Uint8Array([1,2]))).toThrow();
  expect(()=>extractLibTVRelease(new Uint8Array(LIBTV_RELEASE.bytes))).toThrow();
  await expect(access(path.join(f.directory,'libtv-cli','install.lock'))).rejects.toThrow();
});
it('honors cross-process installation locks without deleting a lock owned by another process',async()=>{
  const f=await setup();const root=path.join(f.directory,'libtv-cli');await mkdir(root);await writeFile(path.join(root,'install.lock'),'other');
  f.action('start');await f.wait();expect(f.action('status').stage).toBe('failed');expect(f.fetchImpl).not.toHaveBeenCalled();
  expect(await readFile(path.join(root,'install.lock'),'utf8')).toBe('other');
});
it('refuses an installation directory junction instead of writing through it',async()=>{
  const f=await setup(),target=await mkdtemp(path.join(os.tmpdir(),'libtv-unrelated-'));dirs.push(target);
  const {symlink}=await import('node:fs/promises');
  await symlink(target,path.join(f.directory,'libtv-cli'),'junction');
  f.action('start');await f.wait();expect(f.action('status').stage).toBe('failed');expect(f.fetchImpl).not.toHaveBeenCalled();
  await expect(access(path.join(target,'bin'))).rejects.toThrow();
});
it('requires direct loopback peers and rejects remote hosts and forwarded requests',()=>{
  const request=(remoteAddress='127.0.0.1',localAddress='127.0.0.1',headers={})=>({headers,socket:{remoteAddress,localAddress}} as Pick<IncomingMessage,'headers'|'socket'>);
  expect(localLibTVInstallRequest(request(),'127.0.0.1:60219')).toBe(true);
  expect(localLibTVInstallRequest(request('::1','::1'),'[::1]:60219')).toBe(true);
  expect(localLibTVInstallRequest(request('10.0.0.2'),'127.0.0.1:60219')).toBe(false);
  expect(localLibTVInstallRequest(request('127.0.0.1','0.0.0.0'),'127.0.0.1:60219')).toBe(false);
  for(const headers of [{'x-forwarded-for':'127.0.0.1'},{forwarded:'for=127.0.0.1'},{'x-forwarded-host':'localhost'}])expect(localLibTVInstallRequest(request('127.0.0.1','127.0.0.1',headers),'127.0.0.1:60219')).toBe(false);
  expect(localLibTVInstallRequest(request(),'evil.invalid:60219')).toBe(false);
});
it('distinguishes an older installed CLI from a missing CLI and blocks unusable login',async()=>{
  const f=await setup();
  const call=vi.fn(async(args:string[])=>{if(args[0]==='--version')return '1.0.2\n';throw Error('unknown command');});
  const client=createLibTVClient(f.directory,call);
  expect(await client.state('refresh')).toMatchObject({installed:true,loggedIn:false,version:'1.0.2',error:expect.stringContaining('升级')});
  await client.state('login');expect(call.mock.calls.some(([args])=>args[0]==='login')).toBe(false);
});
// Explicit local evidence opt-in; normal CI never downloads or executes third-party binaries.
it.skipIf(!process.env.LIBTV_TEST_ARCHIVE)('installs the byte-pinned official archive privately and only probes its version',async()=>{
  const f=await setup();const bytes=await readFile(process.env.LIBTV_TEST_ARCHIVE!);
  expect(extractLibTVRelease(bytes).length).toBe(LIBTV_RELEASE.executableBytes);
  f.fetchImpl.mockImplementation(async()=>new Response(bytes,{headers:{'content-length':String(bytes.length)}}));
  f.probe.mockImplementation((file,cwd)=>invokeFile(file,['--version'],cwd,true));
  f.action('start');f.action('start');await f.wait();
  expect(f.action('status')).toMatchObject({stage:'succeeded',version:LIBTV_RELEASE.version});
  expect(f.fetchImpl).toHaveBeenCalledOnce();expect(f.probe).toHaveBeenCalledOnce();expect(f.recheck).toHaveBeenCalledOnce();
  expect((await readFile(managedLibTVPath(f.directory))).length).toBe(LIBTV_RELEASE.executableBytes);
},30000);
