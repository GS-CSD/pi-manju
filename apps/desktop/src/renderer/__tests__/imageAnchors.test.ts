import {describe,it,expect} from 'vitest';
import {applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,resolveCanvasAgentInputs,type StudioNode,type StudioAsset,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {imageAnchorOperations,removeImageAnchor,imageAnchorPoint,anchorAsset,anchorImageUses} from '../videoStudio/canvas/imageAnchors';
const now='2026-12-27T00:00:00.000Z';
function fixture(){
 const p=createEmptyVideoProject({id:'anchor-review',title:'雨夜末班车 · 引用验证',prompt:'短黑发的成年女邮差穿芥末黄雨衣、背棕色挎包，在雨夜小站的暖灯下抬头看向车灯，镜头由远推近。',createdAt:now,initialRevisionId:'r1'});
 const video:StudioNode={id:'v',title:'待生成视频',capabilityId:'video.generate',capabilityVersion:'1',inputs:{},params:{prompt:p.brief.prompt,image_mode:'reference_image'},position:{x:700,y:0},status:'draft',approval:'required',outputAssetIds:[],providerBinding:{connectionId:'offline-vidu',modelId:'viduq4-preview',operationId:'video.generate'}};
 const image:StudioAsset={id:'a',name:'仓内驾驶员样图（非雨夜图）',kind:'image',uri:'/api/jarvis/studio-image/anchor-review/shots/a.webp',createdAt:now,provenance:{source:'upload',parentAssetIds:[]}};
 p.graph.nodes.push(video);p.assetIndex.a=image;p.assetIndex.b={...image,id:'b',name:'场景样图',uri:'/api/jarvis/studio-image/anchor-review/shots/b.webp'};
 return {p,video};
}
function apply(p:VideoProject,operations:ReturnType<typeof imageAnchorOperations>){return applyProjectPatch(p,{baseRevision:p.headRevision,operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:p.headRevision+'x',now}).project;}
const anchor={projectId:'anchor-review',assetId:'a'};
describe('canvas exact image references',()=>{
 it('resolves exact images, preserves prompt and mode, and stays unapproved after adding/removing and schema round trip',()=>{
  const {p}=fixture();const before=JSON.stringify(p);
  const next=apply(p,imageAnchorOperations(p,'v',anchor,'reference','vidu'));
  expect(JSON.stringify(p)).toBe(before);
  expect(resolveCanvasAgentInputs(next,'v').image).toEqual([expect.objectContaining({id:'a'})]);
  const n=next.graph.nodes[0];expect(n.params.prompt).toBe(p.graph.nodes[0].params.prompt);expect(n.params.image_mode).toBe('reference_image');expect(n.approval).toBe('required');expect(n.outputAssetIds).toEqual([]);
  expect(resolveCanvasAgentInputs(JSON.parse(JSON.stringify(next)),'v').image).toEqual([expect.objectContaining({id:'a'})]);
  const removed=apply(next,removeImageAnchor(next,n,'a'));expect(resolveCanvasAgentInputs(removed,'v').image).toEqual([]);
 });
 it('keeps generated multi-image candidate identity, checks character identity and stale output',()=>{
  const {p}=fixture();const character:StudioNode={id:'cast',title:'驾驶员',capabilityId:'character.design',capabilityVersion:'1',inputs:{},params:{characterName:'驾驶员',characterRole:'成年驾驶员',characterShots:[1],prompt:'黑色短发'},position:{x:0,y:0},status:'draft',approval:'required',outputAssetIds:[]};
  const source:StudioNode={...character,id:'picture',status:'succeeded',capabilityId:'image.generate',params:{prompt:'驾驶员定妆',portraitOf:'cast'},outputAssetIds:['a','b']};
  p.graph.nodes.push(character,source);for(const id of ['a','b'])p.assetIndex[id].provenance={source:'generated',nodeId:'picture',parentAssetIds:[]};
  const next=apply(p,imageAnchorOperations(p,'v',{...anchor,assetId:'b',characterId:'cast'},'character','vidu'));
  expect(resolveCanvasAgentInputs(next,'v').image).toEqual([expect.objectContaining({id:'b'})]);
  expect(next.graph.nodes[0].params.imageAnchors).toEqual([{assetId:'b',characterId:'cast',use:'character',sourceVersion:JSON.stringify([p.assetIndex.b.uri,'','generated','picture','','',''])}]);
  expect(()=>anchorAsset(p,{...anchor,characterId:'someone-else'})).toThrow(/不属于/);
  source.status='stale';expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/失效/);
 });
 it('requires explicit replacement and preserves existing graph dependencies',()=>{
  const {p,video}=fixture();video.params.image_mode='first_frame';video.params.firstFrameAssetId='b';
  expect(()=>imageAnchorOperations(p,'v',anchor,'first','vidu')).toThrow('REPLACE_REQUIRED');
  const next=apply(p,imageAnchorOperations(p,'v',anchor,'first','vidu',true));expect(resolveCanvasAgentInputs(next,'v').image).toEqual([expect.objectContaining({id:'a'})]);expect(next.graph.nodes[0].params.firstFrameAssetId).toBe('a');
 });
 it('rejects cross-project, untrusted, duplicate, unsupported, running, locked flows and count overflow',()=>{
  const {p,video}=fixture();expect(()=>imageAnchorOperations(p,'v',{...anchor,projectId:'other'},'reference','vidu')).toThrow(/当前项目/);
  p.assetIndex.a.uri='https://example.org/image.png';expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/可信/);p.assetIndex.a.uri='/api/jarvis/studio-image/anchor-review/shots/a.webp';
  expect(anchorImageUses(video,'volcengine-jimeng')).toEqual([]);
  let n=apply(p,imageAnchorOperations(p,'v',anchor,'reference','vidu'));expect(()=>imageAnchorOperations(n,'v',anchor,'reference','vidu')).toThrow(/重复/);
  video.status='running';expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/已运行/);video.status='draft';video.params.timedShot={boardId:'board',sequence:1};expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/分镜/);delete video.params.timedShot;
  video.inputs.image=Array.from({length:15},()=>({kind:'asset' as const,assetId:'b'}));expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/上限/);
 });
 it('detects cycles from generated source and bound dependencies',()=>{
  const {p,video}=fixture();p.graph.nodes.push({...video,id:'source',capabilityId:'image.generate',status:'succeeded',outputAssetIds:['a'],inputs:{reference:[{kind:'asset',assetId:'back'}]},params:{prompt:'x'}});p.assetIndex.a.provenance={source:'generated',nodeId:'source',parentAssetIds:[]};p.assetIndex.back={...p.assetIndex.b,id:'back',provenance:{source:'generated',nodeId:'v',parentAssetIds:[]}};
  expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/循环/);
 });
 it('allows multiple exact image bindings only in explicit reference mode',()=>{
  const {p,video}=fixture();
  let next=apply(p,imageAnchorOperations(p,'v',anchor,'reference','vidu'));
  next=apply(next,imageAnchorOperations(next,'v',{...anchor,assetId:'b'},'reference','vidu'));
  expect(resolveCanvasAgentInputs(next,'v').image).toEqual([expect.objectContaining({id:'a'}),expect.objectContaining({id:'b'})]);
  expect(()=>apply(next,[{type:'setNodeParams',nodeId:'v',params:{...next.graph.nodes[0].params,image_mode:'first_frame'}}])).toThrow(/only one/);
  video.approval='approved';expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/审批/);
  video.approval='rejected';expect(()=>imageAnchorOperations(p,'v',anchor,'reference','vidu')).toThrow(/审批/);
 });
 it('keeps downstream invalidation and selected source dependency intact',()=>{
  const {p,video}=fixture();p.graph.nodes.push({...video,id:'source',capabilityId:'image.generate',inputs:{},params:{prompt:'定妆图'},status:'succeeded',outputAssetIds:['a']});
  p.assetIndex.a.provenance={source:'generated',nodeId:'source',parentAssetIds:[]};
  const next=apply(p,imageAnchorOperations(p,'v',anchor,'reference','vidu'));
  const changed=apply(next,[{type:'setNodeParams',nodeId:'source',params:{prompt:'定妆图已改'}}]);
  expect(()=>resolveCanvasAgentInputs(changed,'v')).toThrow(/锚定图片.*已失效.*重新选择/);
 });
 it('maps relative original-image coordinates with zoom/letterbox and rejects padding',()=>{
  const rect={left:50,top:20,width:400,height:400};expect(imageAnchorPoint(rect,{width:800,height:400},250,220)).toEqual({x:.5,y:.5});expect(imageAnchorPoint(rect,{width:800,height:400},250,50)).toBeUndefined();expect(imageAnchorPoint({left:100,top:0,width:200,height:100},{width:800,height:400},150,25)).toEqual({x:.25,y:.25});
 });
});
