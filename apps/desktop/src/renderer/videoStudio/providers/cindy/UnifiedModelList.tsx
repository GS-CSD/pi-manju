// Adapted from Cindy 59ac4ce6 UnifiedModelList, Copyright 2026 XD Inc., Apache-2.0.
// Studio retains independent capability approval and selector visibility.
import {Fragment,useRef,useState,type ReactNode} from 'react';
import {ChevronDown,RefreshCw,Search,SlidersHorizontal} from 'lucide-react';
import {ModelSettings} from './ModelSettings';
import {effortLabels,effortValue,preferenceKey,usePreferences} from './modelPreferences';
import {modelBrand} from './modelBrand';
import {ProviderLogoMark} from './ProviderLogoMark';
import {visibilityKey,useHiddenModels,setVisibility,useVisibilityState,refreshVisibility} from './modelVisibility';

export type ModelEntry={
  provider:string;id:string;name:string; kinds:string[]; context?:number; cost?:{input?:number;output?:number};
  canThink?:boolean;efforts?:string[];effort?:string; providerName?:string; controls?:ReactNode; badge?:ReactNode;
};
const tabs=['全部','对话','图像','视频','语音合成','实时语音','音乐'];
function price(n?:number){return typeof n==='number' && Number.isFinite(n) && n>=0 ? '$'+n.toLocaleString('en-US',{maximumFractionDigits:6}):'—';}
function key(item:ModelEntry){return visibilityKey(item.provider,item.id);}
export function UnifiedModelList({items,refresh,busy=false,brand}:{items:ModelEntry[];refresh?:()=>void;busy?:boolean;brand?:string}){
  const search=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState('');
  const [kind,setKind]=useState('全部');
  const [mode,setMode]=useState(()=>{
    try{return localStorage.getItem('jarvis.studio.modelOrder')==='model'?'model':'brand';}catch{return 'brand';}
  });
  const preferences=usePreferences();
  const [manage,setManage]=useState(false);
  const [expanded,setExpanded]=useState('');
  const [folds,setFolds]=useState<string[]>([]);
  const hidden=useHiddenModels();
  const persistence=useVisibilityState();
  const locked=persistence!=='local'&&persistence!=='ready';
  const shown=items.filter(item=>!hidden.has(key(item))).length;
  const matches=items.filter(item=>(kind==='全部'||item.kinds.includes(kind))&&
    [item.name,item.id,item.providerName,modelBrand(item)?.label].some(s=>s?.toLowerCase().includes(query.trim().toLowerCase())));
  if(mode==='model')matches.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
  const groups=new Map<string,ModelEntry[]>();
  for(const item of matches){
    const group=mode==='brand' ? modelBrand(item)?.label || item.providerName || '其他' : '全部模型';
    const list=groups.get(group)??[];list.push(item);groups.set(group,list);
  }
  function batch(show:boolean){setVisibility(matches.map(key),show);setManage(false);}
  return <section className="cy-unified" aria-label="模型列表">
    <div className="cy-toolbar" data-testid="provider-model-toolbar">
      <div className="cy-model-tools">
        <div><strong>模型</strong><small aria-live="polite">{query.trim()||kind!=='全部'?`匹配 ${matches.length} 个`:`显示 ${shown} 个`}</small>
          <p>关闭开关只隐藏模型。仍可从选择器的「已隐藏」中选择，现有绑定保持不变。</p>
        </div>
        <div className="cy-tools-end">
          {refresh&&<button type="button" aria-label="读取模型" title="刷新模型" className="cy-icon" disabled={busy} onClick={refresh}><RefreshCw size={14}/></button>}
          <select value={mode} aria-label="排列模型" onChange={e=>{setMode(e.target.value);setFolds([]);
            try{localStorage.setItem('jarvis.studio.modelOrder',e.target.value);}catch{/* view only */}}}>
            <option value="brand">按厂商分组</option><option value="model">按模型名称排列</option>
          </select>
          <button type="button" className="cy-button" aria-expanded={manage} onClick={()=>setManage(!manage)}>管理<ChevronDown size={14}/></button>
        </div>
      </div>
      {locked && <div className="cy-persist" role={persistence.endsWith('Error')?'alert':'status'}>
        {persistence==='saving'?'正在保存显示设置…':persistence==='loading'?'正在读取本机显示设置…':<>
          {persistence==='saveError'?'未能确认保存，请重新读取本机配置。':'无法读取本机显示配置。'}
          <button className="cy-button" type="button" onClick={()=>void refreshVisibility()}>重新读取</button>
        </>}
      </div>}
      <div className="cy-model-filter">
        <div role="group" aria-label="模型类别">
          {tabs.filter(t=>t!=='音乐'||items.some(i=>i.kinds.includes(t))).map(t=><button type="button" key={t} aria-pressed={kind===t} onClick={()=>setKind(t)}>{t}</button>)}
        </div>
        <label className="cy-search"><Search size={14}/><input ref={search} type="search" placeholder="搜索模型" aria-label="筛选连接模型" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      </div>
      {manage&&<div className="cy-model-batch"><span>当前筛选 · {matches.length} 个</span>
        <button type="button" disabled={locked||!matches.length} onClick={()=>batch(true)}>全部显示</button>
        <button type="button" disabled={locked||!matches.length} onClick={()=>batch(false)}>全部隐藏</button>
        <button type="button" disabled={locked||!items.length} onClick={()=>{setVisibility(items.map(key),true);setManage(false);}}>恢复默认显示</button>
        <button type="button" onClick={()=>setFolds(folds.length?[]:[...groups.keys()])}>{folds.length?'展开全部':'折叠全部'}</button>
      </div>}
    </div>
    {matches.length>0 && <div className="cy-facts cy-fact-head"><span/><span>上下文上限</span><span title="美元 / 百万输入 token，— 表示未提供">输入</span><span title="美元 / 百万输出 token，— 表示未提供">输出</span><span>推理强度</span></div>}
    {[...groups].map(([group,rows])=><Fragment key={group}>
      <button type="button" className="cy-fold" aria-expanded={!folds.includes(group)} onClick={()=>setFolds(folds.includes(group)?folds.filter(g=>g!==group):[...folds,group])}>
        <ChevronDown size={13}/>{group}<small>{rows.length}</small>
      </button>
      {!folds.includes(group)&&rows.map(item=>{
        const id=key(item), visible=!hidden.has(id);
        const context=item.context && item.context>0?item.context.toLocaleString('en-US'):'—';
        const preference=preferences[preferenceKey(item.provider,item.id)];
        const level=preference?.effort??item.effort;
        const effort=level==='none'?'关闭':effortValue(level)?effortLabels[effortValue(level)!]:level || '—';
        return <article className="cy-model-entry" key={id}>
          <div className="cy-facts" data-visible={visible}>
            <div className="cy-fact-name">
              <ProviderLogoMark id={modelBrand(item)?.logoKind??brand} size={17}/>
              <span title={item.id}>{item.name}</span>{item.badge}
            </div>
            <span>{context}</span><span>{price(preference?.input??item.cost?.input)}</span><span>{price(preference?.output??item.cost?.output)}</span><span>{effort}</span>
            <button className="cy-icon" type="button" aria-expanded={expanded===id} aria-label={'配置模型 '+item.id} onClick={()=>setExpanded(expanded===id?'':id)}><SlidersHorizontal size={14}/></button>
            <button className="cy-toggle" disabled={locked} type="button" role="switch" aria-label={'显示模型 '+item.id} aria-checked={visible} onClick={()=>setVisibility([id],!visible)}><i/></button>
          </div>
          {expanded===id&&<div className="cy-model-details">
            <strong>{item.id}</strong><span>{item.kinds.join(' · ')||'暂无节点能力'}</span>
            <p>上下文上限 {context}　推理强度 {effort}</p>
            <p>每百万 token · 输入 {price(preference?.input??item.cost?.input)}　输出 {price(preference?.output??item.cost?.output)}</p>
            <ModelSettings item={item}/>
            {item.controls}
          </div>}
        </article>;
      })}
    </Fragment>)}
    {!matches.length&&<div className="cy-no-match">
      <Search size={20} aria-hidden="true"/>
      <strong>{items.length?'没有匹配的模型':'暂未读取到模型'}</strong>
      {items.length>0 && <button type="button" className="cy-button" onClick={()=>{
        setKind('全部');setQuery('');setFolds([]);search.current?.focus();
      }}>重置筛选</button>}
    </div>}
  </section>;
}
