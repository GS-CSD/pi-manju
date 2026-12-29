import {expect,it} from 'vitest';
import {applyProjectPatch,buildViduRequest,createEmptyVideoProject,createVideoStudioCapabilityRegistry,formatShotTable,shotHierarchyOperations,shotBranches,type StudioNode,type VideoProject,type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {bindShotVisual} from '../videoStudio/canvas/ShotVisuals';
import {resolveCanvasAgentInputs,parseShotTable} from '@jarvis/runtime/videoStudio/browser';
import {shotVariants} from '../videoStudio/canvas/shotVariants';
import {framePair} from '../videoStudio/canvas/FramePairDialog';
const now='2026-01-01T00:00:00Z';
const capabilities=createVideoStudioCapabilityRegistry().asValidationMap();
function apply(p:VideoProject,operations:ProjectOperation[]){
  return applyProjectPatch(p,{baseRevision:p.headRevision,operations,summary:'test'},capabilities,{revisionId:p.headRevision+'n',now}).project;
}
function setup(){
  const p=createEmptyVideoProject({id:'p',title:'P',prompt:'P',initialRevisionId:'r',createdAt:now});
  const table={shared:'dawn',rows:['a','b','c'].map(description=>({duration:3,description,motion:'fixed',framing:'wide',source:''}))};
  const board:StudioNode={id:'board',capabilityId:'storyboard.plan',capabilityVersion:'1',title:'board',position:{x:0,y:0},inputs:{},
    params:{prompt:formatShotTable(table)},status:'draft',approval:'required',outputAssetIds:[]};
  p.graph.nodes.push(board);
  return apply(p,shotHierarchyOperations(p,board,table,prefix=>prefix+crypto.randomUUID()));
}
it('branches selected stills only and leaves the original outputs and hierarchy untouched',()=>{
  const p=setup(),board=p.graph.nodes[0];
  const first=shotBranches(p,board)!.get(1)!.image;
  first.status='succeeded';first.approval='approved';first.outputAssetIds=['old'];first.jobId='job';
  p.assetIndex.old={id:'old',kind:'image',uri:'blob:fixture',name:'old',createdAt:now,provenance:{source:'generated',nodeId:first.id,parentAssetIds:[]}};
  const next=apply(p,shotVariants(p,board,[0,2]));
  expect(next.graph.nodes.slice(0,p.graph.nodes.length)).toEqual(p.graph.nodes);
  expect(next.graph.edges).toEqual(p.graph.edges);
  expect(next.assetIndex).toEqual(p.assetIndex);
  expect(shotBranches(next,board)?.size).toBe(3);
  expect(next.graph.nodes.slice(-2).map(n=>n.params.prompt)).toEqual(['wide\na','wide\nc']);
  for(const n of next.graph.nodes.slice(-2)){
    expect(n).toMatchObject({approval:'required',status:'draft',outputAssetIds:[]});
    expect(n.params.timedShot).toBeUndefined();expect(n.jobId).toBeUndefined();
  }
  expect(()=>shotVariants(p,board,[8])).toThrow();
  p.graph.edges=[];expect(()=>shotVariants(p,board,[0])).toThrow();
});
it('pins the previous reviewed frame, shifts existing visual locks and rejects partial batches',()=>{
  const p=setup(),board=p.graph.nodes[0];
  const frames=shotBranches(p,board)!;
  const first=frames.get(1)!.image;
  first.status='succeeded';first.outputAssetIds=['prior'];first.approval='approved';first.jobId='job';
  p.assetIndex.prior={id:'prior',kind:'image',uri:'blob:prior',name:'prior',createdAt:now,provenance:{source:'generated',nodeId:first.id,parentAssetIds:[]}};
  p.assetIndex.hero={id:'hero',kind:'image',uri:'blob:hero',name:'hero',createdAt:now,provenance:{source:'upload',parentAssetIds:[]}};
  p.brief.characterCards=[{id:'card_a',label:'蓝衣',description:'蓝色外套',referenceAssetIds:['hero'],visualAnchors:[]}];
  const value=bindShotVisual(p,{board,selected:[1],cardId:'card_a',remove:false},capabilities,{revisionId:'bind',now});
  const before=structuredClone(value);
  expect(()=>shotVariants(value,value.graph.nodes[0],[1,2],true)).toThrow(/尚未就绪/);
  expect(value).toEqual(before);
  const next=apply(value,shotVariants(value,value.graph.nodes[0],[1],true));
  const draft=next.graph.nodes.at(-1)!;
  expect(draft.visualLocks?.[0].positions).toEqual([1]);
  expect(resolveCanvasAgentInputs(next,draft.id).reference).toMatchObject([{id:'prior'},{id:'hero'}]);
  expect(draft.jobId).toBeUndefined();
  expect(shotBranches(next,next.graph.nodes[0])?.get(1)?.image.jobId).toBe('job');
});
it('binds controlled frames, preserves the locks through sheet edits and resolves the real shot input',()=>{
  const p=setup();
  p.assetIndex.hero={id:'hero',kind:'image',uri:'blob:fixture',name:'hero',createdAt:now,provenance:{source:'upload',parentAssetIds:[]}};
  p.brief.characterCards=[{id:'card_a',label:'蓝衣',description:'蓝色外套',referenceAssetIds:['hero'],visualAnchors:['参考图 1 · 正面']}];
  p.brief.sceneCards=[{id:'card_s',label:'车站',description:'清晨',referenceAssetIds:[],visualAnchors:[]}];
  const change=(value:VideoProject,cardId:string,remove=false)=>bindShotVisual(value,
    {board:value.graph.nodes[0],selected:[0,2],cardId,remove},capabilities,{revisionId:value.headRevision+'x',now});
  const locked=change(change(p,'card_a'),'card_s');
  const board=locked.graph.nodes[0], table=parseShotTable(String(board.params.prompt))!;
  table.rows[0].description='new';
  const next=apply(locked,[{type:'setNodeParams',nodeId:board.id,params:{...board.params,prompt:formatShotTable(table)}}]);
  const frames=shotBranches(next,next.graph.nodes[0])!;
  const first=frames.get(1)!.image;
  expect(first.approval).toBe('required');
  expect(first.visualLocks).toHaveLength(2);
  expect(frames.get(2)!.image.visualLocks).toBeUndefined();
  const inputs=resolveCanvasAgentInputs(next,first.id);
  expect(inputs.reference?.[0]).toMatchObject({id:'hero'});
  expect(inputs.prompt?.[0]).toMatchObject({text:expect.stringMatching(/new[\s\S]+蓝色外套[\s\S]+清晨/)});
  const released=change(next,'card_a',true);
  const frame=shotBranches(released,released.graph.nodes[0])!.get(1)!.image;
  expect(frame.params.prompt).not.toContain('蓝色外套');
  expect(frame.params.prompt).toContain('清晨');
  expect(frame.inputs.reference).toEqual(first.inputs.reference);
  table.rows.reverse();
  expect(()=>apply(next,[{type:'setNodeParams',nodeId:board.id,params:{...board.params,prompt:formatShotTable(table)}}])).toThrow(/解锁/);
  frames.get(3)!.image.jobId='job';
  expect(()=>change(next,'card_s',true)).toThrow(/待审批/);
  expect(first.visualLocks).toHaveLength(2);
});
const a='https://cdn.example.com/a.png',b='https://cdn.example.com/b.png';
function video(){
  const p=setup(),node:StudioNode={...p.graph.nodes[0],id:'v',capabilityId:'video.generate',params:{prompt:'camera'},
    providerBinding:{connectionId:'sim',modelId:'viduq3-turbo',operationId:'video.generate'}};
  p.graph.nodes.push(node);return {p,node};
}
it('orders both frame URLs in a real offline adapter, including reverse and clear',()=>{
  const {p,node}=video();
  for(const [first,last] of [[a,b],[b,a],['','']]){
    const next=apply(p,[framePair(p,node,'vidu',first,last)]).graph.nodes.at(-1)!;
    const request=buildViduRequest('vidu-video',{modelId:'viduq3-turbo',prompt:'camera',params:next.params,inputs:{}});
    expect(request.body.images).toEqual(first?[first,last]:undefined);
    expect(next.approval).toBe('required');
  }
});
it('blocks credentials, incomplete pairs, incompatible routes and connected inputs',()=>{
  const {p,node}=video();
  for(const url of ['http://example.com','https://localhost/test','https://a:b@example.com','https://example.com/?key=secret',''])
    expect(()=>framePair(p,node,'vidu',a,url)).toThrow();
  expect(()=>framePair(p,node,'volcengine-jimeng',a,b)).toThrow();
  node.params.firstFrameAssetId='other';
  expect(()=>framePair(p,node,'vidu',a,b)).toThrow();
});
