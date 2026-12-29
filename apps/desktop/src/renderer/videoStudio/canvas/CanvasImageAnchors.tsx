import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {ImagePlus,Pin,Scan,X} from 'lucide-react';
import {assertBoundInputsCurrent,imageSourceVersion,resolveCanvasAgentInputs,type ProjectOperation,type StudioAsset,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {previewImageUri} from '../previewImageUri';
import {ImageLightbox} from '../NodeImagePreview';
import {canvasCast} from './canvasCast';
import {anchorAsset,anchorImageUses,assertAnchorTarget,IMAGE_ANCHOR_MIME,imageAnchorOperations,imageAnchorPoint,imageUseLabel,removeImageAnchor,type ImageAnchor,type ImageUse} from './imageAnchors';
import {ImageInputReview,effectiveImageRows} from './ImageInputReview';
import {annotationOperations,reloadVerifiedPreview,verifiedImagePreview} from './confirmedImageEdits';
import type {VerifiedProjectImage} from '../../../media/verifyProjectImages';
import './imageAnchors.css';

type Pending={nodeId:string;anchor:ImageAnchor;use:ImageUse;revision:string;editing?:boolean};
type AnchorContext={project:VideoProject;locked:boolean;anchor?:ImageAnchor;target?:string;pin(a:ImageAnchor):void;pick(nodeId:string):void;offer(nodeId:string,a:ImageAnchor):void;manifest(node:StudioNode):string;review(node:StudioNode):void;inspect(node:StudioNode,id:string):void;remove(node:StudioNode,id:string):void};
const Context=createContext<AnchorContext|undefined>(undefined);
export const useCanvasImageAnchors=()=>useContext(Context);

export function CanvasImageAnchors({project,locked,manifest,apply,verify,frameDraft,children}:{project:VideoProject;locked:boolean;manifest(node:StudioNode):string;apply(ops:ProjectOperation[],label:string):boolean;verify?(ids:string[]):Promise<VerifiedProjectImage[]>;frameDraft?(source:{nodeId:string;assetId:string}):void;children:ReactNode}){
  const [anchor,setAnchor]=useState<ImageAnchor>(),[target,setTarget]=useState<string>(),[pending,setPending]=useState<Pending>(),[error,setError]=useState(''),[replace,setReplace]=useState(false),[needsReplace,setNeedsReplace]=useState(false),[library,setLibrary]=useState(false);
  const [reviewId,setReviewId]=useState(''),[checking,setChecking]=useState(false);
  const [pendingFile,setPendingFile]=useState<VerifiedProjectImage>(),[previewLoaded,setPreviewLoaded]=useState('');
  const [previewUri,setPreviewUri]=useState<string>(),[previewCycle,setPreviewCycle]=useState(0),[previewBusy,setPreviewBusy]=useState(false),[previewError,setPreviewError]=useState('');
  const previewRequest=useRef(0),previewBlob=useRef<string>();
  const dialogEpoch=useRef(0);
  const latest=useRef(project);latest.current=project;
  async function verifyFiles(ids:string[]){if(!verify)throw Error('当前环境无法从可信宿主核对图片，请先保存项目并连接本机服务。');return verify(ids);}
  const dialog=useRef<HTMLDialogElement>(null);
  function releasePreview(){if(previewBlob.current)URL.revokeObjectURL(previewBlob.current);previewBlob.current=undefined;}
  function closePending(){++dialogEpoch.current;++previewRequest.current;releasePreview();setPending(undefined);setPendingFile(undefined);setPreviewUri(undefined);setPreviewLoaded('');setPreviewBusy(false);setPreviewError('');setChecking(false);setError('');}
  function beginPending(value:Pending){++dialogEpoch.current;++previewRequest.current;releasePreview();setPendingFile(undefined);setPreviewUri(undefined);setPreviewLoaded('');setPreviewError('');setChecking(false);setPending(value);}
  async function refreshPending(value:Pending,epoch:number,force=false){
    const request=++previewRequest.current;setPreviewBusy(true);setPreviewLoaded('');setPreviewError('');
    const current=()=>dialogEpoch.current===epoch&&previewRequest.current===request;
    let blob:string|undefined;
    try{
      const asset=project.assetIndex[value.anchor.assetId],files=await verifyFiles([value.anchor.assetId]);
      if(!current())return;
      const file=files.find(f=>f.assetId===asset?.id);if(!asset||!file)throw Error('宿主未返回当前图片。');
      verifiedImagePreview(project,asset,file);
      blob=await reloadVerifiedPreview(file);
      if(!current()){if(blob)URL.revokeObjectURL(blob);return;}
      releasePreview();previewBlob.current=blob;setPreviewUri(blob);setPendingFile(file);setPreviewCycle(request);
    }catch(e){if(current())setPreviewError((e as Error).message);}finally{if(current())setPreviewBusy(false);}
  }
  useEffect(()=>{setAnchor(undefined);setTarget(undefined);closePending();},[project.id]);
  useEffect(()=>{if(pending&&!dialog.current?.open)dialog.current?.showModal();},[pending]);
  useEffect(()=>{if(!pending)return;const epoch=dialogEpoch.current;void refreshPending(pending,epoch).catch(e=>{if(dialogEpoch.current===epoch)setError((e as Error).message);});},[pending?.nodeId,pending?.anchor.assetId,pending?.revision,pending?.editing]);
  useEffect(()=>()=>{++dialogEpoch.current;++previewRequest.current;releasePreview();},[]);
  function offer(nodeId:string,a:ImageAnchor){
    setError('');setReplace(false);setNeedsReplace(false);
    try{
      if(locked)throw Error('当前画布已锁定，请等待操作结束。');
      anchorAsset(project,a);
      const node=project.graph.nodes.find(n=>n.id===nodeId);if(!node)throw Error('视频节点已不存在。');
      assertAnchorTarget(project,node);
      const uses=anchorImageUses(node,manifest(node));
      if(!uses.length)throw Error('当前模型或模式没有适用的图片入口。请在视频设置中选择支持的模型与图片模式。');
      beginPending({nodeId,anchor:a,use:uses.includes(a.characterId?'character':'reference')?a.characterId?'character':'reference':uses[0],revision:project.headRevision});
      setLibrary(false);
    }catch(e){setError((e as Error).message);}
  }
  function pin(a:ImageAnchor){
    if(target){offer(target,a);return;}
    try{anchorAsset(project,a);setAnchor(a);setError('');}catch(e){setError((e as Error).message);}
  }
  const value:AnchorContext={project,locked,anchor,target,pin,pick(id){if(locked)return;setAnchor(undefined);setTarget(id);setLibrary(true);setError('');},offer,manifest,review:node=>{closePending();setReviewId(node.id);},
    inspect(node,id){
      try{
        if(locked)throw Error('画布已锁定。');
        assertAnchorTarget(project,node);
        const record=Array.isArray(node.params.imageAnchors)&&node.params.imageAnchors.find(v=>v&&typeof v==='object'&&!Array.isArray(v)&&v.assetId===id);
        if(!record||typeof record!=='object'||Array.isArray(record))return;
        const a:ImageAnchor={projectId:project.id,assetId:id,...(typeof record.characterId==='string'?{characterId:record.characterId}:{}),...(record.point&&typeof record.point==='object'&&!Array.isArray(record.point)&&typeof record.point.x==='number'&&typeof record.point.y==='number'?{point:{x:record.point.x,y:record.point.y}}:{})};
        anchorAsset(project,a);setError('');setReplace(false);setNeedsReplace(false);
        beginPending({nodeId:node.id,anchor:a,use:record.use as ImageUse,revision:project.headRevision,editing:true});
      }catch(e){setError((e as Error).message);}
    },
    remove(node,id){try{if(locked)throw Error('画布已锁定。');try{assertBoundInputsCurrent(project,node,new Map(project.graph.nodes.map(n=>[n.id,n])));}catch{setReviewId(node.id);return;}apply(removeImageAnchor(project,node,id),'移除图片参考');}catch(e){setError((e as Error).message);}}};
  const asset=anchor&&project.assetIndex[anchor.assetId];
  const pendingNode=pending&&project.graph.nodes.find(n=>n.id===pending.nodeId);
  const pendingAsset=pending&&project.assetIndex[pending.anchor.assetId];
  const displayedError=error||previewError;
  return <Context.Provider value={value}>{children}
    <div className="anchor-mobile-tools"><button type="button" onClick={()=>{setLibrary(true);setTarget(undefined);}}>图片引用 · 固定入口</button></div>
    {reviewId&&project.graph.nodes.filter(n=>n.id===reviewId).map(node=><ImageInputReview key={node.id+project.headRevision} project={project} node={node} locked={locked} verify={verifyFiles} apply={apply} close={()=>setReviewId('')}/>)}
    {(anchor||target||error)&&<section className="anchor-tray nodrag nopan" aria-label="图片锚定状态">
      {asset&&<img src={previewImageUri(asset.uri)} alt={asset.name}/>}
      <div><strong>{anchor?'已锚定 · '+(asset?.name??'图片'):target?'点选图片以添加到视频':'图片参考'}</strong><small>{target?'点击画布、角色或素材图片；也可在下方选图。':anchor?'再选择视频节点的“使用锚定图”，或拖入节点主体。':'未修改视频输入。'}</small>{error&&<p role="alert">{error}</p>}</div>
      <button type="button" onClick={()=>{setAnchor(undefined);setTarget(undefined);setError('');setLibrary(false);}} aria-label="取消图片锚定"><X size={16}/></button>
    </section>}
    {library&&<section className="anchor-library" aria-label="点选项目图片">
      <header><strong>选择项目图片</strong><button onClick={()=>setLibrary(false)} aria-label="收起选图面板"><X size={16}/></button></header>
      <label>目标视频<select aria-label="固定入口目标视频" value={target??''} onChange={e=>setTarget(e.target.value||undefined)}><option value="">先选择视频节点</option>{project.graph.nodes.filter(n=>n.capabilityId==='video.generate').map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select></label>
      {target&&project.graph.nodes.filter(n=>n.id===target).map(n=><button key={n.id} type="button" onClick={()=>{setLibrary(false);setReviewId(n.id);}}>核对目标视频全部图片输入</button>)}
      <small>点击图片添加；选择原图局部位置后可移动或移除标注。不会上传或生成。</small>
      <div>{Object.values(project.assetIndex).filter(a=>a.kind==='image').map(a=>{
        const card=canvasCast(project).find(c=>c.portrait?.id===a.id);
        const source=project.graph.nodes.find(n=>['image.generate','image.edit'].includes(n.capabilityId)&&['succeeded','cached'].includes(n.status)&&n.outputAssetIds.includes(a.id));
        return <div key={a.id}><AnchorImage asset={a} characterId={card?.id} label={card?.name??a.name}/>{source&&frameDraft&&<button type="button" disabled={locked} aria-label={'从确切图片创建草稿：'+a.name} onClick={()=>{setLibrary(false);frameDraft({nodeId:source.id,assetId:a.id});}}>用此版本转视频</button>}</div>;
      })}</div>
    </section>}
    {pending&&pendingNode&&pendingAsset&&<dialog ref={dialog} className="anchor-dialog" aria-label="添加图片参考" onCancel={closePending} onKeyDown={e=>e.stopPropagation()}>
      <header><strong>添加到 {pendingNode.title}</strong><button onClick={closePending} aria-label="取消添加图片"><X size={18}/></button></header>
      <div className="anchor-confirm-preview">{pendingFile&&previewUri?<img key={pendingFile.previewUri+':'+previewCycle} src={previewUri} data-preview-source={pendingFile.previewUri} data-source-checksum={pendingFile.checksum} alt={pendingAsset.name} onLoad={event=>{const request=previewCycle,epoch=dialogEpoch.current,image=event.currentTarget;const loaded=()=>{if(request===previewRequest.current&&epoch===dialogEpoch.current){setPreviewLoaded(pendingFile.checksum);setPreviewError('');}};const failed=()=>{if(request===previewRequest.current&&epoch===dialogEpoch.current){setPreviewLoaded('');setPreviewError('当前图片解码失败，请刷新重试。');}};if(image.decode)void image.decode().then(loaded,failed);else loaded();}} onError={()=>{if(previewCycle===previewRequest.current){setPreviewLoaded('');setPreviewError('宿主当前图片预览无法读取，未保存。');}}}/>:<span>正在读取宿主当前图片…</span>}<div><b>{pending.anchor.characterId?canvasCast(project).find(c=>c.id===pending.anchor.characterId)?.name:pendingAsset.name}</b><small>{pendingAsset.name}</small><small>精确素材：{pendingAsset.id}</small><small>显示宿主当前文件的指纹预览；点位编辑不会更新原确认证据。</small></div></div>
      <button type="button" disabled={checking} onClick={()=>{setError('');void refreshPending(pending,dialogEpoch.current,true);}}>刷新实际图片</button>
      <label>图片用途<select aria-label="锚定图片用途" disabled={pending.editing} value={pending.use} onChange={e=>{setPending({...pending,use:e.target.value as ImageUse});setReplace(false);setError('');}}>{anchorImageUses(pendingNode,manifest(pendingNode)).filter(u=>u!=='character'||pending.anchor.characterId).map(u=><option key={u} value={u}>{imageUseLabel[u]}</option>)}</select></label>
      <small>保持当前图片模式，不修改提示词。尾帧请使用已有首尾帧设置入口。</small>
      {pendingFile&&previewUri&&<LocalAnchorEditor key={previewCycle} asset={pendingAsset} uri={previewUri} point={pending.anchor.point} change={point=>setPending({...pending,anchor:{...pending.anchor,point}})}/>}
      <p>局部锚点仅为本地标注；模型接收整图参考，不执行识别、抠图或精准空间控制。</p>
      {displayedError&&<p role="alert">{displayedError==='REPLACE_REQUIRED'?'已有首帧或图片输入。只有明确确认后才替换生效的首帧，原上游依赖保留。':displayedError}</p>}
      {needsReplace&&<label><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)}/>我确认替换现有首帧</label>}
      <footer><button onClick={closePending}>取消</button><button disabled={locked||checking||previewBusy||!pendingFile||previewLoaded!==pendingFile.checksum} onClick={async()=>{
        const epoch=dialogEpoch.current;
        let hostVerified=false;
        setChecking(true);
        try{
          if(project.headRevision!==pending.revision)throw Error('项目已变化，请取消并重新添加。');
          if(locked)throw Error('画布已锁定。');
          if(previewBusy||!pendingFile||previewLoaded!==pendingFile.checksum)throw Error('请先查看宿主当前图片，再确认。');
          assertAnchorTarget(project,pendingNode);
          anchorAsset(project,pending.anchor);
          const files=await verifyFiles([pending.anchor.assetId]);
          if(epoch!==dialogEpoch.current)return;
          if(latest.current.headRevision!==pending.revision||latest.current.id!==project.id)throw Error('核对期间项目已变化，请重新选择。');
          const file=files.find(v=>v.assetId===pending.anchor.assetId);
          if(!file||file.sourceVersion!==imageSourceVersion(pendingAsset))throw Error('宿主图片来源与当前素材不同，请保存并重新选择。');
          verifiedImagePreview(project,pendingAsset,file);hostVerified=true;
          const changed=file.checksum!==pendingFile.checksum||file.sourceVersion!==pendingFile.sourceVersion;
          if(changed)await refreshPending(pending,epoch,true);
          if(epoch!==dialogEpoch.current)return;
          if(!pending.editing&&changed)throw Error('图片来源或内容已变化，已刷新实际图片。请查看新图后再次明确确认添加。');
          const ops=pending.editing?annotationOperations(project,pendingNode,pending.anchor,file):imageAnchorOperations(project,pending.nodeId,pending.anchor,pending.use,manifest(pendingNode),replace,file);
          if(!pending.editing)for(const op of ops)if(op.type==='setNodeParams'&&Array.isArray(op.params.imageAnchors))op.params.imageAnchors=op.params.imageAnchors.map(v=>v&&typeof v==='object'&&!Array.isArray(v)&&v.assetId===pending.anchor.assetId?{...v,sourceVersion:file.sourceVersion,verifiedChecksum:file.checksum}:v);
          if(apply(ops,pending.editing?'编辑局部标注':'添加'+imageUseLabel[pending.use])){closePending();setAnchor(undefined);setTarget(undefined);}
        }catch(e){if(epoch===dialogEpoch.current){const message=(e as Error).message;setError(message);if(!hostVerified){++previewRequest.current;setPreviewLoaded('');setPreviewError('核验失败，必须重新加载图片并成功解码后再确认。');}if(message==='REPLACE_REQUIRED')setNeedsReplace(true);}}finally{if(epoch===dialogEpoch.current)setChecking(false);}
      }}>{pending.editing?'保存标注':replace?'确认替换首帧':'添加参考'} · 不生成</button></footer>
    </dialog>}
  </Context.Provider>;
}

