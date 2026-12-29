import type {StudioNode,VideoProject} from './model';

export function incompatibleVideoFrames(node:StudioNode){
  const p=node.params;
  return Boolean(p.firstFrameAssetId!==undefined||p.first_frame_url||p.last_frame_url||p.continuity||
    p.frameGuidedContent||p.chainFromTail||p.tailFrameId||p.shotUploadId||p.storyboardInput||p.timedShot||p.continuousBoardId);
}

export function assertVisualLocks(project:VideoProject,node:StudioNode){
  if(!node.visualLocks?.length)return;
  const video=node.capabilityId==='video.generate';
  const bindings=video?node.inputs.image:node.inputs.reference;
  for(const lock of node.visualLocks??[]){
    const mismatch=lock.references.some((id,index)=>{
      if(project.assetIndex[id]?.kind!=='image')return true;
      const position=lock.positions?.[index];
      return !bindings?.some((b,i)=>b.kind==='asset'&&b.assetId===id&&(position===undefined||i===position));
    });
    if(typeof node.params.prompt!=='string'||!node.params.prompt.includes(lock.text)||mismatch||
      (lock.positions&&lock.positions.length!==lock.references.length)||
      (video&&lock.references.length&&(node.params.image_mode!=='reference_image'||incompatibleVideoFrames(node))))
      throw Error('「'+node.title+'」有已锁定的视觉设定，请先在视觉库中解锁。');
  }
}
