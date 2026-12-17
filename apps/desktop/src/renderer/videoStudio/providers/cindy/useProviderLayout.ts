import {useCallback,useEffect,useRef,useState} from 'react';
import type {ProviderLayout, ProviderLayoutChange} from '../../../../providerLayoutStore';
import type {VideoStudioBridge} from '../../../../videoStudioBridge';

export const legacyOrderKey='jarvis.providers.order.v1';
const revisionKey='jarvis.providers.layout.revision';
export function legacyOrder():string[]{
  try{
    const data:unknown=JSON.parse(localStorage.getItem(legacyOrderKey)??'[]');
    return Array.isArray(data)?[...new Set(data.filter((k):k is string=>
      typeof k==='string' && /^(configured|subscription|copilot|connection:[A-Za-z0-9][A-Za-z0-9._-]{0,159})$/.test(k)))]:[];
  }catch{return [];}
}

type Bridge=Pick<VideoStudioBridge,'getProviderLayout'|'updateProviderLayout'>;
type Status='loading'|'ready'|'saving'|'error';
export type LayoutController={
  data:ProviderLayout;
  status:Status;
  update(change:ProviderLayoutChange):Promise<boolean>;
  reload():void;
};

export function useProviderLayout(bridge?:Bridge):LayoutController|undefined {
  const [data,setData]=useState<ProviderLayout>({version:1,revision:0,aliases:{},order:[]});
  const [status,setStatus]=useState<Status>('loading');
  const active=useRef(0);
  const writing=useRef(false);
  const pendingRead=useRef(false);
  const get=bridge?.getProviderLayout,save=bridge?.updateProviderLayout;
  const sync=useCallback(async(change?:ProviderLayoutChange)=>{
    if(!get||!save)return false;
    if(writing.current){
      if(!change)pendingRead.current=true;
      return false;
    }
    const token=++active.current;
    if(change){writing.current=true;setStatus('saving');}
    try{
      let next=change?await save(change):await get();
      if(token!==active.current)return false;
      let migrated=false;
      if(!change && !next.order.length){
        const order=legacyOrder();
        if(order.length){
          next=await save({kind:'initialize',order});
          if(token!==active.current)return false;
          migrated=true;
        }
      }
      if(next.version!==1||!Array.isArray(next.order)||!next.aliases)throw Error();
      setData(next);setStatus('ready');
      try{
        if(next.order.length)localStorage.removeItem(legacyOrderKey);
        if(change||migrated)localStorage.setItem(revisionKey,String(next.revision));
      }catch{/* Display state is stored by the host. */}
      return true;
    }catch{
      if(token===active.current)setStatus('error');
      return false;
    }finally{
      if(change && token===active.current){
        writing.current=false;
        if(pendingRead.current){pendingRead.current=false;void sync();}
      }
    }
  },[get,save]);
  useEffect(()=>{
    if(!get||!save)return;
    setStatus('loading');
    const reload=()=>void sync();
    const receive=(e:StorageEvent)=>{if(e.key===revisionKey)reload();};
    reload();
    window.addEventListener('focus',reload);
    window.addEventListener('storage',receive);
    return ()=>{
      ++active.current;
      writing.current=false;
      pendingRead.current=false;
      window.removeEventListener('focus',reload);
      window.removeEventListener('storage',receive);
    };
  },[get,save,sync]);
  return get&&save?{data,status,update:sync,reload:()=>{setStatus('loading');void sync();}}:undefined;
}

/** UI keys only. Do not change the provider ID in a model route. */
export function agentLayoutId(provider:string,deepSeekConnection?:string){
  if(provider.startsWith('studio-api-'))return 'connection:'+provider.slice('studio-api-'.length);
  if(provider==='deepseek' && deepSeekConnection)return 'connection:'+deepSeekConnection;
  if(provider.startsWith('studio-config-'))return 'configured';
  if(provider==='studio-copilot')return 'copilot';
  if(provider.startsWith('studio-chatgpt'))return 'subscription';
  return '';
}

export function orderedForDisplay<T>(items:T[],layout:ProviderLayout|undefined,key:(item:T)=>string){
  if(!layout?.order.length)return items;
  const ranks=new Map(layout.order.map((id,index)=>[id,index]));
  const rank=(item:T)=>ranks.get(key(item))??ranks.size;
  return [...items].sort((a,b)=>rank(a)-rank(b));
}