export function AnchorImage({asset,characterId,label,compact=false}:{asset:StudioAsset;characterId?:string;label?:string;compact?:boolean}){
  const context=useCanvasImageAnchors(),[preview,setPreview]=useState(false);
  const image=useRef<HTMLImageElement>(null);
  const a:ImageAnchor={projectId:context?.project.id??'',assetId:asset.id,...(characterId?{characterId}:{})};
  const pinned=context?.anchor?.assetId===asset.id;
  if(!context)return <><button type="button" className="anchor-image-pick" onClick={()=>setPreview(true)}><img src={previewImageUri(asset.uri)} alt={(label??asset.name)+' 大图预览'}/></button>{preview&&<ImageLightbox title={asset.name} uri={previewImageUri(asset.uri)} close={()=>setPreview(false)}/>}</>;
  return <div className={`anchor-image nodrag nopan ${compact?'is-compact':''}`} data-pinned={pinned||undefined} draggable={!!context&&!context.locked}
    onPointerDown={e=>e.stopPropagation()} onDragStart={e=>{if(!context||context.locked){e.preventDefault();return;}e.stopPropagation();e.dataTransfer.setData(IMAGE_ANCHOR_MIME,JSON.stringify(a));e.dataTransfer.effectAllowed='copy';}}
    onClick={e=>e.stopPropagation()}>
    <button type="button" className="anchor-image-pick" aria-label={'锚定图片：'+(label??asset.name)} disabled={context?.locked} onClick={e=>{const img=image.current;const point=e.detail&&img?imageAnchorPoint(img.getBoundingClientRect(),{width:img.naturalWidth,height:img.naturalHeight},e.clientX,e.clientY):undefined;context?.pin({...a,...(point?{point}:{})});}}>
      <img ref={image} src={previewImageUri(asset.uri)} alt={label??asset.name} draggable={false}/><span><Pin size={13}/>{pinned?'已锚定':context?.target?'点选添加':'点击锚定 · 拖入视频'}</span>
    </button>
    <button type="button" className="anchor-preview" aria-label={'预览原图：'+asset.name} onClick={()=>setPreview(true)}><Scan size={14}/></button>
    {preview&&<ImageLightbox title={asset.name} uri={previewImageUri(asset.uri)} close={()=>setPreview(false)}/>}
  </div>;
}

