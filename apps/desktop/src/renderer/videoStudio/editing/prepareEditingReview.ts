import {applyProjectPatch,createVideoStudioCapabilityRegistry, type VideoProject, type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import type {EditingOrder} from '../../../canvas/editing/planEditing';
import {assertIdle} from '../../../canvas/editing/inputs';
import {appendEditingInputs,connectMediaToEditing} from './editingNode';
import {readTimelineMediaDuration} from './timelineInsert';
import {validateBrowserExport} from './exportTimelineMp4';

export async function prepareEditingReview(project:VideoProject, order:EditingOrder, signal:AbortSignal, readDuration=readTimelineMediaDuration){
  const {nodeId,assetIds,fps,exportMp4}=order;
  signal.throwIfAborted();
  assertIdle(project);
  if(project.id!==order.projectId || project.headRevision!==order.baseRevision)
    throw Error('剪辑请求已过期，未改动时间线。');
  const registry=createVideoStudioCapabilityRegistry().asValidationMap();
  const selected=new Set(project.graph.nodes.filter(n=>n.outputAssetIds.some(id=>assetIds.includes(id))).map(n=>n.id));
  const operations:ProjectOperation[]=connectMediaToEditing(project,nodeId,selected);
  for(const edit of order.cuts??[]){
    const c=project.timeline.clips.find(item=>item.id===edit.clipId);
    if(!c || project.timeline.tracks.find(t=>t.id===c.trackId)?.locked)throw Error('剪辑片段已变化或已锁定。');
    const {clipId,sourceInSeconds,sourceOutSeconds,startSeconds}=edit;
    if(c.sourceInSeconds!==sourceInSeconds||c.sourceOutSeconds!==sourceOutSeconds)
      operations.push({type:'trimClip',clipId,sourceInSeconds,sourceOutSeconds});
    if(c.startSeconds!==startSeconds)operations.push({type:'moveClip',clipId,trackId:c.trackId,startSeconds});
  }
  if(project.timeline.fps!==fps || project.renderSettings.fps!==fps)
    operations.push({type:'setRenderSettings',settings:{fps}});
  function preview(){
    return operations.length?applyProjectPatch(project,{baseRevision:project.headRevision,operations},registry,
      {revisionId:'editing_'+crypto.randomUUID(),now:project.updatedAt}).project:project;
  }
  if(assetIds.length){
    const added=await appendEditingInputs(preview(),nodeId,assetIds,signal,readDuration,order.explicitOrder);
    operations.push(...added);
  }
  signal.throwIfAborted();
  const next=preview();
  const clips=next.timeline.clips;
  const duration=exportMp4?validateBrowserExport(next):Math.max(0,...clips.map(c=>c.startSeconds+c.sourceOutSeconds-c.sourceInSeconds));
  if(!duration)throw Error('没有可用的时间线片段。');
  const summary=(order.cuts?'核对 '+order.cuts.length+' 个片段的新切点。':'')+'保留 '+project.timeline.clips.length+' 个原片段，新增 '+(clips.length-project.timeline.clips.length)+
    ' 个片段，共 '+duration.toFixed(2)+' 秒 · '+fps+' fps。'+(exportMp4?'确认后由本机 FFmpeg 离线合成并回填 MP4，请勿关闭页面。':'确认后打开剪辑预览。');
  return {editing:{nodeId,exportMp4},proposal:{baseRevision:project.headRevision,summary,operations,affectedNodeIds:[nodeId],missingInputs:[]}};
}
