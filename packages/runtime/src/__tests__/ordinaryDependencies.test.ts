import {expect,it} from 'vitest';
import {applyCanvasJobResult,applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,
  resolveCanvasAgentInputs,type ProjectOperation,type StudioNode,type VideoProject} from '../videoStudio/browser';
import type {VideoStudioJob} from '../videoStudio/jobs';

const now='2026-07-10T00:00:00.000Z';
const capabilities=createVideoStudioCapabilityRegistry().asValidationMap();
function fixture(){
  const p=createEmptyVideoProject({id:'p',title:'dependency',prompt:'test',createdAt:now,initialRevisionId:'r1'});
  for(const [id,kind] of [['photo','asset.import'],['still','image.generate'],['clip','video.generate'],
    ['copy','video.generate'],['other','video.generate']] as const){
    const node:StudioNode={id,title:id,capabilityId:kind,capabilityVersion:'1',approval:'approved',status:'succeeded',
      params:id==='photo'?{assetIds:['photo']}:{prompt:'test'},inputs:{},position:{x:0,y:0},outputAssetIds:[id]};
    if(id==='still')node.jobId='original';
    if(id==='copy')node.inputs.image=[{kind:'asset',assetId:'still'}];
    p.graph.nodes.push(node);
    p.assetIndex[id]={id,name:id,kind:kind==='video.generate'?'video':'image',uri:'local/'+id,createdAt:now,
      provenance:{source:id==='photo'?'upload':'generated',nodeId:id,parentAssetIds:[]}};
  }
  p.assetIndex.newphoto={...p.assetIndex.photo,id:'newphoto',uri:'local/new'};
  p.graph.edges=[
    {id:'ref',sourceNodeId:'photo',sourcePortId:'asset',targetNodeId:'still',targetPortId:'reference'},
    {id:'frame',sourceNodeId:'still',sourcePortId:'image',targetNodeId:'clip',targetPortId:'image'}
  ];
  return p;
}
function edit(p:VideoProject,operation:ProjectOperation){
  return applyProjectPatch(p,{baseRevision:p.headRevision,operations:[operation]},capabilities,{revisionId:'r2',now}).project;
}
function receipt(id:string){
  return {projectId:'p',revisionId:'r1',nodeId:'still',status:'succeeded',id,outputs:[{uri:'local/result'}],updatedAt:now} as VideoStudioJob;
}
function expectBranch(p:VideoProject){
  expect(p.graph.nodes.map(n=>n.status)).toEqual(['succeeded','stale','stale','stale','succeeded']);
  expect(p.assetIndex.still.uri).toBe('local/still');
  expect(p.graph.nodes[1].outputAssetIds).toEqual(['still']);
  expect(()=>resolveCanvasAgentInputs(p,'clip')).toThrow();
  expect(()=>resolveCanvasAgentInputs(p,'copy')).toThrow();
}
it('replaces the imported asset, retains history and invalidates both kinds of consumer',()=>{
  const p=edit(fixture(),{type:'setNodeParams',nodeId:'photo',params:{assetIds:['newphoto']}});
  expectBranch(p);
  expect(resolveCanvasAgentInputs(p,'still').reference[0]).toMatchObject({id:'newphoto'});
  expect(p.assetIndex.photo.uri).toBe('local/photo');
});
it('propagates a replaced asset payload even when the edge source ID stays unchanged',()=>{
  const p=fixture();
  expectBranch(edit(p,{type:'upsertAsset',asset:{...p.assetIndex.photo,uri:'local/changed'}}));
});
it('propagates params and ignores old receipts for the invalidated node',()=>{
  const p=edit(fixture(),{type:'setNodeParams',nodeId:'still',params:{prompt:'new'}});
  expectBranch(p);
  expectBranch(applyCanvasJobResult(p,'still',receipt('original')));
});
it('disconnecting an input removes the payload while retaining downstream history',()=>{
  const p=edit(fixture(),{type:'disconnectPorts',edgeId:'ref'});
  expectBranch(p);
  expect(resolveCanvasAgentInputs(p,'still').reference).toBeUndefined();
});
it('does not invalidate unrelated consumers or another explicitly chosen upload',()=>{
  const p=fixture();
  p.graph.nodes[2].params.firstFrameAssetId='newphoto';
  const next=edit(p,{type:'setNodeParams',nodeId:'still',params:{prompt:'changed'}});
  expect(next.graph.nodes[2].status).toBe('succeeded');
  expect(resolveCanvasAgentInputs(next,'clip').image[0]).toMatchObject({id:'newphoto'});
});
it('new output invalidates consumers but an unchanged receipt does not',()=>{
  const p=applyCanvasJobResult(fixture(),'still',receipt('new'));
  expect(p.graph.nodes.map(n=>n.status)).toEqual(['succeeded','succeeded','stale','stale','succeeded']);
  expect(()=>resolveCanvasAgentInputs(p,'copy')).toThrow();
  expect(resolveCanvasAgentInputs(p,'clip').image[0]).toMatchObject({id:'new_output_1'});
  p.graph.nodes[2].status='succeeded';
  expect(applyCanvasJobResult(p,'still',receipt('new')).graph.nodes[2].status).toBe('succeeded');
});
it('does not invalidate identical parameters or metadata-only asset edits',()=>{
  const p=fixture();
  expect(edit(p,{type:'setNodeParams',nodeId:'still',params:{prompt:'test'}}).graph).toEqual(p.graph);
  expect(edit(p,{type:'upsertAsset',asset:{...p.assetIndex.photo,name:'renamed'}}).graph).toEqual(p.graph);
});