export function AnchorVideoTarget({node,children}:{node:StudioNode;children:ReactNode}){
  const ctx=useCanvasImageAnchors(),[over,setOver]=useState(false);
  if(!ctx||node.capabilityId!=='video.generate')return <>{children}</>;
  const records=Array.isArray(node.params.imageAnchors)?node.params.imageAnchors.flatMap(v=>v&&typeof v==='object'&&!Array.isArray(v)&&typeof v.assetId==='string'?[v]:[]):[];
  const actualRows=effectiveImageRows(ctx.project,node);
  let anchorIssue='';
  if(records.length||node.params.imageAnchorRecoveryRequired||node.params.imageInputsReviewed)try{resolveCanvasAgentInputs(ctx.project,node.id);}catch(error){anchorIssue=(error as Error).message;}
  const displayRows=actualRows;
  const uses=anchorImageUses(node,ctx.manifest(node));
  return <div className="anchor-video-target" data-anchor-over={over||undefined} data-anchor-ready={!!ctx.anchor||!!ctx.target||undefined}
    onClickCapture={e=>{if(ctx.anchor&&e.target instanceof HTMLElement&&!e.target.closest('button,a,input,select,textarea,video,audio')){e.preventDefault();e.stopPropagation();ctx.offer(node.id,ctx.anchor);}}}
    onDragOver={e=>{if(!e.dataTransfer.types.includes(IMAGE_ANCHOR_MIME))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect=ctx.locked?'none':'copy';setOver(true);}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setOver(false);}}
    onDrop={e=>{if(!e.dataTransfer.types.includes(IMAGE_ANCHOR_MIME))return;e.preventDefault();e.stopPropagation();setOver(false);try{ctx.offer(node.id,JSON.parse(e.dataTransfer.getData(IMAGE_ANCHOR_MIME)));}catch{/* The drop remains a no-op for malformed external payloads. */}}}>
    {children}
    {over&&<div className="anchor-drop-hint"><ImagePlus size={22}/><strong>{ctx.locked?'当前节点已锁定':uses.includes('reference')?'松手添加 · 角色 / 图片参考':uses.includes('first')?'松手选择 · 首帧':'当前模式不支持图片'}</strong><small>不会自动生成或覆盖输入</small></div>}
    <section className="anchor-reference-strip nodrag nopan" aria-label={node.title+' 图片参考条'} onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
      {anchorIssue&&<p role="alert">{anchorIssue}</p>}
      {displayRows.map(row=>{const id=row.assetId,asset=ctx.project.assetIndex[id],r=records.find(v=>v.assetId===id);return <div className="anchor-reference" key={row.key}>{asset?<button type="button" className="anchor-reference-thumb" disabled={ctx.locked} aria-label={'编辑标注：'+asset.name} onClick={()=>r?ctx.inspect(node,id):ctx.review(node)}><img src={previewImageUri(asset.uri)} alt={asset.name}/></button>:<span>失效图片</span>}<span><b>{r?.characterId?canvasCast(ctx.project).find(c=>c.id===r.characterId)?.name??asset?.name??id:asset?.name??id}</b><small>{row.kind==='orphan'?'失配锚定 · 未生效':row.kind==='edge'?'上游实际图片':r?imageUseLabel[r.use as ImageUse]??'参考图':'实际输入 · 待核对'}{r?.point?' · 局部标注':''}</small></span><button disabled={ctx.locked} aria-label={'移除参考：'+(asset?.name??id)} onClick={()=>r&&!anchorIssue&&row.kind!=='edge'?ctx.remove(node,id):ctx.review(node)}><X size={13}/></button></div>;})}
      <button disabled={ctx.locked} onClick={()=>ctx.review(node)}>核对全部图片输入</button>
      <div className="anchor-reference-actions"><button disabled={ctx.locked} type="button" onClick={()=>ctx.pick(node.id)}><ImagePlus size={14}/>点选图片</button>{ctx.anchor&&<button disabled={ctx.locked} type="button" onClick={()=>ctx.offer(node.id,ctx.anchor!)}><Pin size={14}/>使用锚定图</button>}<small>{records.length?'可移除后重新选图':'或拖图片到节点主体'}</small></div>
    </section>
  </div>;
}

