import { randomUUID } from 'node:crypto';
import { applyProjectPatch, createVideoStudioCapabilityRegistry, sceneReviewContextKey, type StudioAsset, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { FullSceneJob, FullSceneMovieJob } from './fullSceneTypes';

const assetId = (run: FullSceneJob) => 'blender_' + run.id;
const movieUri = (run: FullSceneJob) => `/api/jarvis/studio-media/${run.projectId}/${run.id}/scene.mp4`;

/** Only a previously published movie may be read across the delivery revision.
 * Execution, repair, capture and export still require the original revision. */
export function publishedSceneMovie(project: VideoProject, run: FullSceneJob, movie: FullSceneMovieJob) {
  const asset = project.assetIndex[assetId(run)];
  const params = asset?.provenance.params;
  if (!movie.evidence || asset?.kind !== 'video' || asset.uri !== movieUri(run) ||
      asset.checksum !== movie.evidence.sha256 || params?.sourceRevision !== run.baseRevision ||
      params?.sourceNodeId !== run.nodeId || params?.planHash !== run.planHash || params?.runId !== run.id ||
      !project.graph.nodes.some(n => n.id === asset.provenance.nodeId && n.capabilityId === 'asset.import' && n.outputAssetIds.includes(asset.id))) return;
  if (sceneReviewContextKey({...project, headRevision:run.baseRevision}, run.nodeId) !== run.contextKey) return;
  return asset;
}

export function deliverSceneMovie(project: VideoProject, run: FullSceneJob, movie: FullSceneMovieJob, taskId: string) {
  const source = project.graph.nodes.find(n=>n.id===run.nodeId);
  const evidence = movie.evidence;
  if (!source || run.status !== 'succeeded' || run.projectId !== project.id || project.headRevision !== run.baseRevision ||
      run.contextKey !== sceneReviewContextKey(project, run.nodeId) ||
      movie.runId !== run.id || movie.projectId !== project.id || movie.nodeId !== run.nodeId ||
      movie.status !== 'succeeded' || movie.video !== movieUri(run) || !evidence ||
      !/^[a-f0-9]{64}$/.test(evidence.sha256) || !evidence.inputBlendHash || evidence.inputBlendHash !== run.renderSettings?.inputBlendHash)
    throw Error('FULL_SCENE_AUTOMATION_EVIDENCE_CHANGED');

  // Preserve existing links only for an unambiguous, untouched video placeholder.
  const scenes = project.graph.nodes.filter(n=>n.capabilityId==='model.generate' &&
    (n.params.modelingPlan===undefined || (typeof n.params.modelingPlan==='object' && n.params.modelingPlan &&
      !Array.isArray(n.params.modelingPlan) && n.params.modelingPlan.version===2)));
  const slots = project.graph.nodes.filter(n=>n.capabilityId==='asset.import' && n.status==='draft' && !n.jobId &&
    !n.providerBinding && !n.outputAssetIds.length && !Object.keys(n.params).length && !Object.keys(n.inputs).length &&
    /^待回填\s*[·：:]\s*Blender\s*(实渲视频|成片|MP4)$/i.test(n.title));
  const slot = scenes.length===1 && slots.length===1 ? slots[0] : undefined;
  const nodeId = slot?.id ?? assetId(run)+'_output';
  const id = assetId(run);
  if (project.assetIndex[id] || (!slot && project.graph.nodes.some(n=>n.id===nodeId))) throw Error('FULL_SCENE_AUTOMATION_STALE');
  const now = new Date().toISOString();
  const asset:StudioAsset = { id, name:(source.title.slice(0,160)+' · Blender MP4'), kind:'video', uri:movie.video, mimeType:'video/mp4',
    width:evidence.width, height:evidence.height, durationSeconds:evidence.durationSeconds, checksum:evidence.sha256, createdAt:now,
    provenance:{source:'generated',nodeId,parentAssetIds:[],params:{renderEngine:'blender',taskId,runId:run.id,sourceRevision:run.baseRevision,
      sourceNodeId:run.nodeId,planHash:run.planHash,frames:evidence.frames,fps:evidence.fps,inputBlendHash:evidence.inputBlendHash}} };
  const params={assetIds:[id]};
  const next=applyProjectPatch(project,{baseRevision:project.headRevision,summary:'Blender 成片回填画布',operations:[
    {type:'upsertAsset',asset},
    slot ? {type:'setNodeParams',nodeId,params} : {type:'addNode',node:{id:nodeId,title:asset.name,capabilityId:'asset.import',capabilityVersion:'1',
      position:{x:Math.max(0,...project.graph.nodes.map(n=>n.position.x))+420,y:source.position.y},
      inputs:{},params,status:'succeeded',approval:'approved',outputAssetIds:[id]}}
  ]},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:randomUUID(),now}).project;
  if(slot){
    const output=next.graph.nodes.find(n=>n.id===nodeId)!;
    output.title=asset.name;
    output.status='succeeded';
    output.outputAssetIds=[id];
  }
  return {project:next,outputAssetId:id,outputNodeId:nodeId};
}
