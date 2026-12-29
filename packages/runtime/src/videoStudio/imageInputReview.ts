import type {JsonObject,StudioNode,VideoProject} from './model';
import {edgeImageIds,imageAnchorRecords,imageSourceVersion,reviewedImageInputsConfirmed,unresolvedAnchorConflict} from './imageReferenceSafety';

export type ImageInputRow={key:string;assetId:string;kind:'direct'|'edge'|'first'|'orphan';index?:number;edgeId?:string};
export type ImageInputConfirmation={assetId:string;sourceVersion:string;checksum:string};
export type ImageInputReview={decisions:{key:string;action:'keep'|'remove'}[];confirmations:ImageInputConfirmation[]};
export function imageInputRows(p:VideoProject,n:StudioNode):ImageInputRow[]{
 const rows:ImageInputRow[]=[];
 if(n.params.image_mode!=='reference_image'&&typeof n.params.firstFrameAssetId==='string'&&n.params.firstFrameAssetId)rows.push({key:'first',assetId:n.params.firstFrameAssetId,kind:'first'});
 else{
  (n.inputs.image??[]).forEach((b,index)=>{if(b.kind==='asset')rows.push({key:'direct-'+index,assetId:b.assetId,kind:'direct',index});});
  for(const e of p.graph.edges.filter(e=>e.targetNodeId===n.id&&e.targetPortId==='image'))for(const id of edgeImageIds(p,e))rows.push({key:'edge-'+e.id+'-'+id,assetId:id,kind:'edge',edgeId:e.id});
 }
 for(const r of imageAnchorRecords(n))if(!rows.some(v=>v.assetId===r.assetId))rows.push({key:'orphan-'+r.assetId,assetId:String(r.assetId),kind:'orphan'});
 return rows;
}
/** An atomic, explicit decision about every effective input. Generic params cannot grant this consent. */
export function applyImageInputReview(p:VideoProject,n:StudioNode,review:ImageInputReview){
 if(n.capabilityId!=='video.generate'||n.approval!=='required'||n.jobId||n.outputAssetIds.length||!['draft','blocked','stale'].includes(n.status)||n.visualLocks?.length)throw Error('请先恢复为未运行、未锁定的待审批视频草稿。');
 if(n.params.timedShot||n.params.storyboardInput||n.params.continuousBoardId||n.params.chainFromTail||n.params.tailFrameId||n.params.continuity||n.params.visualLock)throw Error('该视频由分镜、接续或视觉锁定管理，请在原输入流程调整。');
 const rows=imageInputRows(p,n),choices=new Map(review.decisions.map(d=>[d.key,d.action]));
 if(choices.size!==review.decisions.length||choices.size!==rows.length||rows.some(r=>!['keep','remove'].includes(choices.get(r.key)??'')))throw Error('请逐项确认每张实际输入和失效记录。');
 const kept=rows.filter(r=>choices.get(r.key)==='keep');
 if(kept.some(r=>r.kind==='orphan'))throw Error('失配锚定不是实际输入，请移除记录后重新选择。');
 if(rows.some(r=>r.kind==='first'&&choices.get(r.key)==='remove')&&((n.inputs.image??[]).length||p.graph.edges.some(e=>e.targetNodeId===n.id&&e.targetPortId==='image')))throw Error('移除首帧会启用原图片输入，请先在输入面板逐项确认并移除被遮蔽的绑定或连线。');
 const removedEdges=new Set(rows.filter(r=>r.kind==='edge'&&choices.get(r.key)==='remove').map(r=>r.edgeId!));
 if(kept.some(r=>r.edgeId&&removedEdges.has(r.edgeId)))throw Error('同一上游连线的多图需一起保留或一起移除。');
 for(const r of kept){const a=p.assetIndex[r.assetId],f=review.confirmations.find(f=>f.assetId===r.assetId);if(a?.kind!=='image'||!f||f.sourceVersion!==imageSourceVersion(a)||!/^[a-f0-9]{64}$/.test(f.checksum))throw Error('图片未通过宿主来源核对。');}
 const params={...n.params},old=imageAnchorRecords(n);
 if(rows.some(r=>r.kind==='first'&&choices.get(r.key)==='remove')){delete params.firstFrameAssetId;delete params.firstFrameSourceNodeId;}
 params.imageAnchors=kept.map(r=>{
  const f=review.confirmations.find(f=>f.assetId===r.assetId)!,prior=old.find(a=>a.assetId===r.assetId),{edgeId:_edge,sourceNodeId:_node,sourcePortId:_port,edgeOutputAssetIds:_outputs,...local}=prior??{};
  const edge=r.edgeId?p.graph.edges.find(e=>e.id===r.edgeId):undefined;
  return {...local,assetId:r.assetId,use:r.kind==='first'?'first':prior?.use==='character'?'character':'reference',sourceVersion:f.sourceVersion,verifiedChecksum:f.checksum,sourceChanged:false,...(edge?{edgeId:edge.id,sourceNodeId:edge.sourceNodeId,sourcePortId:edge.sourcePortId,edgeOutputAssetIds:edgeImageIds(p,edge)}:{})};
 });
 params.imageAnchorRecoveryRequired=false;
 params.imageInputsReviewed=true;
 n.inputs.image=(n.inputs.image??[]).filter((_,i)=>!rows.some(r=>r.kind==='direct'&&r.index===i&&choices.get(r.key)==='remove'));
 p.graph.edges=p.graph.edges.filter(e=>!removedEdges.has(e.id));n.params=params;
}
function hasImageInput(p:VideoProject,n:StudioNode){return !!(n.params.firstFrameAssetId||n.params.first_frame_url||(n.inputs.image??[]).length||p.graph.edges.some(e=>e.targetNodeId===n.id&&e.targetPortId==='image'));}
function identity(r:JsonObject){return JSON.stringify([r.assetId,r.use,r.characterId,r.sourceVersion,r.verifiedChecksum,r.sourceChanged,r.edgeId,r.sourceNodeId,r.sourcePortId,r.edgeOutputAssetIds]);}
/** Preserve recovery and confirmed identities across a whole segment of ordinary project operations. */
export function preserveImageAnchorGuards(before:VideoProject,after:VideoProject){
 for(const old of before.graph.nodes){
  if(old.capabilityId!=='video.generate')continue;
  const next=after.graph.nodes.find(n=>n.id===old.id);if(!next)continue;
  if(old.params.imageInputsReviewed)next.params.imageInputsReviewed=true;
  const actual=imageInputRows(after,next).filter(r=>r.kind!=='orphan'),records=imageAnchorRecords(next);
  const lostIdentity=imageAnchorRecords(old).some(r=>actual.some(a=>a.assetId===r.assetId)&&identity(r)!==identity(records.find(v=>v.assetId===r.assetId)??{}));
  if(hasImageInput(after,next)&&(old.params.imageAnchorRecoveryRequired||unresolvedAnchorConflict(old,before)||lostIdentity||next.params.imageInputsReviewed&&!reviewedImageInputsConfirmed(after,next)))next.params.imageAnchorRecoveryRequired=true;
  else if(!hasImageInput(after,next)&&!imageAnchorRecords(next).length)delete next.params.imageAnchorRecoveryRequired;
 }
}
