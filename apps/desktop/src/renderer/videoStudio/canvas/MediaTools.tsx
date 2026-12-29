import {useRef,useState,useEffect} from 'react';
import type {StudioNode,VideoProject,StudioAsset,ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {previewMediaUri} from '../previewMediaUri';
import {applySettings,independentMedia,mediaSettings,templateDraft,type Settings,type MediaTemplate} from './mediaPresets';

export function MediaTools({project,node,locked,clipboard,copy,save,patch,position,select}:{
  project:VideoProject;node?:StudioNode;locked:boolean;clipboard?:Settings;
  copy(value:Settings):void;save(graph:VideoProject['graph'],label:string):void;
  patch(operations:ProjectOperation[],label:string):boolean;
  position():StudioNode['position'];select(id:string):void;
}){
  const [notice,setNotice]=useState('');
  const [name,setName]=useState('');
  const templates=project.graph.mediaTemplates??[];
  const settings=node&&independentMedia(node)?mediaSettings(node):undefined;
  const hasSettings=settings&&Object.keys(settings.params).length>0;
  function resize(width:number){
    if(!node||locked||width===node.canvasWidth)return;
    const nodes=project.graph.nodes.map(n=>n.id===node.id?{...n,canvasWidth:width}:n);
    save({...project.graph,nodes},'调整卡片宽度');
    setNotice('卡片宽度已改为 '+width+' px，不影响生成尺寸。');
  }
  function update(next:MediaTemplate[],label:string){
    if(locked)return;
    save({...project.graph,mediaTemplates:next},label);
    setNotice('已'+label);
  }
  if(!settings&&!templates.length)return null;
  return <div className="media-tools">
    {settings&&node&&<>
      <strong>卡片宽度</strong>
      {[280,360,520].map(w=><button type="button" key={w} disabled={locked} aria-pressed={node.canvasWidth===w} onClick={()=>resize(w)}>{w} px</button>)}
      <div className="media-settings-actions">
        <button type="button" disabled={!hasSettings} onClick={()=>{copy(settings);setNotice('已复制 '+Object.keys(settings.params).join('、'));}}>复制参数</button>
        <button type="button" disabled={locked||!clipboard||clipboard.capabilityId!==node.capabilityId||node.status!=='draft'||node.approval!=='required'||!!node.jobId} onClick={()=>{
          if(!clipboard||locked)return;
          try{if(patch([applySettings(node,clipboard)],'粘贴生成参数'))setNotice('已应用参数，保留原提示词。');}
          catch(error){setNotice((error as Error).message);}
        }}>粘贴参数</button>
      </div>
      <small>仅复制已设置的尺寸、比例、清晰度、时长或帧率。只能粘贴到同类待审批草稿。</small>
      <form onSubmit={event=>{
        event.preventDefault();
        if(locked||!name.trim()||templates.length>=12)return;
        if(templates.some(t=>t.title===name.trim())){setNotice('此名称已使用。');return;}
        update([...templates,{...settings,title:name.trim(),id:crypto.randomUUID()}],'保存模板');
        setName('');
      }}>
        <input aria-label="节点模板名称" placeholder="项目内模板名称" maxLength={40} value={name} onChange={e=>setName(e.target.value)}/>
        <button type="submit" disabled={locked||!name.trim()||templates.length>=12}>保存模板</button>
      </form>
    </>}
    {!!templates.length&&<small>项目模板 · {templates.length}/12 · 新建空提示词草稿，不绑定模型。</small>}
    {templates.map(t=><div key={t.id} className="template-row">
      <button type="button" disabled={locked} onClick={()=>{
        if(locked)return;
        try{
          const draft=templateDraft(t,project,position());
          if(patch([{type:'addNode',node:draft}],'从模板创建节点'))select(draft.id);
        }catch{setNotice('此模板不可用。');}
      }}>使用模板 · {t.title}</button>
      <button type="button" disabled={locked} aria-label={'删除模板 '+t.title} onClick={()=>update(templates.filter(a=>a.id!==t.id),'删除模板')}>×</button>
    </div>)}
    {notice&&<small role="status">{notice}</small>}
  </div>;
}

export function FullPreview({asset,close}:{asset:StudioAsset;close():void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    const media=el.querySelector('section');
    if(media?.requestFullscreen)void media.requestFullscreen().catch(()=>{/* The dialog already covers the viewport. */});
    return ()=>{if(media&&document.fullscreenElement===media)void document.exitFullscreen().catch(()=>{});el.close();};
  },[]);
  const src=previewMediaUri(asset);
  return <dialog aria-label="全屏预览" className="media-full" ref={dialog} onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <section><button type="button" onClick={close}>关闭预览</button>
    {asset.kind==='video'?<video src={src} controls playsInline muted/>:<img src={src} alt={asset.name}/>}</section>
  </dialog>;
}
