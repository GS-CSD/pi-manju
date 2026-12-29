import {localVisual} from './canvasEdits';
import {useRef,useState,useEffect} from 'react';
import type {VideoProject,VisualConsistencyCard,StudioAsset} from '@jarvis/runtime/videoStudio/browser';
import {previewMediaUri} from '../previewMediaUri';
import {cards,libraries,replaceCards,releaseCard,type Shelf} from './visualLibraryData';
import './agentSelection.css';

import {historyKey,ProjectHistoryBar,type ProjectHistory} from './ProjectHistoryBar';

export function VisualLibrary({history,project,ids,images,locked,save,bind,close}:{
  history?:ProjectHistory;project:VideoProject;ids:string[];images:StudioAsset[];locked:boolean;
  save(next:VideoProject,label:string):void;bind(key:Shelf,card:VisualConsistencyCard,videoRef?:string):void;close():void;
}){
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=modal.current!;el.showModal();return ()=>el.close();},[]);
  const [shelf,setShelf]=useState<Shelf>('characterCards');
  const [label,setLabel]=useState(''),[description,setDescription]=useState('');
  const [views,setViews]=useState<Record<string,string>>({});
  const [notice,setNotice]=useState('');
  const [chosen,setChosen]=useState<Record<string,string>>({});
  const selected=project.graph.nodes.filter(n=>ids.includes(n.id));
  const video=selected.some(n=>n.capabilityId==='video.generate');
  const list=cards(project,shelf);
  const locks=new Map(project.graph.nodes.filter(n=>ids.includes(n.id)).flatMap(n=>(n.visualLocks??[]).map(l=>[l.cardId,l] as const)));
  function attempt(fn:()=>void,message:string){
    if(locked)return;
    try{fn();setNotice(message);}catch(e){setNotice((e as Error).message);}
  }
  function create(){
    if(!label.trim()||!description.trim())return;
    if(list.some(c=>c.label===label.trim()))throw Error('同类名称已存在。');
    const picked=images.filter(a=>views[a.id]);
    if(picked.length>6)throw Error('最多选择 6 张参考图。');
    const card={id:'card_'+crypto.randomUUID(),label:label.trim(),description:description.trim(),
      visualAnchors:picked.map((a,i)=>'参考图 '+(i+1)+' · '+views[a.id]),referenceAssetIds:picked.map(a=>a.id)};
    save(replaceCards(project,shelf,[...list,card]),'保存'+libraries[shelf]+'卡');
    setLabel('');setDescription('');setViews({});
  }
  const dirty=!!label||!!description||Object.values(views).some(Boolean);
  const actions=history&&!locked?{...history,travel:(redo:boolean)=>{setNotice('');setChosen({});history.travel(redo);}}:undefined;
  return <dialog ref={modal} className="agent-selection visual-library" aria-label="项目视觉库" onCancel={close} onKeyDown={e=>historyKey(e,dirty?undefined:actions)}>
    <header><strong>项目视觉库</strong><button type="button" onClick={close}>关闭视觉库</button></header>
    <ProjectHistoryBar history={actions} dirty={dirty}/>
    <section>
      <div>{(Object.keys(libraries) as Shelf[]).map(key=><button type="button" key={key} aria-pressed={key===shelf}
        onClick={()=>{setShelf(key);setNotice('');}}>{libraries[key]} · {cards(project,key).length}</button>)}</div>
      <small>选中图片结果可建多视角参考。图片草稿可锁定多张，视频草稿需选一张并切换为图片参考。执行前请核对模型支持范围。</small>
      {selected.length>1&&locks.size>0&&<section aria-label="视觉连续性">
        <strong>视觉连续性 · {selected.length} 个节点</strong>
        <small>检查锁定卡与所选视角。不同视角可用于同一角色，请结合画面判断。</small>
        {[...locks.values()].map(lock=>{
          const absent=selected.filter(n=>!n.visualLocks?.some(l=>l.cardId===lock.cardId));
          const variants=new Set(selected.flatMap(n=>n.visualLocks?.filter(l=>l.cardId===lock.cardId).map(l=>JSON.stringify(l.references))??[]));
          return <p key={lock.cardId}>{lock.text.split('】')[0]}】 · {variants.size} 组参考
            {absent.length?' · 未锁定 '+absent.slice(0,5).map(n=>n.title).join('、')+(absent.length>5?'等 '+absent.length+' 个':''):' · 全部锁定'}</p>;
        })}
      </section>}
      {notice&&<p role="status">{notice}</p>}
      {list.map(c=><section key={c.id}>
        <strong>{c.label}</strong><span>{c.description}</span>
        <small>{c.visualAnchors.join(' · ')}</small>
        {video&&Boolean(c.referenceAssetIds?.length)&&<>
          <small>为视频指定参考图。只绑定选定视角，不会覆盖首尾帧。</small>
          {c.referenceAssetIds?.slice(0,6).map((id,i)=>{
            const a=project.assetIndex[id];
            const label=c.visualAnchors.find(text=>text.startsWith('参考图 '+(i+1)+' · '))??'参考图 '+(i+1);
            return <div key={id}>
              {a&&localVisual(project.id,a)&&<img src={previewMediaUri(a)} width={68} height={44} style={{objectFit:'contain'}} alt={a.name}/>}
              <button type="button" aria-pressed={chosen[c.id]===id} disabled={a?.kind!=='image'||locked}
                onClick={()=>setChosen({...chosen,[c.id]:id})}>{label}</button>
            </div>;
          })}
        </>}
        <div>
          <button type="button" disabled={locked||!ids.length||locks.has(c.id)} onClick={()=>attempt(()=>bind(shelf,c,chosen[c.id]),'已锁定到 '+ids.length+' 个草稿，生成仍需审批。')}>锁定到选区 · {c.label}</button>
          {c.id.startsWith('card_')&&<button type="button" disabled={locked||project.graph.nodes.some(n=>n.visualLocks?.some(l=>l.cardId===c.id)||JSON.stringify(n.params).includes(c.id))}
            aria-label={'删除设定 '+c.label} onClick={()=>attempt(()=>save(replaceCards(project,shelf,list.filter(i=>i.id!==c.id)),'移除视觉设定'),'已移除，可撤销。')}>移除</button>}
        </div>
      </section>)}
      {[...locks.values()].map(lock=><div key={lock.cardId}><span>{lock.text}</span>
        <button type="button" disabled={locked} onClick={()=>attempt(()=>save(releaseCard(project,lock.cardId,ids),'解锁视觉设定'),'已解锁，仍保留描述和参考输入。')}>解锁</button></div>)}
    </section>
    <section>
      <strong>新建{libraries[shelf]}卡</strong>
      <input aria-label="设定名称" placeholder="设定名称" maxLength={60} value={label} onChange={e=>setLabel(e.target.value)}/>
      <textarea aria-label="固定特征" rows={2} placeholder="需要保持一致的外观、光线或配色" maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/>
      {images.slice(0,20).map((a,i)=><div key={a.id}>
        <img width={68} height={44} src={previewMediaUri(a)} alt={a.name} style={{objectFit:'contain'}}/>
        <span>{a.name}</span>
        <select aria-label={'视角 '+(i+1)} value={views[a.id]??''} onChange={e=>setViews({...views,[a.id]:e.target.value})}>
          <option value="">不使用</option>{['正面','侧面','背面','俯视','远景','细节','风格'].map(v=><option key={v}>{v}</option>)}
        </select>
      </div>)}
      <button type="button" disabled={locked||!label.trim()||!description.trim()} onClick={()=>attempt(create,'已保存到当前项目。')}>保存设定</button>
    </section>
  </dialog>;
}
