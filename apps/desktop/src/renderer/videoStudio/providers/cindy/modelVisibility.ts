import {useEffect,useSyncExternalStore} from 'react';
import type {VideoStudioBridge} from '../../../../videoStudioBridge';
import type {ModelVisibilitySnapshot} from '../../../../modelVisibilityStore';

const storageKey='jarvis.provider-model-visibility.v1';
const revisionKey='jarvis.provider-model-visibility.revision';
const listeners=new Set<()=>void>();
type State='local'|'loading'|'ready'|'saving'|'loadError'|'saveError';
type Bridge=Pick<VideoStudioBridge,'getModelVisibility'|'updateModelVisibility'>;
type Session={bridge:Bridge;revision:number;reading:boolean;refreshPending:boolean};
let current:Session|undefined;
let state:State='local';
let cached='';
let keys=new Set<string>();
export const visibilityKey=(provider:string,id:string)=>JSON.stringify([provider.replace(/^codex-image-studio-chatgpt/,'studio-chatgpt'),id]);

function readBrowser(){
  try {
    const raw=localStorage.getItem(storageKey)??'[]';
    if(raw!==cached){
      const parsed=JSON.parse(raw);
      keys=new Set(Array.isArray(parsed)?parsed.filter(k=>typeof k==='string'):[]);
      cached=raw;
    }
  }catch{/* Browser-only Studio can continue with the current tab. */}
  return keys;
}
function read(){return current?keys:readBrowser();}
function notify(next:State){
  state=next;
  listeners.forEach(listener=>listener());
}
function subscribe(listener:()=>void){
  listeners.add(listener);
  const onStorage=(event:StorageEvent)=>{if(!current && (!event.key||event.key===storageKey))listener();};
  window.addEventListener('storage',onStorage);
  return ()=>{listeners.delete(listener);window.removeEventListener('storage',onStorage);};
}
export function useHiddenModels(){return useSyncExternalStore(subscribe,read,read);}
export function useVisibilityState(){return useSyncExternalStore(subscribe,()=>state,()=>state);}

function accept(session:Session,data:ModelVisibilitySnapshot) {
  if(current!==session)return;
  if(data?.version!==1||!Number.isSafeInteger(data.revision)||!Array.isArray(data.hidden)||!data.hidden.every(k=>typeof k==='string'))throw Error();
  if(data.revision>=session.revision){
    session.revision=data.revision;
    keys=new Set(data.hidden);
  }
}
function broadcast(revision:number){
  try{localStorage.setItem(revisionKey,String(revision));}catch{/* Other browsers read on focus. */}
}
function legacyKeys(){
  return [...readBrowser()].filter(key=>{
    try {
      const pair=JSON.parse(key);
      return Array.isArray(pair)&&pair.length===2&&pair.every(id=>typeof id==='string'&&id.length>0&&id.length<=512&&!/[\u0000-\u001f\u007f]/.test(id))&&JSON.stringify(pair)===key;
    }catch{return false;}
  });
}

const isSaving=()=>state==='saving';
export async function refreshVisibility(){
  const session=current;
  if(!session)return;
  if(session.reading||isSaving()){session.refreshPending=true;return;}
  session.reading=true;
  if(session.revision<0)notify('loading');
  try{
    let data=await session.bridge.getModelVisibility!();
    if(current!==session)return;
    if(session.revision<0 && data?.revision===0){
      const ids=legacyKeys();
      if(ids.length){
        data=await session.bridge.updateModelVisibility!({ids,visible:false,initializeOnly:true});
        if(current!==session)return;
        broadcast(data.revision);
      }
    }
    if(isSaving()){session.refreshPending=true;return;}
    accept(session,data);
    // Never let an old tab's empty preference replace an existing host snapshot.
    if(data.revision>0){
      try{localStorage.removeItem(storageKey);}catch{/* The host remains authoritative. */}
    }
    notify('ready');
  }catch{if(current===session&&!isSaving())notify('loadError');}
  finally{
    session.reading=false;
    if(current===session&&session.refreshPending&&!isSaving()){
      session.refreshPending=false;
      void refreshVisibility();
    }
  }
}

/** Bind the shared selectors to the active Studio host, once per workspace. */
export function connectVisibility(bridge?:Bridge){
  if(!bridge?.getModelVisibility||!bridge.updateModelVisibility)return;
  const session={bridge,revision:-1,reading:false,refreshPending:false};
  current=session;
  state='loading';
  keys=new Set();
  cached='';
  readBrowser();
  const sync=()=>{void refreshVisibility();};
  const onStorage=(event:StorageEvent)=>{if(event.key===revisionKey)sync();};
  window.addEventListener('focus',sync);
  window.addEventListener('storage',onStorage);
  sync();
  return ()=>{
    window.removeEventListener('focus',sync);
    window.removeEventListener('storage',onStorage);
    if(current===session){current=undefined;cached='';notify('local');}
  };
}
export function useVisibilityHost(bridge?:Bridge){
  useEffect(()=>connectVisibility(bridge),[bridge]);
}

export async function setVisibility(ids:string[],visible:boolean){
  if(!ids.length)return;
  const session=current;
  if(!session){
    const next=new Set(readBrowser());
    for(const id of ids)if(visible)next.delete(id);else next.add(id);
    const data=JSON.stringify([...next]);
    try{localStorage.setItem(storageKey,data);cached=data;}catch{/* Session only. */}
    keys=next;
    notify('local');
    return;
  }
  if(state!=='ready')return;
  notify('saving');
  try{
    const result=await session.bridge.updateModelVisibility!({ids,visible});
    if(session!==current)return;
    accept(session,result);
    broadcast(session.revision);
    notify('ready');
  }catch{
    if(session===current)notify('saveError');
  }finally{
    if(current===session&&session.refreshPending&&state==='ready'){
      session.refreshPending=false;
      void refreshVisibility();
    }
  }
}