it('allows a required wire to be removed but blocks execution until it is replaced',()=>{
  const p=fixture();
  p.graph.nodes[2].capabilityId='code.video';
  const next=edit(p,{type:'disconnectPorts',edgeId:'frame'});
  expect(next.graph.nodes[2].status).toBe('blocked');
  expect(next.graph.nodes[2].outputAssetIds).toEqual(['clip']);
  expect(()=>resolveCanvasAgentInputs(next,'clip')).toThrow('image');
  expect(next.graph.nodes[3].status).toBe('succeeded');
});
it('detaches a selected wired frame on disconnect without discarding the result',()=>{
  const p=fixture();
  Object.assign(p.graph.nodes[2].params,{firstFrameSourceNodeId:'still',firstFrameAssetId:'still'});
  const next=edit(p,{type:'disconnectPorts',edgeId:'frame'});
  expect(next.graph.nodes[2].status).toBe('stale');
  expect(resolveCanvasAgentInputs(next,'clip').image).toBeUndefined();
  expect(next.assetIndex.still).toBeDefined();
});
it('editing an already bound asset invalidates its branch, not the producer',()=>{
  const p=fixture();
  const next=edit(p,{type:'setNodeInput',nodeId:'copy',portId:'image',bindings:[{kind:'asset',assetId:'newphoto'}]});
  expect(next.graph.nodes.map(n=>n.status)).toEqual(['succeeded','succeeded','succeeded','stale','succeeded']);
  expect(resolveCanvasAgentInputs(next,'copy').image[0]).toMatchObject({id:'newphoto'});
});

it('allows prepared references from one result but rejects different revisions and tasks',()=>{
  const p=fixture(),source=p.assetIndex.still;
  Object.assign(source.provenance,{revisionId:'r1',providerTaskId:'remote',providerConnectionId:'one'});
  const variant=p.assetIndex.variant={...source,id:'variant',provenance:{...source.provenance}};
  p.graph.nodes[3].inputs.image=[{kind:'asset',assetId:'variant'}];
  expect(resolveCanvasAgentInputs(p,'copy').image[0]).toMatchObject({id:'variant'});
  for(const field of ['revisionId','providerTaskId','providerConnectionId'] as const){
    variant.provenance={...source.provenance,[field]:'different'};
    expect(()=>resolveCanvasAgentInputs(p,'copy')).toThrow('上游结果');
  }
});
