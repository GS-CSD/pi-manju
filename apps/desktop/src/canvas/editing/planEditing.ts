import {z} from 'zod';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {PiToolValidationError} from '../../agent/tools/errors';
import {connectMediaToEditing,editingInputs,pendingEditingAssets,previewShot,isEditingOutput} from './inputs';

const time=z.number().finite().min(0).max(86400);
const cutList=z.array(z.object({clipId:z.string().min(1).max(200),startSeconds:time,sourceInSeconds:time,sourceOutSeconds:time}).strict()).min(1).max(100);
export type EditingOrder = {
  cuts?:z.infer<typeof cutList>;
  projectId:string; baseRevision:string; nodeId:string; fps:number;
  assetIds:string[]; explicitOrder:boolean; exportMp4:boolean;
};

function invalid(message:string):never{
  throw new PiToolValidationError([{path:'nodeIdsJson',code:'editing_inputs',message}],'tool_input_invalid');
}

// Only compile a request here. The renderer owns browser media and the user's review.
export function planEditing(project:VideoProject,input:Record<string,string>,exportMp4:boolean){
  const editors=project.graph.nodes.filter(n=>n.capabilityId==='timeline.compose');
  const editor=input.nodeId?editors.find(n=>n.id===input.nodeId):editors.at(-1);
  if(!editor)invalid('请检查最终剪辑节点 ID。');
  const next=structuredClone(project);
  let ids:string[]|undefined;
  if(input.nodeIdsJson!==undefined){
    try{ids=z.array(z.string().min(1).max(200)).min(1).max(100).parse(JSON.parse(input.nodeIdsJson));}
    catch{invalid('请提供按顺序排列的媒体节点 ID 数组。');}
    if(new Set(ids).size!==ids.length)invalid('媒体节点列表包含重复项。');
  }
  let cuts:EditingOrder['cuts'];
  if(input.cutsJson){
    try{cuts=cutList.parse(JSON.parse(input.cutsJson));}catch{invalid('切点数据无效。');}
    if(ids || new Set(cuts.map(c=>c.clipId)).size!==cuts.length)invalid('调整剪辑时请提供不重复的当前片段，不同时追加节点。');
    for(const edit of cuts){
      const clip=project.timeline.clips.find(c=>c.id===edit.clipId);
      if(!clip||project.assetIndex[clip.assetId]?.kind!=='video'||edit.sourceOutSeconds<=edit.sourceInSeconds||
         project.timeline.tracks.find(t=>t.id===clip.trackId)?.locked)invalid('请核对当前片段、锁定状态与入出点。');
    }
  }
  const currentOnly=(exportMp4||!!cuts) && !ids && project.timeline.clips.length>0;
  const ready=new Map(next.graph.nodes.filter(n=>['succeeded','cached'].includes(n.status) &&
    !['timeline.compose','preview.local','render.remote'].includes(n.capabilityId) && previewShot(n)?.role!=='image' &&
    n.outputAssetIds.some(id=>{
      const a=next.assetIndex[id];
      return a?.uri && ['video','audio','image'].includes(a.kind) && !isEditingOutput(next,a);
    })).map(n=>[n.id,n]));
  const selected=new Set(currentOnly?[]:ids??ready.keys());
  for(const id of selected)if(!ready.has(id)) invalid('指定节点不存在、不是可用媒体或尚未完成。');
  const operations=connectMediaToEditing(next,editor.id,selected);
  for(const op of operations)if(op.type==='connectPorts')next.graph.edges.push(op.edge);
  const inputs=editingInputs(next,editor.id);
  const used=new Set(project.timeline.clips.map(c=>c.assetId));
  const assetIds=ids?ids.flatMap(id=>{
    const matches=inputs.filter(i=>i.node.id===id).flatMap(i=>i.assets);
    if(matches.length!==1)invalid('每个指定节点应有一个可用媒体输出。');
    return used.has(matches[0].id)?[]:[matches[0].id];
  }):currentOnly?[]:pendingEditingAssets(next,editor.id).map(a=>a.id);
  if(new Set(assetIds).size!==assetIds.length)invalid('多个节点引用同一素材，请检查选择范围。');
  if(!assetIds.length && !project.timeline.clips.length)invalid('没有可编排的已完成媒体。');
  const editing:EditingOrder={...(cuts&&{cuts}),projectId:project.id,baseRevision:project.headRevision,nodeId:editor.id,
    fps:input.fps?Number(input.fps):project.renderSettings.fps,assetIds,explicitOrder:!!ids,exportMp4};
  return {editing,operations,connectedCount:operations.length,existingClips:project.timeline.clips.length,
    reviewOnly:true,executed:false,nextStep:'等待页面核对素材和用户审阅。尚未导出，无需重复提交。'};
}
