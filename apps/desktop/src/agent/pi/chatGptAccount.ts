import path from 'node:path';
import { access, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {startCodex} from '../../../scripts/agent/codex/client.mjs';
import { locateSdk } from './agentService';

export type ChatGptAccountState = {
  phase: 'disconnected' | 'connecting' | 'connected' | 'failed';
  verificationUrl?: string;
  userCode?: string;
};

type Interaction = {
  signal: AbortSignal;
  prompt(input: {type: string; options?: {id:string}[]}): Promise<string>;
  notify(event: {type:string; verificationUri?:string; userCode?:string}): void;
};
type AccountRuntime = {
  listCredentials(): Promise<{providerId:string;type:string}[]>;
  login(provider:string, type:'oauth', interaction:Interaction, options:{agentName:string}): Promise<unknown>;
  logout(provider:string): Promise<void>;
};
async function loadLegacy(directory:string): Promise<AccountRuntime> {
  const sdk = await import(/* @vite-ignore */ pathToFileURL(await locateSdk()).href);
  return sdk.ModelRuntime.create({authPath:path.join(directory,'auth.json'),modelsPath:null,
    modelsStorePath:path.join(directory,'models-store.json'),allowModelNetwork:false});
}

async function loadRuntime(directory:string):Promise<AccountRuntime> {
  const home=path.join(directory,'official-codex');
  const exists=(file:string)=>access(file).then(()=>true,()=>false);
  async function command(method:string,params:unknown){
    const client=startCodex(home,{config:{model_provider:'openai',cli_auth_credentials_store:'file'}});
    const timer=setTimeout(()=>void client.close(),8000);
    try {await client.initialize();return await client.rpc(method,params);}
    finally {clearTimeout(timer);await client.close();}
  }
  return {
    async listCredentials(){
      if(await exists(path.join(home,'auth.json'))){
        const result=await command('account/read',{refreshToken:false});
        return result.account?.type==='chatgpt'?[{providerId:'openai-codex',type:'oauth'}]:[];
      }
      return await exists(path.join(directory,'auth.json'))?(await loadLegacy(directory)).listCredentials():[];
    },
    async login(_provider,_type,interaction){
      await mkdir(home,{recursive:true,mode:0o700});
      interaction.signal.throwIfAborted();
      let settle!:(result:{id:unknown;ok:boolean})=>void;
      const completion=new Promise<{id:unknown;ok:boolean}>(resolve=>{settle=resolve;});
      const client=startCodex(home,{config:{model_provider:'openai',cli_auth_credentials_store:'file'},
        onExit:()=>settle({id:null,ok:false}),onEvent:message=>{
          if(message.method==='account/login/completed')settle({id:message.params?.loginId,ok:message.params?.success===true});
        }});
      const abort=()=>void client.close();
      interaction.signal.addEventListener('abort',abort,{once:true});
      try {
        await client.initialize();
        const login=await client.rpc('account/login/start',{type:'chatgpt'});
        if(login.type!=='chatgpt' || typeof login.loginId!=='string')throw Error('Codex 登录未启动');
        interaction.notify({type:'browser',verificationUri:login.authUrl});
        const result=await completion;
        if(!result.ok || result.id!==login.loginId || (await client.rpc('account/read',{refreshToken:false})).account?.type!=='chatgpt')throw Error('Codex 登录未完成');
      }finally{interaction.signal.removeEventListener('abort',abort);await client.close();}
    },
    async logout(provider){
      if(await exists(path.join(home,'auth.json')))await command('account/logout',{});
      if(await exists(path.join(directory,'auth.json')))await (await loadLegacy(directory)).logout(provider);
    }
  };
}

// This connection owns its OAuth file. Logging out here only affects this Studio.
export function createChatGptAccount(directory:string, load = loadRuntime) {
  let state: ChatGptAccountState = {phase:'disconnected'};
  let active: {controller:AbortController; task:Promise<void>} | undefined;
  let disconnecting = false;
  async function status(): Promise<ChatGptAccountState> {
    if (active || state.phase === 'failed' || disconnecting) return {...state};
    try {
      const credentials = await (await load(directory)).listCredentials();
      return {phase:credentials.some(c=>c.type==='oauth' && c.providerId==='openai-codex')?'connected':'disconnected'};
    } catch (err) {
      return {phase:(err as NodeJS.ErrnoException).code==='ENOENT'?'disconnected':'failed'};
    }
  }
  function start() {
    if (active || disconnecting) return {...state};
    const controller = new AbortController();
    state={phase:'connecting'};
    const timer=setTimeout(()=>controller.abort(),15*60_000);
    const task=(async()=>{
      await mkdir(directory,{recursive:true,mode:0o700});
      const runtime=await load(directory);
      controller.signal.throwIfAborted();
      await runtime.login('openai-codex','oauth',{
        signal:controller.signal,
        prompt:async input=>{
          if(input.type==='select' && input.options?.some(o=>o.id==='device_code'))return 'device_code';
          throw Error('Unsupported login flow');
        },
        notify:event=>{
          if(controller.signal.aborted || !event.verificationUri || !(event.type==='browser' || (event.type==='device_code' && event.userCode)))return;
          const url=new URL(event.verificationUri);
          if(url.origin!=='https://auth.openai.com'||url.username||url.password)throw Error('Unexpected verification address');
          state={phase:'connecting',verificationUrl:url.href,userCode:event.userCode};
        }
      },{agentName:'JARVIS Studio'});
      state={phase:'connected'};
    })().catch(()=>{state={phase:controller.signal.aborted?'disconnected':'failed'};})
      .finally(()=>{clearTimeout(timer);active=undefined;});
    active={controller,task};
    return {...state};
  }
  async function cancel() {
    const login=active;
    if(login){login.controller.abort();await login.task;}
    return status();
  }
  async function disconnect() {
    disconnecting=true;
    try {await cancel();await (await load(directory)).logout('openai-codex');state={phase:'disconnected'};return {...state};}
    finally{disconnecting=false;}
  }
  return {status,start,cancel,disconnect};
}
