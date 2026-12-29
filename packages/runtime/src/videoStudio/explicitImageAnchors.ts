import {confirmedImageEdgeMatches,imageSourceVersion,projectImagePath,reviewedImageInputsConfirmed} from './imageReferenceSafety';
import type {JsonObject,StudioNode,VideoProject} from './model';

/** A project candidate selection is not consent to change an explicitly pinned image. */
export function explicitImageAnchorIds(node:StudioNode):ReadonlySet<string>{
  if(node.capabilityId!=='video.generate'||!Array.isArray(node.params.imageAnchors))return new Set();
  return new Set(node.params.imageAnchors.flatMap(value=>value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.assetId==='string'?[value.assetId]:[]));
}

/** Fail closed for persisted, out-of-sync snapshots instead of submitting a different picture. */
export function assertExplicitImageAnchors(project:VideoProject,node:StudioNode,nodes:ReadonlyMap<string,StudioNode>){
  if(node.capabilityId!=='video.generate')return;
  if(node.params.imageAnchorRecoveryRequired)throw Error('图片引用存在尚未确认的冲突：锚定图片与当前输入不一致或已失效，请逐项确认保留或移除实际生效输入，并重新选择图片。');
  if(node.params.imageInputsReviewed&&!reviewedImageInputsConfirmed(project,node))throw Error('逐项确认后的实际图片输入已变化，请重新逐项确认；未提交。');
  if(!Array.isArray(node.params.imageAnchors))return;
  const fail=()=>{throw Error('「'+node.title+'」锚定图片与当前输入不一致或已失效，请移除引用后重新选择图片。');};
  for(const value of node.params.imageAnchors){
    if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.assetId!=='string')fail();
    const anchor=value as JsonObject,id=String(anchor.assetId),asset=project.assetIndex[id];
    if(!asset||asset.kind!=='image'||anchor.sourceChanged)fail();
    if(asset.uri.startsWith('/api/jarvis/studio-image/')&&!projectImagePath(asset.uri,project.id))fail();
    if(typeof anchor.sourceVersion==='string'&&anchor.sourceVersion!==imageSourceVersion(asset))fail();
    if(typeof anchor.edgeId==='string'){
      if(!['reference','character'].includes(String(anchor.use))||!confirmedImageEdgeMatches(project,node,anchor))fail();
    }else if(anchor.use==='first'){
      if(node.params.image_mode==='reference_image'||node.params.firstFrameAssetId!==id)fail();
    }else if(anchor.use==='character'||anchor.use==='reference'){
      if(node.params.image_mode!=='reference_image'||!node.inputs.image?.some(b=>b.kind==='asset'&&b.assetId===id))fail();
    }else fail();
    // Exact anchors must remain current output members, not merely sibling results of one remote task.
    if(asset.provenance.source==='generated'){
      const source=asset.provenance.nodeId?nodes.get(asset.provenance.nodeId):undefined;
      if(!source||!['succeeded','cached'].includes(source.status)||!source.outputAssetIds.includes(id))fail();
    }
  }
}
