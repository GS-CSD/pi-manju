import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {codexExecutable} from './executable.mjs';

const failed = () => Error('CODEX_PROVIDER_ERROR');

export function startCodex(directory, {config={},env={},onRequest,onEvent,onExit}={}) {
  const child=spawn(codexExecutable(),['app-server','--stdio',...Object.entries(config).flatMap(([name,value])=>['-c',name+'='+JSON.stringify(value)])],{
    cwd:directory, env:{PATH:process.env.PATH,HOME:directory,CODEX_HOME:directory,...env},stdio:['pipe','pipe','ignore']
  });
  let sequence=0,closed=false;
  const pending=new Map();
  const write=message=>child.stdin.write(JSON.stringify(message)+'\n');
  const failedCalls=()=>{
    if(closed)return;
    closed=true;
    for(const call of pending.values()) call.reject(failed());
    pending.clear();
    onExit?.();
  };
  const stopped=new Promise(resolve=>child.once('close',resolve));
  child.once('error',failedCalls); child.once('exit',failedCalls); child.stdin.on('error',failedCalls);
  const read=createInterface({input:child.stdout});
  read.on('line',async line=>{
    try {
      const msg=JSON.parse(line);
      if(!msg.method){
        const call=pending.get(msg.id); pending.delete(msg.id);
        if(msg.error){
          const error=failed();
          // This stays in the child process. Only finite error codes cross the Studio bridge.
          Object.defineProperty(error,'codexFailure',{value:{message:String(msg.error.message??'').slice(0,2048),
            codexErrorInfo:msg.error.data?.codexErrorInfo}});
          call?.reject(error);
        } else call?.resolve(msg.result);
      } else if(msg.id!==undefined){
        try {
          if(!onRequest)throw failed();
          const result=await onRequest(msg);
          if(!closed)write({id:msg.id,result});
        } catch {if(!closed)write({id:msg.id,error:{code:-32601,message:'Unavailable in Studio'}});}
      } else onEvent?.(msg);
    } catch {failedCalls();child.kill();}
  });
  const rpc=(method,params)=>new Promise((resolve,reject)=>{
    if(closed){reject(failed());return;}
    const id=++sequence;
    pending.set(id,{resolve,reject});write({id,method,params});
  });
  return {rpc,async initialize(){
    await rpc('initialize',{clientInfo:{name:'jarvis-studio',version:'1.0.0'},capabilities:{experimentalApi:true}});
    write({method:'initialized'});
  },async close(){child.kill();await stopped;}};
}
