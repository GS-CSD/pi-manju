import {describe,it,expect} from 'vitest';
import {applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,resolveCanvasAgentInputs,buildCanvasAgentGraph,type StudioNode} from '../videoStudio/browser';
const now='2026-12-28T03:00:00.000Z';
function fixture(){
 const p=createEmptyVideoProject({id:'anchor-candidates',title:'雨夜末班车',prompt:'女邮差在雨夜小站抬头，镜头由远推近。',createdAt:now,initialRevisionId:'r1'});
 for(const id of ['portrait','red','gold'])p.assetIndex[id]={id,name:id,kind:'image',uri:`/api/jarvis/studio-image/anchor-candidates/shots/${id}.png`,createdAt:now,...(id!=='portrait'?{candidateGroupId:'costumes',selected:id==='red'}:{}),provenance:{source:'generated',nodeId:'versions',parentAssetIds:[]}};
 const source:StudioNode={id:'versions',title:'服装候选',capabilityId:'image.generate',capabilityVersion:'1',params:{prompt:'服装候选'},inputs:{},position:{x:0,y:0},approval:'required',status:'succeeded',outputAssetIds:['portrait','red','gold']};
 const video:StudioNode={id:'video',title:'锚定视频',capabilityId:'video.generate',capabilityVersion:'1',params:{prompt:p.brief.prompt,image_mode:'reference_image',imageAnchors:[{assetId:'red',use:'reference'}]},inputs:{image:[{kind:'asset',assetId:'portrait'},{kind:'asset',assetId:'red'}]},position:{x:500,y:0},approval:'required',status:'draft',outputAssetIds:[]};
 p.graph.nodes=[source,video,{...structuredClone(video),id:'legacy',params:{prompt:'非锚定旧引用',image_mode:'reference_image'},inputs:{image:[{kind:'asset',assetId:'red'}]}},{...structuredClone(video),id:'first',params:{prompt:'首帧',image_mode:'first_frame',firstFrameAssetId:'red',firstFrameSourceNodeId:'versions',imageAnchors:[{assetId:'red',use:'first'}]},inputs:{}}];
 return p;
}
function select(p:ReturnType<typeof fixture>){return applyProjectPatch(p,{baseRevision:p.headRevision,operations:[{type:'selectAssetCandidate',candidateGroupId:'costumes',assetId:'gold'}]},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:p.headRevision+'x',now}).project;}
const ids=(p:ReturnType<typeof fixture>,id='video')=>resolveCanvasAgentInputs(p,id).image.map(v=>(v as {id:string}).id);
describe('explicit image anchors across project candidate selection',()=>{
 it('counterexample: candidate gold cannot silently replace explicitly anchored red; legacy still follows',()=>{
  const p=fixture(),next=select(p);
  expect(ids(next)).toEqual(['portrait','red']);
  expect(next.graph.nodes.find(n=>n.id==='video')!.params.imageAnchors).toEqual([{assetId:'red',use:'reference'}]);
  expect(ids(next,'legacy')).toEqual(['gold']);expect(ids(next,'first')).toEqual(['red']);
  expect(next.graph.nodes[1].approval).toBe('required');expect(next.graph.nodes[1].params.prompt).toBe(p.brief.prompt);
  expect(next.assetIndex.gold.selected).toBe(true);expect(next.assetIndex.red.selected).toBe(false);
  expect(ids(JSON.parse(JSON.stringify(next)))).toEqual(['portrait','red']);
 });
 it('rejects already-corrupted snapshots at both actual resolver and graph construction boundaries',()=>{
  const p=fixture();p.graph.nodes[1].inputs.image[1]={kind:'asset',assetId:'gold'};
  expect(()=>resolveCanvasAgentInputs(p,'video')).toThrow(/锚定.*重新选择/);
  expect(()=>buildCanvasAgentGraph(p,'video')).toThrow(/锚定.*重新选择/);
 });
 it('rejects a pinned result no longer current even if another output shares the same remote task',()=>{
  const p=fixture();p.graph.nodes[0].outputAssetIds=['portrait','gold'];for(const id of ['red','gold'])Object.assign(p.assetIndex[id].provenance,{revisionId:'same',providerTaskId:'same'});
  expect(()=>resolveCanvasAgentInputs(p,'video')).toThrow(/锚定.*重新选择/);
 });
 it('does not alter approval, visual locks or the unrelated source ordering',()=>{
  const p=fixture();p.graph.nodes[1].approval='approved';p.graph.nodes[1].visualLocks=[{cardId:'lock',text:'雨夜',references:['red']}];
  const n=select(p);expect(n.graph.nodes[1].approval).toBe('approved');expect(n.graph.nodes[1].visualLocks).toEqual(p.graph.nodes[1].visualLocks);expect(n.graph.nodes[0].outputAssetIds).toEqual(p.graph.nodes[0].outputAssetIds);expect(n.graph.nodes[1].inputs).toEqual(p.graph.nodes[1].inputs);
 });
});
