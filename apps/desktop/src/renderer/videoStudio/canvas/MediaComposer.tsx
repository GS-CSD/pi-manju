import {useCanvasImageAnchors} from './CanvasImageAnchors';
import {ReferenceOrder} from './ReferenceOrder';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ChevronDown,Ellipsis,Expand,GalleryHorizontalEnd,Link2,Plus,SlidersHorizontal,Sparkles,X} from 'lucide-react';
import {liblibEndFrame,readTimedShot,storyboardSource,storyboardTable,videoSubmissionDurations,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {firstFramePreview} from '../firstFrameSources';
import {previewImageUri} from '../previewImageUri';
import type {StudioInspectorTab} from './StudioNodeInspector';
import './mediaComposer.css';

export type MediaOptions={
  project:VideoProject;disabled:boolean;manifest?:string;tails?:ReactNode;
  setMode:(mode:string)=>void;clip?(file?:File):Promise<void>;
};
type Menu='references'|'params'|'more'|'mode';

function videoSummary(node:StudioNode,options:MediaOptions){
  const board=options.project.graph.nodes.find(n=>n.id===node.params.storyboardInput);
  try{
    const shot=readTimedShot(node);
    if(shot)return '镜 '+shot.sequence+' · '+shot.duration+'s';
    if(board){
      const src=storyboardSource(options.project,board);
      const rows=storyboardTable(src.text,src.generated).rows;
      return rows.length+' 镜 · '+Number(rows.reduce((s,r)=>s+r.duration,0).toFixed(3))+'s';
    }
  }catch{return '核对分镜';}
  const limits=videoSubmissionDurations(options.manifest??'',node.providerBinding?.modelId??'',true);
  const duration=node.params.duration??(limits.length===1?limits[0]:5);
  if(options.manifest==='liblibai'){
    const expert=node.params.mode==='pro'||(!node.params.mode&&['liblib-kling-video-o1','liblib-kling-v2-5-turbo'].includes(node.providerBinding?.modelId??''));
    return [expert?'专家':'标准',duration+'s'].join(' · ');
  }
  if(options.manifest==='vidu'){
    const frame=node.params.image_mode!=='reference_image' && (node.params.first_frame_url||firstFramePreview(options.project,node));
    return [node.params.resolution||'720p',duration+'s',frame?'跟随首帧':node.params.ratio||'16:9'].join(' · ');
  }
  return [node.params.resolution??'默认清晰度',duration===-1?'自动时长':duration+'s',node.params.ratio??'自动比例'].join(' · ');
}

export function MediaComposer({node,options,prompt,references,model,controls,execution,error,results,tab,settings,close,expand,remove,deleteDisabled}:{
  node:StudioNode;options:MediaOptions;prompt:ReactNode;references:ReactNode;model:ReactNode;controls:ReactNode;
  execution:ReactNode;error?:string;results:ReactNode;tab:(tab:StudioInspectorTab)=>void;
  settings():void;close():void;expand():void;remove():void;deleteDisabled:boolean;
}){
  const anchors=useCanvasImageAnchors();
  const [menu,setMenu]=useState<Menu>();
  const root=useRef<HTMLElement>(null);
  function open(which:Menu){
    setMenu(old=>old===which?undefined:which);
  }
  const video=node.capabilityId==='video.generate';
  const continuous=video&&!!node.params.continuousBoardId;
  const timed=continuous||video&&!!(node.params.timedShot||node.params.storyboardInput);
  const reference=node.inputs.reference?.find(binding=>binding.kind==='asset');
  const frame=reference?.kind==='asset'?options.project.assetIndex[reference.assetId]:firstFramePreview(options.project,node);
  const clipInput=node.inputs.video?.find(b=>b.kind==='asset');
  const clip=clipInput?.kind==='asset'?options.project.assetIndex[clipInput.assetId]:undefined;
  const [clipError,setClipError]=useState('');
  async function attach(file?:File){
    setClipError('');
    try{await options.clip?.(file);}catch(e){setClipError((e as Error).message);}
  }
  const referenceMode=node.params.image_mode==='reference_image';
  const preview=options.manifest==='kling' && node.providerBinding?.modelId==='kling-4.5-preview';
  const supportsClip=options.manifest==='volcengine-seedance'||(options.manifest==='kling' && !preview);
  const supportsReference=supportsClip||options.manifest==='studio-libtv-cli'||options.manifest==='liblibai' && liblibEndFrame(node.providerBinding?.modelId)||options.manifest==='vidu' && node.providerBinding?.modelId!=='viduq3-pro'||options.manifest==='minimax-h3'&&!/h3-max/i.test(node.providerBinding?.modelId??'');
  useEffect(()=>{
    if(!menu)return;
    const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setMenu(undefined);};
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[menu]);
  return <aside ref={root} aria-label={video?'视频工作台编辑面板':'图片工作台编辑面板'}
    className="studio-node-inspector studio-node-composer media-composer" onKeyDown={event=>{
      if(event.key==='Escape'&&menu){event.preventDefault();event.stopPropagation();setMenu(undefined);}
      if(event.key==='@'&&!timed&&event.target instanceof HTMLTextAreaElement&&!event.nativeEvent.isComposing){
        event.preventDefault();event.target.blur();setMenu('references');
      }
    }}>
    <div className="mc-heading">
      <h3>{continuous?'分镜参考':video?'视频提示词':'图片提示词'}</h3>
      <span title={node.title}>{node.title}</span>
      <button type="button" aria-label="更多操作" className="mc-icon" onClick={()=>open('more')} aria-expanded={menu==='more'}><Ellipsis size={18}/></button>
      <button className="mc-icon" type="button" aria-label="关闭节点详情" title="关闭" onClick={close}><X size={16}/></button>
    </div>
    <div className="mc-body">
    {options.tails}
    <div className="mc-entry" onPointerDown={event=>{
      if(event.target instanceof HTMLTextAreaElement)setMenu(undefined);
    }}>
      <button className="mc-add" type="button" aria-label={timed?'查看分镜输入':'添加参考素材'} title={timed?'查看分镜输入':'上传或选择参考图（@）'}
        aria-expanded={menu==='references'} onClick={()=>timed?tab('connections'):open('references')}>
        {frame&&!(timed&&options.tails&&node.params.tailFrameId)?<img src={previewImageUri(frame.uri)} alt={frame.name}/>:clip?<GalleryHorizontalEnd size={21}/>:timed?<Link2 size={21}/>:<Plus size={26} strokeWidth={1.6}/>}
        <span>{timed?'分镜':clip?'参考视频':'参考图'}</span>
      </button>
      <div className="mc-prompt">{continuous?<ReferenceOrder key={node.id} project={options.project} video={node} compact/>:prompt}</div>
    </div>
    {error&&<p className="mc-error" role="alert">{error}</p>}
    </div>
    <div className="mc-tools" role="group" aria-label="模型与生成参数">
      <div className="mc-model" onClick={()=>setMenu(undefined)}><span className="mc-label">模型</span>{model}</div>
      {video&&!timed&&<button type="button" className="mc-pill mc-mode-trigger" onClick={()=>open('mode')} aria-expanded={menu==='mode'}>
        <GalleryHorizontalEnd size={16}/>{clip?'视频参考':referenceMode?'图片参考':node.params.last_frame_url?'首尾帧':'首帧参考'}<ChevronDown size={13}/></button>}
      <button type="button" aria-label="生成参数" className="mc-pill mc-params" onClick={()=>open('params')} aria-expanded={menu==='params'}>
        <SlidersHorizontal size={15}/><span>{video?videoSummary(node,options):String(node.params.size || node.params.aspect_ratio || '图片尺寸')}</span><ChevronDown size={13}/></button>
      <div className="mc-run" title="提交生成可能计费">{execution}</div>
    </div>
    <section hidden={menu!=='references'} className="mc-popup mc-refs" aria-label="参考素材">
      <strong>参考素材</strong>
      {video&&!timed&&anchors&&<button type="button" disabled={options.disabled} onClick={()=>{setMenu(undefined);anchors.pick(node.id);}}><Plus size={14}/>从画布点选图片</button>}
      {references}
      {video&&!timed&&options.clip&&<>
        {supportsClip&&<label className="mc-clip">
          <Plus size={15}/>添加参考视频 · MP4
          <input type="file" aria-label="上传参考视频" accept="video/mp4" disabled={options.disabled} onChange={e=>{
            const file=e.target.files?.[0];e.target.value='';if(file)void attach(file);
          }}/>
        </label>}
        {clip&&<button type="button" disabled={options.disabled} onClick={()=>void attach()} title="移除参考视频"><X size={14}/>{clip.name}</button>}
        {(clip||supportsClip)&&<small>视频保存在本机。提交给远程模型时需可访问的媒体地址。</small>}
        {clipError&&<p role="alert">{clipError}</p>}
      </>}
      <button type="button" onClick={()=>tab('connections')}><Link2 size={14}/>管理上游连线</button>
    </section>
    {menu==='mode'&&<section className="mc-popup mc-mode" aria-label="参考模式">
      <button type="button" aria-pressed={!referenceMode} disabled={options.disabled} onClick={()=>{options.setMode('first_frame');setMenu(undefined);}}>首帧参考</button>
      <button type="button" aria-pressed={referenceMode} disabled={options.disabled||!supportsReference||!!node.params.last_frame_url} onClick={()=>{options.setMode('reference_image');setMenu(undefined);}}>图片参考</button>
      {options.manifest==='studio-libtv-cli'?<small>使用 CLI 上传所选参考图。首尾帧和多图参考以当前模型支持的模式为准。</small> :
        options.manifest==='liblibai'?<small>参考图需要公网 HTTPS 链接。{supportsReference?'可在更多参考设置中填写尾帧链接。':'支持单张首帧。'}</small> :
        preview ? <small>可灵 4.5 支持纯文字或一张 JPG、PNG 首帧。可在更多参考设置中指定尾帧。</small> :
        options.manifest==='dashscope-wan27-i2v' ? <small>万相使用一张首帧。要指定结束画面，请在更多参考设置中填写尾帧链接。</small> :
        options.manifest==='vidu' ? <small>{supportsReference?
        '首尾帧请在更多参考设置中填写尾帧链接。图片参考可连接多张上游图片。':'Q3 Pro 支持首帧和首尾帧。多图参考请选 Q4 Preview 或 Q3 Turbo。'}</small> :
        !supportsReference&&<small>请选择支持图片参考的视频模型。</small>}
      <button type="button" onClick={()=>open('references')}>选择参考素材</button>
      <button type="button" onClick={settings}>更多参考设置</button>
    </section>}
    {menu==='params'&&<section className="mc-popup mc-settings" aria-label="生成参数设置">
      <strong>{video?'视频参数':'图片尺寸与参数'}</strong>
      {controls}<button type="button" onClick={settings}>更多节点参数</button>
    </section>}
    {menu==='more'&&<section className="mc-popup mc-more" aria-label="节点操作">
      <button type="button" onClick={()=>tab('connections')}><Link2 size={15}/>连线</button>
      <button type="button" onClick={()=>tab('agent')}><Sparkles size={15}/>助手</button>
      {results&&<button type="button" onClick={()=>tab('results')}>查看结果</button>}
      <button type="button" onClick={expand}><Expand size={15}/>展开创作面板</button>
      <button type="button" onClick={settings}>更多节点参数</button>
      <button type="button" disabled={deleteDisabled} onClick={remove}>删除节点</button>
    </section>}
  </aside>;
}
