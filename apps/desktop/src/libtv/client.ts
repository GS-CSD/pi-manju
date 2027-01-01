import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {access,mkdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {z} from 'zod';
import {LIBTV_CLI,LIBTV_PREFIX,LibTVError,seedanceReferenceLimit,PROVIDER_PROFILE_SCHEMA_VERSION,libtvManifest,
  type LibTVKind,type LibTVSpec,type LibTVStatus,type ProviderConnectionProfile,type DiscoveredModel} from '@jarvis/runtime/videoStudio/browser';
import {managedLibTVPath} from './install';
import type {VideoStudioProviderStore,VideoStudioService} from '../videoStudioService';

export type Invoke=(args:string[],cwd:string)=>Promise<string>;
export class CliExit extends Error {
  constructor(readonly watermarkMismatch=false,readonly terminalFailure=false){super('LibTV CLI failed');}
}
export const invoke:Invoke=(args,cwd)=>invokeFile(process.env.JARVIS_LIBTV_EXECUTABLE||path.join(homedir(),'.libtv',process.platform==='win32'?'libtv.exe':'libtv'),args,cwd);
export function invokeFile(file:string,args:string[],cwd:string,isolatedHome=false):Promise<string>{return new Promise((resolve,reject)=>{
  if(!path.isAbsolute(file))return reject(new CliExit());
  const env:NodeJS.ProcessEnv={};
  for(const name of ['HOME','USERPROFILE','TMPDIR','TEMP','TMP','PATH','SystemRoot','APPDATA','LOCALAPPDATA','LANG'])
    if(process.env[name])env[name]=process.env[name];
  if(isolatedHome)Object.assign(env,{HOME:cwd,USERPROFILE:cwd,APPDATA:cwd,LOCALAPPDATA:cwd});
  const child=execFile(file,args,{cwd,env,windowsHide:true,shell:false,encoding:'utf8',maxBuffer:8*1024*1024,
    // node --run owns its synchronous wait and must finish its remote writeback.
    timeout:args.includes('--run')?0:args[0]==='login'?300000:args[0]==='download'?180000:30000
  },(err,out,stderr)=>{
    if(!err)return resolve(out);
    let terminal=false;
    try{terminal=[3,4].includes(JSON.parse(out).status);}catch{/* unknown, never replay */}
    reject(new CliExit(/watermark|水印/i.test(stderr)&&/false/.test(stderr),terminal));
  });
  child.stdin?.end();
});}
export function json(out:string){
  try{return JSON.parse(out.trim());}catch{throw new CliExit();}
}
const safeKey=z.string().regex(/^[A-Za-z0-9][\w.-]{0,139}$/);
const label=z.string().trim().min(1).max(160).regex(/^(?!-)[^\u0000-\u001f=]+$/u);
const values=(field:any):string[]=>Array.isArray(field?.enum)?field.enum.map((v:any)=>v?.value??v)
  .filter((v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:._-]{1,32}$/.test(v)):[];
type Entry={key:string;name:string;kind:LibTVKind;remoteId:string};
type Snapshot={status:LibTVStatus;rows:Entry[]};

export function createLibTVClient(directory:string,override?:Invoke){
  const root=path.join(directory,'libtv-cli');
  // One resolver for status, login, catalog and all generation commands. Explicit host override wins.
  const call:Invoke=override??(async(args,cwd)=>{
    if(!process.env.JARVIS_LIBTV_EXECUTABLE){
      const managed=managedLibTVPath(directory);
      try{await access(managed);return await invokeFile(managed,args,cwd);}catch(error){
        if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      }
    }
    return invoke(args,cwd);
  });
  let cache:Promise<Snapshot>|undefined,expires=0,login:Promise<LibTVStatus>|undefined;
  async function account(){
    await mkdir(root,{recursive:true,mode:0o700});
    let data:any;
    try{data=json(await call(['status'],root));}
    catch{
      const version=(await call(['--version'],root)).trim();
      if(!/^\d+\.\d+\.\d+$/.test(version))throw new CliExit();
      return {installed:true,loggedIn:false,version,images:0,videos:0,error:'CLI 已安装，但账号状态不可用。请按官方说明升级到支持 status 命令的版本后重新检测。'};
    }
    const auth=data.auth;
    if(!auth?.loggedIn)return {installed:true,loggedIn:false,version:data.cliVersion,images:0,videos:0};
    if(!auth.userUuid || !auth.activeAccountId || data.apiHost!=='https://api.liblib.tv')throw new CliExit();
    const hash=createHash('sha256').update(JSON.stringify([auth.userUuid,auth.activeAccountId,auth.activeTeamId??0])).digest('hex');
    return {installed:true,loggedIn:true,version:data.cliVersion,connectionId:LIBTV_PREFIX+hash.slice(0,24),images:0,videos:0};
  }
  async function load():Promise<Snapshot>{
    let status:LibTVStatus;
    try{status=await account();}catch{return {status:{installed:false,loggedIn:false,images:0,videos:0,error:'未检测到可用的 LibTV CLI，请检查本机安装。'},rows:[]};}
    if(!status.loggedIn)return {status,rows:[]};
    try{
      const groups=await Promise.all((['image','video'] as const).map(async kind=>{
        const response=json(await call(['model','search','--type',kind],root));
        if(response.nodeType!==kind||!Array.isArray(response.matches))throw new CliExit();
        const list:Entry[]=[];
        for(const model of response.matches){
          const key=safeKey.safeParse(model.modelKey),name=label.safeParse(model.modelName);
          if(key.success&&name.success)list.push({key:key.data,name:name.data,kind,remoteId:'libtv-'+kind+'-'+key.data});
        }
        return list.filter(m=>list.filter(item=>item.key===m.key||item.name===m.name).length===1);
      }));
      return {status:{...status,images:groups[0].length,videos:groups[1].length},rows:groups.flat()};
    }catch{return {status:{...status,error:'模型目录读取失败，请重新登录或刷新。'},rows:[]};}
  }
  function snapshot(force=false){
    if(force||!cache||Date.now()>expires){cache=load();expires=Date.now()+60000;}
    return cache;
  }
  async function state(action:'status'|'login'|'refresh'){
    if(action!=='login')return (await snapshot(action==='refresh')).status;
    return login??=(async()=>{
      const status=(await snapshot(true)).status;
      if(!status.installed || (!status.loggedIn&&status.error))return status;
      try{await call(['login','web','--open'],root);}
      catch{return {...status,error:'登录未完成，请检查本机浏览器。'};}
      return (await snapshot(true)).status;
    })().finally(()=>{login=undefined;});
  }
  async function catalog(){
    const {status,rows}=await snapshot();
    if(!status.connectionId||!rows.length)return;
    const id=status.connectionId,baseUrl='https://studio-libtv.invalid';
    const connection:ProviderConnectionProfile={schemaVersion:PROVIDER_PROFILE_SCHEMA_VERSION,id,name:'LibTV CLI',
      manifestId:LIBTV_CLI,baseUrl,approvedOrigins:[baseUrl],fixedHeaders:{},fixedQuery:{},allowPrivateNetwork:false,discoveryMode:'manual',credentials:[]};
    const models:DiscoveredModel[]=rows.map(m=>({connectionId:id,remoteId:m.remoteId,displayName:'LibTV · '+m.name,
      discoveredAt:'1970-01-01T00:00:00Z',rawMetadata:{source:'libtv-cli',modelKey:m.key},
      capabilities:[{id:m.kind==='image'?'image.generate':'video.generate',operationId:'libtv.'+m.kind,status:'confirmed',source:'manifest',verified:true}]}));
    return {connection,models};
  }
  async function check(connectionId:string){
    if((await account()).connectionId!==connectionId)throw new LibTVError('LibTV 登录已变化。请刷新供应商后重新选择模型。');
  }
  async function spec(connectionId:string,remoteId:string):Promise<LibTVSpec>{
    const {status,rows}=await snapshot();
    const row=rows.find(r=>r.remoteId===remoteId);
    if(!row||status.connectionId!==connectionId)throw new LibTVError('未找到当前账号的 LibTV 模型，请刷新目录。');
    const result=json(await call(['model',row.name],root));
    if(result.modelKey!==row.key||result.modality!==row.kind)throw new LibTVError('LibTV 模型名称或类型已变化，请刷新。');
    const p=result.schema?.properties??{},d=p.duration;
    const modes:Record<string,number[]>={};
    for(const [key,range] of Object.entries(p.modeType?.items??{})){
      if(/^[a-zA-Z0-9]+$/.test(key)&&Array.isArray(range)&&range.length===2&&range.every(Number.isInteger))modes[key]=range;
    }
    const durations=Array.isArray(d?.enum)||Array.isArray(d)?(d.enum??d).map((v:any)=>Number(v?.value??v)).filter((v:number)=>Number.isInteger(v)&&v>0&&v<=120)
      :Number.isInteger(d?.min)&&Number.isInteger(d?.max)&&d.min>0&&d.max<=120&&d.max>=d.min
        ?Array.from({length:d.max-d.min+1},(_,i)=>d.min+i).filter(x=>(x-d.min)%(d.step||1)===0):[];
    return {...row,modes,durations,single:Array.isArray(p.count)&&p.count.includes(1),resolutions:values(p.resolution),ratios:values(p.ratio),maxLength:Math.min(20000,Number(p.prompt?.maxLength)||(seedanceReferenceLimit(remoteId)&&p.prompt?.maxLength===0?10000:2000))};
  }
  return {root,call,state,snapshot,catalog,check,spec};
}
export type LibTVClient=ReturnType<typeof createLibTVClient>;

// The CLI session is derived, never serialized as an API-key connection.
export function withLibTV(client:LibTVClient,base:VideoStudioService,store:VideoStudioProviderStore){
  const service:VideoStudioService={...base,
    async listProviderConnections(){
      const [providers,cli]=await Promise.all([base.listProviderConnections(),client.catalog()]);
      return cli?[...providers,{...cli.connection,credentials:[]}]:providers;
    },
    async listModels(id){
      if(!id.startsWith(LIBTV_PREFIX))return base.listModels(id);
      const cli=await client.catalog();
      return cli?.connection.id===id?cli.models:[];
    }
  };
  const executionStore:VideoStudioProviderStore={
    async load(){
      const [catalog,cli]=await Promise.all([store.load(),client.catalog()]);
      if(cli){
        catalog.connections.push(cli.connection);
        catalog.manifests.push(libtvManifest());
        catalog.models.push(...cli.models);
      }
      return catalog;
    },
    async save(){throw Error('Read-only execution catalog');}
  };
  return {service,executionStore};
}
