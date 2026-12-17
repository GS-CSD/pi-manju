import {useSyncExternalStore} from 'react';
import type {PiThinkingLevel} from '../../../../agent/pi/agentService';
import {visibilityKey} from './modelVisibility';

export const effortLabels: Record<PiThinkingLevel,string> = {
  auto:'自动',off:'关闭',minimal:'极简',low:'低',medium:'中',high:'高',xhigh:'很高',max:'最大'
};
export type ModelPreference = {effort?:PiThinkingLevel;input?:number;output?:number};
type Preferences = Record<string,ModelPreference>;
const STORAGE = 'jarvis.studio.modelPreferences.v1';
const changed = 'studio-preferences-change';
let previous:string|undefined;
let prefs:Preferences={};

export function preferenceKey(provider:string,id:string) {
  return visibilityKey(provider.replace(/^studio-api-/,''),id);
}
export function priceAmount(value:unknown){
  return typeof value==='number' && Number.isFinite(value) && value>=0 ? value : undefined;
}
export function effortValue(value:unknown) {
  return typeof value==='string'&&Object.hasOwn(effortLabels,value)?value as PiThinkingLevel:undefined;
}
function read(){
  try {
    const raw=localStorage.getItem(STORAGE) ?? '{}';
    if(previous!==raw){
      const data=JSON.parse(raw);
      const result:Preferences={};
      if(data && typeof data==='object')for(const [id,v] of Object.entries(data)){
        if(!id.startsWith('[')||!v||typeof v!=='object')continue;
        const row=v as ModelPreference;
        result[id]={effort:effortValue(row.effort),input:priceAmount(row.input),output:priceAmount(row.output)};
      }
      previous=raw;
      prefs=result;
    }
  } catch { /* Keep the last readable local snapshot. */ }
  return prefs;
}
function subscribe(callback:()=>void){
  window.addEventListener('storage',callback);
  window.addEventListener(changed,callback);
  return ()=>{window.removeEventListener('storage',callback);window.removeEventListener(changed,callback);};
}
export function usePreferences(){return useSyncExternalStore(subscribe,read,read);}
export function savePreference(id:string, row:ModelPreference){
  const next={...read()};
  if(Object.values(row).every(x=>x===undefined))delete next[id];
  else next[id]=row;
  try{localStorage.setItem(STORAGE,JSON.stringify(next));}
  catch{return false;}
  window.dispatchEvent(new Event(changed));
  return true;
}
