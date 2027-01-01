// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {Readable} from 'node:stream';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {VideoStudioBridge} from '../videoStudioBridge';
import {handleStudioPreviewRequest} from '../videoStudioPreview';
async function rpc(body:unknown,changes:{remote?:string;headers?:Record<string,string|undefined>;method?:string}={}){
  const install=vi.fn(async()=>({supported:true,stage:'idle',received:0}));
  const request=Readable.from([JSON.stringify(body)]) as IncomingMessage;
  Object.assign(request,{method:changes.method??'POST',headers:{host:'127.0.0.1:60219',origin:'http://127.0.0.1:60219','x-jarvis-studio':'1','content-type':'application/json',...changes.headers},socket:{localAddress:'127.0.0.1',remoteAddress:changes.remote??'127.0.0.1'}});
  let status=0,text='';
  const response={writeHead:(code:number)=>{status=code;},end:(value:string)=>{text=value;}} as unknown as ServerResponse;
  const getBridge=vi.fn(()=>({libtvInstall:install}) as unknown as VideoStudioBridge);
  await handleStudioPreviewRequest(request,response,'127.0.0.1:60219',getBridge);
  return {status,text,install,getBridge};
}
it('dispatches only exact local installation status/start actions',async()=>{
  for(const input of ['status','start']){
    const f=await rpc({method:'libtvInstall',input});expect(f.status).toBe(200);expect(f.install).toHaveBeenCalledWith(input);
  }
});
it('rejects remote, forwarded, cross-origin, missing-origin and GET before obtaining the bridge',async()=>{
  for(const changes of [{remote:'192.168.1.2'},{headers:{'x-forwarded-for':'127.0.0.1'}},{headers:{origin:'http://evil.invalid'}},{headers:{origin:''}},{headers:{'sec-fetch-site':'cross-site'}},{method:'GET'}]){
    const f=await rpc({method:'libtvInstall',input:'start'},changes);expect(f.status).toBe(403);expect(f.getBridge).not.toHaveBeenCalled();expect(f.install).not.toHaveBeenCalled();
  }
});
it('rejects extra parameters and arbitrary commands, paths and URLs without dispatch',async()=>{
  for(const body of [{method:'libtvInstall',input:{action:'start',url:'https://evil.invalid'}},{method:'libtvInstall',input:'start',path:'C:/x'},{method:'libtvInstall',input:'powershell'},{method:'libtvInstall'},{method:'libtvInstall',input:['start']}]){
    const f=await rpc(body);expect(f.status).toBe(400);expect(f.getBridge).not.toHaveBeenCalled();expect(f.install).not.toHaveBeenCalled();
  }
});
