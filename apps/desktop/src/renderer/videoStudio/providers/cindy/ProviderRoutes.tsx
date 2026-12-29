import {useState} from 'react';
import {UnifiedModelList} from './UnifiedModelList';
import {useHiddenModels} from './modelVisibility';
import {preferenceKey} from './modelPreferences';
import {RefreshCw,Route} from 'lucide-react';
import {ProviderAccountHeader} from './ProviderAccountHeader';

import {modelKey,type StudioEngine} from '../piEngineSelection';
import type {PiStudioModel} from '../../../../agent/pi/agentService';

export type AgentRoutes={
  deepSeekConnection?:string; engine:StudioEngine; choice:string; choices:Partial<Record<StudioEngine,string>>; disabled:boolean;
  refresh?():Promise<void>; available?:boolean;
  select(engine:StudioEngine,choice:string):void;
};

export function ProviderRoutes({models,routes,emptyActions}:{models:PiStudioModel[];routes?:AgentRoutes;emptyActions?:React.ReactNode}) {
  const hidden=useHiddenModels();
  const [refreshing,setRefreshing]=useState(false);
  const [refreshed,setRefreshed]=useState(false);
  async function refresh(){
    if(!routes?.refresh || refreshing)return;
    setRefreshing(true);
    try{await routes.refresh();setRefreshed(true);}
    finally{setRefreshing(false);}
  }
  return <>
    <ProviderAccountHeader icon={<Route size={18}/>} title="智能路由" subtitle="为每个 Agent 引擎选择模型，切换时保留各自的选择。"
      actions={routes?.refresh && <button type="button" className="cy-button" aria-label="刷新 Agent 配置"
        disabled={routes.disabled} aria-disabled={routes.disabled||refreshing} aria-busy={refreshing} onClick={refresh}><RefreshCw size={14}/>{refreshing?'刷新中…':'刷新模型'}</button>}/>
    <div className="cy-pane-scroll cy-routes">
      {routes?.refresh && !refreshing && (routes.available===false
        ? <p role="alert">无法获取 Agent 配置，请检查本机服务后重试。</p>
        : refreshed && <p role="status">已刷新 Agent 配置，共 {models.length} 个模型。</p>)}
      {emptyActions}
      <h3>引擎与模型</h3>
      {(['codex','pi','dsh'] as const).map(engine=>{
        const active=routes?.engine===engine ? routes.choice : routes?.choices[engine] ?? '';
        const choices=models.filter(m=>(m.engines??[m.engine]).includes(engine) &&
          (!hidden.has(preferenceKey(m.provider==='deepseek' && routes?.deepSeekConnection?routes.deepSeekConnection:m.provider,m.id)) || modelKey(m)===active));
        return <label key={engine}><span>{engine==='codex'?'Codex':engine==='pi'?'Pi':'DSH'}{routes?.engine===engine && <small>当前使用</small>}</span>
          <select disabled={!routes || routes.disabled || !choices.length}
            value={active}
            onChange={e=>routes?.select(engine,e.target.value)}>
            <option value="" disabled>{choices.length?'选择模型':'暂无可用模型'}</option>
            {choices.map(m=><option key={modelKey(m)} value={modelKey(m)}>{m.providerLabel??m.provider} · {m.name}</option>)}
          </select>
        </label>;
      })}
      <p>选择后切换当前对话引擎和模型，已绑定的画布节点保持原配置。</p>
    </div>
  </>;
}

export function AccountModels({models,brand,refresh}:{models:PiStudioModel[];brand?:string;refresh?():void}){
  return <UnifiedModelList refresh={refresh} brand={brand} items={models.map(m=>({
    id:m.id,name:m.name,provider:m.provider,providerName:m.providerLabel,context:m.contextWindow,canThink:m.reasoning!==false,kinds:['对话'],
    controls:<p>{(m.engines??[m.engine]).filter(Boolean).join(' · ')}</p>
  }))}/>;
}
