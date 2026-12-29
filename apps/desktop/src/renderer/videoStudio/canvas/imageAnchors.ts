import {acceptsShotFrame,assertBoundInputsCurrent,findCanvasCycle,shotDependencies,resolveCanvasAgentInputs,shotVideoAdapter,type ProjectOperation,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {imageSourceVersion,projectImagePath,unresolvedAnchorConflict} from '@jarvis/runtime/videoStudio/browser';
import {frameDraftImageUri} from './frameDraftImage';
import {canvasCast} from './canvasCast';

export type ImageAnchor={projectId:string;assetId:string;characterId?:string;point?:{x:number;y:number}};
export type ImageUse='reference'|'character'|'first';
export const imageUseLabel={reference:'参考图',character:'角色参考',first:'首帧'};
export const IMAGE_ANCHOR_MIME='application/x-jarvis-image-anchor';

export function anchorAsset(project:VideoProject,anchor:ImageAnchor){
  if(anchor.projectId!==project.id)throw Error('只能引用当前项目的图片。');
  const asset=project.assetIndex[anchor.assetId];
  if(!asset||asset.kind!=='image'||!frameDraftImageUri(asset))throw Error('图片不可用，请选择本项目已保存的可信图片。');
  if(asset.uri.startsWith('/api/jarvis/studio-image/')&&!projectImagePath(asset.uri,project.id))throw Error('图片地址不属于当前项目。');
  if(anchor.point&&(!Number.isFinite(anchor.point.x)||!Number.isFinite(anchor.point.y)||anchor.point.x<0||anchor.point.x>1||anchor.point.y<0||anchor.point.y>1))throw Error('图片锚点坐标无效。');
  if(anchor.characterId){
    const card=canvasCast(project).find(c=>c.id===anchor.characterId);
    const picture=project.graph.nodes.find(n=>n.id===asset.provenance.nodeId);
    const explicit=project.brief.characterCards?.find(c=>c.id===anchor.characterId)?.referenceAssetIds?.includes(asset.id);
    if(!card||!(explicit||card.portrait?.id===asset.id||picture?.params.portraitOf===anchor.characterId&&picture.outputAssetIds.includes(asset.id)))throw Error('这张图片不属于所选角色，请重新核对角色与版本。');
  }
  const source=project.graph.nodes.find(n=>n.id===asset.provenance.nodeId);
  if(asset.provenance.source==='generated'&&(!source||!['succeeded','cached'].includes(source.status)||!source.outputAssetIds.includes(asset.id)))throw Error('所选生成图片已失效或不再是当前结果，请重新选择。');
  return asset;
}

export function anchorImageUses(node:StudioNode,manifest:string):ImageUse[]{
  const model=node.providerBinding?.modelId??'',adapter=shotVideoAdapter(manifest,model);
  if(!adapter||!acceptsShotFrame(adapter))return [];
  if(node.params.image_mode!=='reference_image')return ['first'];
  if(adapter==='seedance-video'||adapter==='kling-video'||adapter==='kling-flash'||adapter==='vidu-video'&&model!=='viduq3-pro'||adapter==='minimax-h3'&&!/h3-max/i.test(model))return ['character','reference'];
  return [];
}
function referenceLimit(node:StudioNode,manifest:string){
  const model=node.providerBinding?.modelId??'';
  if(manifest==='vidu')return model==='viduq4-preview'?15:7;
  if(manifest==='volcengine-seedance')return /seedance[-_.]?2[-_.]?5/i.test(model)?/flash/i.test(model)?10:30:9;
  // Conservative until the current route explicitly exposes a larger verified limit.
  return 1;
}
export function assertAnchorTarget(project:VideoProject,node:StudioNode){
  if(node.capabilityId!=='video.generate')throw Error('请选择已有的视频生成节点。');
  if(node.approval!=='required')throw Error('请先恢复为待审批草稿，再修改图片引用。');
  if(node.jobId||node.outputAssetIds.length||!['draft','blocked','stale'].includes(node.status))throw Error('该节点已运行或有结果，请新建视频草稿，避免更改已运行输入。');
  if(node.visualLocks?.length)throw Error('该节点有已锁定的视觉设定，请先在视觉库中解锁。');
  if(node.params.timedShot||node.params.storyboardInput||node.params.continuousBoardId||node.params.chainFromTail||node.params.tailFrameId||node.params.continuity||node.params.visualLock)throw Error('该视频由分镜、接续或视觉锁定管理，请在原输入流程中调整。');
}
export function imageAnchorOperations(project:VideoProject,nodeId:string,anchor:ImageAnchor,use:ImageUse,manifest:string,replace=false,confirmed?:{sourceVersion:string;checksum:string}):ProjectOperation[]{
  const asset=anchorAsset(project,anchor),node=project.graph.nodes.find(n=>n.id===nodeId);
  if(!node)throw Error('视频节点已不存在。');
  assertAnchorTarget(project,node);
  if(node.params.imageAnchorRecoveryRequired||unresolvedAnchorConflict(node,project))throw Error('图片输入存在歧义，请先逐项核对实际生效输入。');
  if(!anchorImageUses(node,manifest).includes(use))throw Error('当前模型或图片模式不支持此用途；请先明确选择支持的模式。');
  if(use==='character'&&!anchor.characterId)throw Error('角色参考需要明确的角色身份。');
  const sourceId=asset.provenance.nodeId;
  const implicit=[...shotDependencies(project.graph.nodes),...Object.values(project.assetIndex).flatMap(a=>a.provenance.source==='generated'&&a.provenance.nodeId?project.graph.nodes.flatMap(n=>Object.values(n.inputs).some(bs=>bs.some(b=>b.kind==='asset'&&b.assetId===a.id))?[{sourceNodeId:a.provenance.nodeId!,targetNodeId:n.id}]:[]):[])];
  if(sourceId&&(sourceId===node.id||findCanvasCycle({...project.graph,edges:[...project.graph.edges,{id:'anchor-check',sourceNodeId:sourceId,sourcePortId:'image',targetNodeId:node.id,targetPortId:'image'}]},implicit)))throw Error('此引用会形成循环依赖，未添加。');
  const params={...node.params};
  const old=(node.inputs.image??[]);
  const wired=project.graph.edges.some(e=>e.targetNodeId===node.id&&e.targetPortId==='image');
  if(use==='first'){
    const previous=params.firstFrameAssetId;
    if(previous===asset.id)throw Error('这张图片已经是当前首帧。');
    if((previous||params.first_frame_url||old.length||wired)&&!replace)throw Error('REPLACE_REQUIRED');
    if(replace&&(old.length||wired))throw Error('请先在输入面板明确移除原图片绑定或连线，再替换首帧；未覆盖任何输入。');
    params.firstFrameAssetId=asset.id;
    if(sourceId&&project.graph.nodes.some(n=>n.id===sourceId))params.firstFrameSourceNodeId=sourceId;else delete params.firstFrameSourceNodeId;
    delete params.first_frame_url;
  }else{
    if(params.firstFrameAssetId!==undefined||params.first_frame_url||params.last_frame_url||wired)throw Error('已有首帧、尾帧或上游连线，请先在输入面板明确移除；未覆盖任何输入。');
    if(old.some(b=>b.kind==='asset'&&b.assetId===asset.id))throw Error('这张图片已添加，请勿重复引用。');
    if(old.length>=referenceLimit(node,manifest))throw Error('已达到当前模型已核实的图片数量上限。');
  }
  const stored=Array.isArray(params.imageAnchors)?params.imageAnchors.filter(v=>v&&typeof v==='object'&&!Array.isArray(v)&&(use!=='first'||v.use!=='first')):[];
  if(confirmed&&(confirmed.sourceVersion!==imageSourceVersion(asset)||!/^[a-f0-9]{64}$/.test(confirmed.checksum)))throw Error('图片尚未通过宿主核对。');
  params.imageAnchors=[...stored,{assetId:asset.id,use,sourceVersion:imageSourceVersion(asset),...(confirmed?{verifiedChecksum:confirmed.checksum}:{}),...(anchor.characterId?{characterId:anchor.characterId}:{}),...(anchor.point?{point:anchor.point}:{})}];
  const operations:ProjectOperation[]=[{type:'setNodeParams',nodeId,params}];
  if(use!=='first')operations.unshift({type:'setNodeInput',nodeId,portId:'image',bindings:[...old,{kind:'asset',assetId:asset.id}]});
  // Validate with the same deterministic parser used to prepare actual submissions.
  const staged={...project,graph:{...project.graph,nodes:project.graph.nodes.map(n=>n.id!==nodeId?n:{...n,params,inputs:{...n.inputs,...(use!=='first'?{image:[...old,{kind:'asset' as const,assetId:asset.id}]}:{})}})}};
  const target=staged.graph.nodes.find(n=>n.id===nodeId)!;
  assertBoundInputsCurrent(staged,target,new Map(staged.graph.nodes.map(n=>[n.id,n])));
  const resolved=resolveCanvasAgentInputs(staged,nodeId);
  if(!resolved.image?.some(v=>v&&typeof v==='object'&&!Array.isArray(v)&&v.id===asset.id))throw Error('实际输入解析没有得到所选图片，未写入。');
  return operations;
}
export function removeImageAnchor(project:VideoProject,node:StudioNode,assetId:string):ProjectOperation[]{
  assertAnchorTarget(project,node);
  const params={...node.params};
  if(params.firstFrameAssetId===assetId){
    if((node.inputs.image??[]).length||project.graph.edges.some(e=>e.targetNodeId===node.id&&e.targetPortId==='image'))throw Error('请先在输入面板核对并移除原图片输入，避免取消首帧后重新启用隐藏的上游图片。');
    delete params.firstFrameAssetId;delete params.firstFrameSourceNodeId;
  }
  if(unresolvedAnchorConflict(node,project))params.imageAnchorRecoveryRequired=true;
  params.imageAnchors=Array.isArray(params.imageAnchors)?params.imageAnchors.filter(v=>!v||typeof v!=='object'||Array.isArray(v)||v.assetId!==assetId):[];
  return [{type:'setNodeInput',nodeId:node.id,portId:'image',bindings:(node.inputs.image??[]).filter(b=>b.kind!=='asset'||b.assetId!==assetId)},{type:'setNodeParams',nodeId:node.id,params}];
}
/** Map client coordinates into the actual contain-fit image, never its letterbox. */
export function imageAnchorPoint(rect:{left:number;top:number;width:number;height:number},natural:{width:number;height:number},x:number,y:number){
  if(!natural.width||!natural.height)return;
  const scale=Math.min(rect.width/natural.width,rect.height/natural.height),w=natural.width*scale,h=natural.height*scale;
  const px=(x-rect.left-(rect.width-w)/2)/w,py=(y-rect.top-(rect.height-h)/2)/h;
  return px>=0&&px<=1&&py>=0&&py<=1?{x:px,y:py}:undefined;
}
