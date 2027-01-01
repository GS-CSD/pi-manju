// Adapted from Cindy 59ac4ce6 AddProviderWizard, Copyright 2026 XD Inc., Apache-2.0.
// The available choices come from the Studio host's adapters and login methods.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Search, X, KeyRound, UserRound } from 'lucide-react';
import { MEDIA_PROVIDER_PRESETS } from '@jarvis/runtime/videoStudio/browser';
import { ProviderRow } from './ProviderRow';
import { ProviderLogoMark } from './ProviderLogoMark';

const entries=MEDIA_PROVIDER_PRESETS.filter(t=>!t.legacy).map(t=>({
  id:t.id,name:t.label,host:t.baseUrl?new URL(t.baseUrl).hostname:'',
  meta:t.authMode!=='api-key'?'Access Key · Secret Key':'API key',
  local:t.baseUrl.startsWith('http://127.0.0.1:')
}));
const local=entries.filter(t=>t.local);
const groups=[
  {label:'推荐',items:local.filter(t=>t.id==='cindy-ollama-local').map(t=>({...t,meta:'这台电脑上运行本地模型'}))},
  {label:'订阅账号',items:[
    {id:'openai-access',name:'OpenAI',meta:'订阅账号 · API key',host:'chatgpt codex gpt openai-gpt'},
    {id:'github-copilot',name:'GitHub Copilot',meta:'设备授权',host:'github'}
  ]},
  {label:'更多供应商',items:[
    ...local.filter(t=>t.id!=='cindy-ollama-local').map(t=>({...t,meta:'本机模型'})),
    ...entries.filter(t=>!t.local && t.id!=='openai-gpt').sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'))]}
];

export function ProviderModal({title,back,close,children,action,busy}:{
  title:string;back?():void;close():void;children:ReactNode;action?:ReactNode;busy:boolean;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:undefined;
    if(el.showModal)el.showModal();else el.open=true;
    (el.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled)') ?? el.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
    return ()=>{el.close?.();if(previous?.isConnected)previous.focus();};
  },[]);
  return <dialog aria-label={title} className="cy-provider-modal" ref={dialog}
    onCancel={e=>{e.preventDefault();if(!busy)close();}}
    onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();if(!busy)close();}}}
    onMouseDown={e=>{e.stopPropagation();if(e.target===e.currentTarget&&!busy)close();}}>
    <div className="cy-modal-inner">
      <header>{back&&<button type="button" className="cy-icon" disabled={busy} aria-label="返回供应商列表" onClick={back}><ArrowLeft size={17}/></button>}
        <h3>{title}</h3>
        {action}
        <button type="button" className="cy-icon" disabled={busy} onClick={close} aria-label="关闭连接配置"><X size={17}/></button>
      </header>
      {children}
    </div>
  </dialog>;
}

export function AddProviderWizard({choose,cancel,busy,search,setSearch}:{
  choose(id:string):void;cancel():void;busy:boolean;search:string;setSearch(query:string):void
}){
  const [active,setActive]=useState(-1);
  const list=useRef<HTMLDivElement>(null);
  const q=search.trim().toLowerCase();
  const results=groups.map(g=>({...g,items:g.items.filter(t=>[t.id,t.name,t.host,t.meta].some(s=>s.toLowerCase().includes(q)))}));
  const hits=results.flatMap(g=>g.items);
  function step(delta:number){
    const index=active===-1 ? delta>0?0:hits.length-1 : (active+delta+hits.length)%hits.length;
    setActive(index);
    list.current?.querySelectorAll('button')[index]?.scrollIntoView?.({block:'nearest'});
  }
  const custom=<button className="cy-custom" disabled={busy} type="button" onClick={()=>choose('openai-text')}>没找到？添加自定义</button>;
  return <ProviderModal title="添加供应商" close={cancel} action={custom} busy={busy}>
    <section aria-label="选择供应商" className="cy-directory">
      <label className="cy-search"><Search size={17}/><input disabled={busy} type="search" placeholder="搜索供应商…" aria-label="搜索供应商" value={search}
        onChange={e=>{setSearch(e.target.value);setActive(-1);if(list.current)list.current.scrollTop=0;}}
        onKeyDown={e=>{
          if(busy||e.nativeEvent.isComposing||!hits.length)return;
          if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();step(e.key==='ArrowDown'?1:-1);}
          if(e.key==='Enter'&&hits[active]){e.preventDefault();choose(hits[active].id);}
        }}/></label>
      <div className="cy-choices" ref={list}>
        {results.map(g=>g.items.length>0&&<section key={g.label}><h4>{g.label}</h4>
          {g.items.map(t=><ProviderRow key={t.id} icon={<ProviderLogoMark id={t.id}/>} name={t.name} beta={t.id==='cindy-ollama-local'||t.id==='cindy-llamacpp'}
            meta={t.meta} busy={busy} data-active={hits[active]?.id===t.id} onClick={()=>choose(t.id)}/>)}
        </section>)}
        {!hits.length&&<p>未找到匹配的供应商</p>}
      </div>
    </section>
    <footer><button className="cy-button" disabled={busy} type="button" onClick={cancel}>取消</button></footer>
  </ProviderModal>;
}

export function OpenAiAccess({choose,back,cancel,busy}:{choose(id:string):void;back():void;cancel():void;busy:boolean}){
  return <ProviderModal title="添加 · OpenAI" back={back} close={cancel} busy={busy}>
    <div className="cy-choices cy-access">
      <ProviderRow busy={busy} name="ChatGPT 订阅" icon={<UserRound size={16}/>} meta="Codex 登录或连接本机账号" onClick={()=>choose('chatgpt-subscription')}/>
      <ProviderRow busy={busy} name="OpenAI API" icon={<KeyRound size={16}/>} meta="API key" onClick={()=>choose('openai-gpt')}/>
    </div>
    <footer><button className="cy-button" disabled={busy} type="button" onClick={cancel}>取消</button></footer>
  </ProviderModal>;
}