export function LocalAnchorEditor({asset,uri,point,change}:{asset:StudioAsset;uri?:string;point?:{x:number;y:number};change(p?:{x:number;y:number}):void}){
  const img=useRef<HTMLImageElement>(null);
  const move=(e:React.PointerEvent<HTMLDivElement>)=>{const image=img.current;if(!image)return;const p=imageAnchorPoint(image.getBoundingClientRect(),{width:image.naturalWidth,height:image.naturalHeight},e.clientX,e.clientY);if(p)change(p);};
  return <section className="anchor-local" aria-label="局部主体标注"><div onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);move(e);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))move(e);}} onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}>
    <img ref={img} src={uri??previewImageUri(asset.uri)} alt="点击原图标注主体" draggable={false}/>
    {point&&<span className="anchor-local-marker" style={{left:point.x*100+'%',top:point.y*100+'%'}}>+</span>}
  </div><label>横向位置<input aria-label="锚点横坐标" type="range" min="0" max="100" value={(point?.x??.5)*100} onChange={e=>change({x:Number(e.target.value)/100,y:point?.y??.5})}/></label><label>纵向位置<input aria-label="锚点纵坐标" type="range" min="0" max="100" value={(point?.y??.5)*100} onChange={e=>change({x:point?.x??.5,y:Number(e.target.value)/100})}/></label><button type="button" disabled={!point} onClick={()=>change(undefined)}>移除局部锚点</button></section>;
}
