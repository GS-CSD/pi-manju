import type {JsonObject,JsonValue,StudioAsset,StudioEdge,StudioNode,VideoProject} from './model';
import {outputsFor} from './nodeOutputs';
import {hasExplicitFirstFrame} from './frameLinks';

export function imageSourceVersion(asset:StudioAsset){
  const p=asset.provenance;
  return JSON.stringify([asset.uri,asset.checksum??'',p.source,p.nodeId??'',p.revisionId??'',p.providerTaskId??'',p.providerConnectionId??'']);
}
export function projectImagePath(uri:string,projectId:string){
  const match=/^\/api\/jarvis\/studio-image\/([\w-]+)\/([\w-]+)\/([\w-]+\.(?:png|jpe?g|webp))$/i.exec(uri);
  return match&&match[1]===projectId?{projectId:match[1],folder:match[2],file:match[3]}:undefined;
}
export function videoReferenceLimit(modelId:string,adapter?:string){
  if(adapter==='vidu-video'||/^viduq/.test(modelId))return modelId==='viduq4-preview'?15:7;
  if(adapter==='seedance-video'||/seedance/i.test(modelId))return /seedance[-_.]?2[-_.]?5/i.test(modelId)?/flash/i.test(modelId)?10:30:9;
  // Preserve existing non-anchored routes. Their provider builder owns model-specific limits.
  return undefined;
}
export function assertResolvedVideoImages(node:StudioNode,inputs:Record<string,JsonValue[]>,adapter?:string){
  if(node.capabilityId!=='video.generate'||node.params.image_mode!=='reference_image')return;
  const images=Object.entries(inputs).filter(([port])=>port!=='connectedImages').flatMap(([,values])=>values).filter((v):v is JsonObject=>!!v&&typeof v==='object'&&!Array.isArray(v)&&v.kind==='image');
  const keys=images.map(v=>typeof v.id==='string'?v.id:typeof v.uri==='string'?v.uri:JSON.stringify(v));
  const uris=images.map(v=>v.uri).filter(v=>typeof v==='string');
  if(new Set(keys).size!==keys.length||new Set(uris).size!==uris.length)throw Error('实际视频输入存在重复图片，请逐项核对直接绑定与上游连线。');
  const max=videoReferenceLimit(node.providerBinding?.modelId??'',adapter);
  if(max!==undefined&&images.length>max)throw Error('实际视频输入超过当前模型 '+max+' 张图片上限，请核对直接绑定与上游连线。');
}
export function assertGraphVideoImages(project:VideoProject,node:StudioNode){
  if(node.capabilityId!=='video.generate'||node.params.image_mode!=='reference_image')return;
  const ids=(node.inputs.image??[]).flatMap(b=>b.kind==='asset'?[b.assetId]:[]);
  for(const edge of project.graph.edges.filter(e=>e.targetNodeId===node.id&&e.targetPortId==='image'))ids.push(...(project.graph.nodes.find(n=>n.id===edge.sourceNodeId)?.outputAssetIds??[]));
  const images=ids.flatMap(id=>project.assetIndex[id]?.kind==='image'?[{id,kind:'image',uri:project.assetIndex[id].uri}]:[]);
  assertResolvedVideoImages(node,{image:images});
}
export function anchoredSourceChanged(node:StudioNode,assetId:string){
  if(node.capabilityId!=='video.generate'||!Array.isArray(node.params.imageAnchors))return;
  node.params.imageAnchors=node.params.imageAnchors.map(v=>v&&typeof v==='object'&&!Array.isArray(v)&&v.assetId===assetId?{...v,sourceChanged:true}:v);
}
export function imageAnchorRecords(node:StudioNode):JsonObject[]{
  return Array.isArray(node.params.imageAnchors)?node.params.imageAnchors.filter((v):v is JsonObject=>!!v&&typeof v==='object'&&!Array.isArray(v)&&typeof v.assetId==='string'):[];
}
export function edgeImageIds(project:VideoProject,edge:StudioEdge):string[]{
 const source=project.graph.nodes.find(n=>n.id===edge.sourceNodeId);
 return source?(outputsFor(project,source)[edge.sourcePortId]??[]).flatMap(v=>v&&typeof v==='object'&&!Array.isArray(v)&&v.kind==='image'&&typeof v.id==='string'?[v.id]:[]):[];
}
export function confirmedImageEdgeMatches(project:VideoProject,node:StudioNode,record:JsonObject){
 const edge=project.graph.edges.find(e=>e.id===record.edgeId&&e.targetNodeId===node.id&&e.targetPortId==='image');
 if(!edge||edge.sourceNodeId!==record.sourceNodeId||edge.sourcePortId!==record.sourcePortId||node.params.image_mode!=='reference_image')return false;
 const ids=edgeImageIds(project,edge);
 return ids.length>0&&ids.includes(String(record.assetId))&&JSON.stringify(ids)===JSON.stringify(record.edgeOutputAssetIds);
}
export function reviewedImageInputsConfirmed(project:VideoProject,node:StudioNode){
 const records=imageAnchorRecords(node),valid=(id:string,edgeId?:string,use?:string)=>records.some(r=>r.assetId===id&&(edgeId?r.edgeId===edgeId:r.edgeId===undefined)&&(!use||r.use===use)&&typeof r.verifiedChecksum==='string'&&/^[a-f0-9]{64}$/.test(r.verifiedChecksum)&&!!project.assetIndex[id]&&r.sourceVersion===imageSourceVersion(project.assetIndex[id])&&!r.sourceChanged);
 if(hasExplicitFirstFrame(node))return !node.params.firstFrameAssetId||valid(String(node.params.firstFrameAssetId),undefined,'first');
 if((node.inputs.image??[]).some(b=>b.kind!=='asset'||!valid(b.assetId)))return false;
 return project.graph.edges.filter(e=>e.targetNodeId===node.id&&e.targetPortId==='image').every(e=>{const ids=edgeImageIds(project,e);return ids.length>0&&ids.every(id=>valid(id,e.id));});
}
export function assertReviewedResolvedImages(node:StudioNode,inputs:Record<string,JsonValue[]>){
 if(!node.params.imageInputsReviewed)return;
 const records=imageAnchorRecords(node),images=(inputs.image??[]).filter((v):v is JsonObject=>!!v&&typeof v==='object'&&!Array.isArray(v)&&v.kind==='image');
 if(JSON.stringify(images.map(v=>v.id))!==JSON.stringify(records.map(r=>r.assetId)))throw Error('实际解析图片与逐项确认的输出或顺序不一致，请重新逐项确认。');
 for(const image of images){const pin=records.find(r=>r.assetId===image.id);if(typeof pin?.edgeId==='string'&&typeof pin.verifiedChecksum==='string')image.verifiedSourceChecksum=pin.verifiedChecksum;}
}
export function unresolvedAnchorConflict(node:StudioNode,project?:VideoProject){
  return imageAnchorRecords(node).some(v=>typeof v.edgeId==='string'?(!project||!confirmedImageEdgeMatches(project,node,v)):v.use==='first'?node.params.firstFrameAssetId!==v.assetId:!node.inputs.image?.some(b=>b.kind==='asset'&&b.assetId===v.assetId));
}
