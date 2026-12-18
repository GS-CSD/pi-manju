import { workflowBranch, missingFrameChain, storyboardSource, storyboardTable, selectedImageRows, uploadedModelFrame, readTimedShot, type StoryboardImages, applyProjectPatch, createVideoStudioCapabilityRegistry, directVideoShots, shotVideoAdapter, storyboardOperations, videoSubmissionDurations,
  type ProjectOperation, type StoryboardSubmissionRoutes, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { ProviderConnectionSummary } from '../../../videoStudioService';

export type ShotSubmission = {boardId:string;routes:StoryboardSubmissionRoutes} | {videoId:string} | {targetNodeId:string};
const capabilities = createVideoStudioCapabilityRegistry().asValidationMap();

/** Staging only: the caller must still validate, show actual charges, and obtain approval before publishing. */
export function prepareShotSubmission(project:VideoProject, providers:ProviderConnectionSummary[], id:(prefix:string)=>string, target?:ShotSubmission) {
  let staged = project, storyboardId: string | undefined, storyboardImages: StoryboardImages | undefined;
  const apply = (operations:ProjectOperation[]) => {
    if (!operations.length) return;
    staged = applyProjectPatch(staged,{baseRevision:staged.headRevision,summary:'提交前自动切分小镜头',operations},capabilities,
      {revisionId:id('revision'),now:new Date().toISOString()}).project;
  };
  const targetNodeId=target && 'targetNodeId' in target ? target.targetNodeId : undefined;
  if (target && 'boardId' in target) {
    storyboardId = target.boardId;
    let routes=target.routes;
    if('imagesOnly' in routes){
      const board=project.graph.nodes.find(n=>n.id===target.boardId);
      if(!board)throw Error('分镜表不存在。');
      const source=storyboardSource(project,board),table=storyboardTable(source.text,source.generated);
      const selected=selectedImageRows(table,routes.imagesOnly);
      const targets=selected.map(row=>row.sequence);
      const needed=missingFrameChain(project,board.id,targets);
      // Explicitly changing a single still's model may regenerate that still.
      // A batch or automatic modeling pass never replaces usable images.
      if(typeof routes.imagesOnly==='number'&&!needed.length){
        const row=selected[0],seq=row.sequence;
        const binding=project.graph.nodes.find(n=>{
          const tag=readTimedShot(n);
          return tag?.role==='image'&&tag.boardId===board.id&&tag.sequence===seq;
        })?.providerBinding;
        if(!uploadedModelFrame(board,row,seq,table.shared,project) &&
          (binding?.connectionId!==routes.image.connectionId||binding?.modelId!==routes.image.modelId||binding?.operationId!==routes.image.operationId))
          needed.push(...(seq>1?missingFrameChain(project,board.id,[seq-1]):[]),seq);
      }
      if(!needed.length)throw Error('所选首帧已就绪，无需重复生成。');
      storyboardImages=needed;
      routes={...routes,imagesOnly:needed};
    }
    apply(storyboardOperations(project,target.boardId,routes,id).operations);
  } else {
    const branch=targetNodeId===undefined?undefined:workflowBranch(project,targetNodeId);
    const videos = project.graph.nodes.filter(n => n.capabilityId === 'video.generate' &&
      (!target || ('videoId' in target ? n.id===target.videoId : branch?.has(n.id) && !n.params.timedShot)));
    for (const node of videos) {
      if ((!target || branch) && ['succeeded','cached'].includes(node.status) && node.outputAssetIds.length && !node.params.timedShot) continue;
      const binding = node.providerBinding, provider = providers.find(p => p.id === binding?.connectionId);
      if (!binding?.modelId || !provider) continue;
      const allowed = videoSubmissionDurations(provider.manifestId,binding.modelId,true);
      const chain=!!shotVideoAdapter(provider.manifestId,binding.modelId) &&
        (node.params.chainFromTail===true || (!node.params.timedShot && node.params.chainFromTail!==false));
      const split = directVideoShots(staged,node,allowed,id,chain);
      if (!split) continue;
      if (branch) throw Error('「'+node.title+'」需要先切分视频。请在分镜表核对分段，再选择要运行到的片段。');
      if (target) storyboardId = split.boardId;
      apply(split.operations);
    }
  }
  return {staged,storyboardId,storyboardImages,targetNodeId};
}
