import {it,expect} from 'vitest';
import {applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,formatShotTable,planCanvasWorkflow,readTimedShot,
  storyboardOperations,storyboardScenes,storyboardVideo,resolveCanvasAgentInputs,videoSubmissionDurations,directVideoShots,
  type VideoProject,type ProjectOperation} from '../videoStudio/browser';
const now='2026-12-14T00:00:00Z';
let serial=0;
const id=(prefix:string)=>prefix+'_'+ ++serial;
const route={binding:{connectionId:'c',modelId:'MiniMax-H3',operationId:'video.generate'},manifestId:'minimax-h3'};
const caps=createVideoStudioCapabilityRegistry().asValidationMap();
const apply=(p:VideoProject,operations:ProjectOperation[])=>applyProjectPatch(p,{baseRevision:p.headRevision,operations},caps,{revisionId:id('rev'),now}).project;
function base(){
 const p=createEmptyVideoProject({id:'project',title:'冰原',prompt:'原文',createdAt:now,initialRevisionId:'r1'});
 const prompt=formatShotTable({shared:'橙色雪地车',rows:[
   {duration:4,framing:'特写',motion:'跟移',description:'前轮破冰',analysis:'蓄势',source:''},
   {duration:8,framing:'远景',motion:'升空',description:'驶向雪山',analysis:'展开空间',source:''}]});
 p.graph.nodes.push({id:'board',capabilityId:'storyboard.plan',capabilityVersion:'1',title:'分镜',status:'draft',approval:'required',
    inputs:{},params:{prompt},position:{x:0,y:0},outputAssetIds:[]});
 return p;
}
function withStill(){
 const p=base();
 const next=apply(p,storyboardOperations(p,'board',{image:{connectionId:'i',modelId:'image',operationId:'image.generate'},imagesOnly:2},id).operations);
 const image=next.graph.nodes[1];image.status='succeeded';image.outputAssetIds=['still'];
 next.assetIndex.still={id:'still',name:'雪山',createdAt:now,kind:'image',uri:'https://example.invalid/snow.png',provenance:{source:'generated',nodeId:image.id,parentAssetIds:[]}};
 return next;
}
it.each(['blender','three'] as const)('builds scoped %s scenes without overwriting existing drafts',engine=>{
 const p=withStill(), result=storyboardScenes(p,'board','all',engine,id), next=apply(p,result.operations);
 const scenes=next.graph.nodes.filter(n=>n.capabilityId==='model.generate');
 expect(scenes.map(n=>n.id)).toEqual(result.nodeIds);
 expect(scenes.map(n=>n.params.durationSeconds)).toEqual([4,8]);
 expect(scenes.every(n=>!n.providerBinding&&n.status==='draft'&&n.approval==='required'&&!n.params.modelingPlan)).toBe(true);
 expect(scenes[0].params.sourceRequest).toContain('橙色雪地车');
 expect(scenes[0].params.sourceRequest).toContain('蓄势');
 expect(scenes[0].params.sourceRequest).not.toContain('驶向雪山');
 expect(scenes[1].params.sourceRequest).toContain('升空');
 expect(next.graph.edges.filter(e=>e.targetPortId==='image').map(e=>e.targetNodeId)).toEqual([scenes[1].id]);
 expect(storyboardScenes(next,'board',2,engine,id)).toEqual({operations:[],nodeIds:[scenes[1].id]});
 const board=next.graph.nodes[0];
 board.params.prompt=String(board.params.prompt).replace('升空','上摇');
 const revision=storyboardScenes(next,'board','all',engine,id);
 expect(revision.operations.filter(o=>o.type==='addNode')).toHaveLength(1);
 expect(revision.nodeIds[0]).toBe(scenes[0].id);
 expect(revision.nodeIds[1]).not.toBe(scenes[1].id);
});
it('plans text-only videos without requiring an image model and never sends a neighbouring shot',()=>{
 const p=base(), next=apply(p,storyboardVideo(p,'board',route,id).operations);
 const videos=next.graph.nodes.slice(1);
 expect(videos.map(n=>n.params.duration)).toEqual([4,4,4]);
 expect(videos.map(n=>readTimedShot(n)?.start)).toEqual([0,4,8]);
 expect(videos[0].params.prompt).toContain('跟移');
 expect(videos[0].params.prompt).not.toContain('雪山');
 expect(planCanvasWorkflow(next,'board')).toMatchObject({blockers:[],executeNodeIds:videos.map(n=>n.id)});
 expect(storyboardVideo(next,'board',route,id).operations).toEqual([]);
});
it('binds a matching existing image to both segments of only its row, including when the route is chosen later',()=>{
 const p=withStill();
 const pending=storyboardVideo(p,'board',undefined,id,false), next=apply(p,pending.operations);
 const first=next.graph.nodes.at(-1)!;
 expect(first.providerBinding).toBeUndefined();
 first.providerBinding=route.binding;
 const durations=videoSubmissionDurations(route.manifestId,route.binding.modelId,true);
 const result=apply(next,directVideoShots(next,first,durations,id)!.operations);
 const videos=result.graph.nodes.slice(2);
 expect(videos.map(n=>resolveCanvasAgentInputs(result,n.id).image?.[0])).toEqual([undefined,expect.objectContaining({id:'still'}),expect.objectContaining({id:'still'})]);
 expect(planCanvasWorkflow(result,'board')).toMatchObject({blockers:[],executeNodeIds:videos.map(n=>n.id)});
 expect(directVideoShots(result,videos[0],durations,id)?.operations).toEqual([]);
 result.graph.nodes[1].status='stale';
 expect(()=>resolveCanvasAgentInputs(result,videos[1].id)).toThrow();
});
it('rejects unsupported frame routes before any draft is attached',()=>{
 expect(()=>storyboardVideo(base(),'board',{...route,manifestId:'dashscope-wan27-i2v'},id)).toThrow(/缺少首帧/);
 expect(()=>storyboardVideo(withStill(),'board',{...route,manifestId:'dashscope-wan27-t2v'},id)).toThrow(/仅支持文生视频/);
});
it('keeps a pending unbound video and splits it in place when choosing the model from the board',()=>{
 const project=base(),pending=storyboardVideo(project,'board',undefined,id);
 const staged=apply(project,pending.operations);
 expect(()=>resolveCanvasAgentInputs(staged,pending.nodeId)).toThrow(/切分/);
 const split=storyboardVideo(staged,'board',route,id);
 const next=apply(staged,split.operations);
 expect(split.nodeId).toBe(pending.nodeId);
 expect(next.graph.nodes.filter(n=>n.capabilityId==='video.generate')).toHaveLength(3);
 expect(planCanvasWorkflow(next,'board').blockers).toEqual([]);
});
