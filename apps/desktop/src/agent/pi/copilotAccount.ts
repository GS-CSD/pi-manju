import {setTimeout as sleep} from 'node:timers/promises';
import type {SecretStore} from '../../videoStudioSecrets';
import type {StudioGptConnection} from '../../videoStudioService';
import type {ChatGptAccountState} from './chatGptAccount';

const provider = 'studio-copilot';
const secretId = 'github-copilot-device-grant';
const reference = 'secret:' + secretId;
const clientId = 'Iv1.b507a08c87ecfe98';
const headers = {'Editor-Version':'vscode/1.107.0','Editor-Plugin-Version':'copilot-chat/0.35.0','Copilot-Integration-Id':'vscode-chat','User-Agent':'GitHubCopilotChat/0.35.0'};
type Model = {id?:string; name?:string; supported_endpoints?:string[]; model_picker_enabled?:boolean; policy?:{state?:string}; capabilities?:{type?:string;supports?:{tool_calls?:boolean}}};

export function createCopilotAccount(secrets:SecretStore, request:typeof fetch=fetch, delay:(ms:number,signal:AbortSignal)=>Promise<void>=(ms,signal)=>sleep(ms,undefined,{signal})) {
  let state:ChatGptAccountState={phase:'disconnected'};
  let active:{controller:AbortController;task:Promise<void>} | undefined;
  let generation=0;
  let catalogNotice:string|undefined;
  let cache:{expires:number;value:Promise<StudioGptConnection>} | undefined;
  async function json(url:string, init:RequestInit) {
    const signal=AbortSignal.timeout(8000);
    const response=await request(url,{...init,redirect:'error',signal:init.signal?AbortSignal.any([init.signal,signal]):signal,
      headers:{Accept:'application/json',...init.headers}});
    if(!response.ok)throw Error('GitHub Copilot 请求失败');
    return response.json();
  }
  const post=(path:string,body:Record<string,string>,signal:AbortSignal)=>json('https://github.com/login/'+path,{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(body),signal
  });
  async function status():Promise<ChatGptAccountState & {catalogNotice?:string}>{
    if(active || state.phase==='failed')return {...state};
    return await secrets.get(reference)?{phase:'connected',...(catalogNotice?{catalogNotice}:{})}:{phase:'disconnected'};
  }
  function start(){
    if(active)return {...state};
    const controller=new AbortController();
    const {signal}=controller;
    state={phase:'connecting'};
    const task=(async()=>{
      if(await secrets.get(reference)){state={phase:'connected'};return;}
      const grant=await post('device/code',{client_id:clientId,scope:'read:user'},signal);
      if(grant.verification_uri!=='https://github.com/login/device' || typeof grant.user_code!=='string' ||
        typeof grant.device_code!=='string' || !Number.isFinite(grant.expires_in) || grant.expires_in<=0)throw Error();
      state={phase:'connecting',verificationUrl:grant.verification_uri,userCode:grant.user_code};
      const expires=Date.now()+Math.min(900,grant.expires_in)*1000;
      let interval=Math.max(1,Number(grant.interval)||5);
      while(Date.now()<expires){
        await delay(Math.min(interval*1000,expires-Date.now()),signal);
        if(Date.now()>=expires)break;
        const token=await post('oauth/access_token',{client_id:clientId,device_code:grant.device_code,grant_type:'urn:ietf:params:oauth:grant-type:device_code'},signal);
        if(token.error==='authorization_pending')continue;
        if(token.error==='slow_down'){interval+=5;continue;}
        if(token.error || typeof token.access_token!=='string' || !token.access_token.trim())throw Error();
        signal.throwIfAborted();
        await secrets.set(token.access_token,secretId);state={phase:'connected'};return;
      }
      throw Error();
    })().catch(()=>{state={phase:signal.aborted?'disconnected':'failed'};}).finally(()=>{active=undefined;});
    active={controller,task};
    return {...state};
  }
  async function cancel(){const run=active;if(run){run.controller.abort();await run.task;}return status();}
  async function disconnect(){await cancel();generation++;cache=undefined;catalogNotice=undefined;await secrets.delete(reference);state={phase:'disconnected'};return {...state};}
  async function load(grant:string):Promise<StudioGptConnection>{
    const session=await json('https://api.github.com/copilot_internal/v2/token',{headers:{...headers,Authorization:'Bearer '+grant}});
    if(typeof session.token!=='string' || !session.token || !Number.isFinite(session.expires_at) || session.expires_at*1000<=Date.now()+60000)throw Error();
    const proxy=session.token.match(/(?:^|;)proxy-ep=([^;]+)/)?.[1];
    const baseUrl=session.endpoints?.api ?? (proxy?'https://'+proxy.replace(/^proxy\./,'api.'):'https://api.individual.githubcopilot.com');
    if(typeof baseUrl!=='string' || !/^https:\/\/api\.(?:(?:individual|business|enterprise)\.)?githubcopilot\.com$/.test(baseUrl))throw Error();
    const catalog=await json(baseUrl+'/models',{headers:{...headers,Authorization:'Bearer '+session.token}});
    if(!Array.isArray(catalog.data))throw Error();
    const candidates=(catalog.data as Model[]).filter(m=>typeof m?.id==='string' && m.id.length>0 && m.id.length<=500 &&
      m.policy?.state!=='disabled' && m.capabilities?.supports?.tool_calls!==false && (!m.capabilities?.type || m.capabilities.type==='chat'));
    const picked=candidates.filter(m=>m.model_picker_enabled===true);
    const eligible=picked.length || baseUrl!=='https://api.individual.githubcopilot.com'?picked:candidates.filter(m=>m.policy?.state==='enabled');
    const routes=new Map<string,string[]>();
    const names:Record<string,string>=Object.create(null);
    for(const model of eligible){
      const endpoints=model.supported_endpoints;
      const api=!endpoints || endpoints.includes('/chat/completions')?'openai-completions':endpoints.includes('/v1/messages')?'anthropic-messages':undefined;
      const protocol=endpoints?.includes('/responses')?'openai-responses':api;
      if(!protocol || Object.hasOwn(names,model.id!))continue;
      names[model.id!]=model.name || model.id!;
      const ids=routes.get(protocol)??[];ids.push(model.id!);routes.set(protocol,ids);
    }
    return {provider,name:'GitHub Copilot',baseUrl,api:'openai-completions',apiKey:session.token,headers,models:Object.keys(names),modelNames:names,
      routes:[...routes].map(([api,models])=>({api,models,baseUrl}))};
  }
  async function connection(selected?:string):Promise<StudioGptConnection|undefined>{
    if(selected && selected!==provider)return;
    const revision=generation;
    const grant=await secrets.get(reference);
    if(!grant || revision!==generation)return;
    if(!cache || cache.expires<=Date.now()){
      const pending={expires:Date.now()+45000,value:load(grant)};
      cache=pending;
      pending.value.then(value=>{
        if(cache===pending)catalogNotice=value.models.length?undefined:'当前账号目录中没有可供 Studio 对话的模型。';
      },()=>{
        if(cache===pending){cache=undefined;catalogNotice='无法读取账号模型目录，请检查 Copilot 订阅权限或重新授权。';}
      });
    }
    const {apiKey,...catalog}=await cache.value;
    if(revision!==generation)return;
    return selected===provider?{...catalog,apiKey}:catalog;
  }
  return {status,start,cancel,disconnect,connection};
}
