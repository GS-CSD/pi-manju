import { describe, expect, it } from 'vitest';
import { applyProjectPatch, createEmptyVideoProject, createVideoStudioCapabilityRegistry, type StudioNode, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { editingOutputSignature, finalEditingNode, finalEditingOperations } from '../videoStudio/editing/finalEditingNode';
import { appendEditingInputs, connectMediaToEditing, editingInputs } from '../videoStudio/editing/editingNode';
const registry=createVideoStudioCapabilityRegistry().asValidationMap();
function fixture() {
 const p=createEmptyVideoProject({id:'mixed',title:'Mixed',prompt:'Film',createdAt:'2026-11-13T00:00:00Z',initialRevisionId:'r'});
 const node=(id:string,capabilityId:string,kind?:'image'|'audio'|'video'):StudioNode=>({id,title:id,capabilityId,capabilityVersion:'1',position:{x:100,y:100},params:{prompt:'Generate media'},inputs:{},status:kind?'succeeded':'draft',approval:'required',outputAssetIds:kind?[id]:[]});
 p.graph.nodes=[node('picture','image.generate','image'),node('motion','video.generate','video'),node('voice','audio.tts','audio'),node('music','audio.music','audio'),node('web-mp4','asset.import','video'),node('draft','video.generate'),node('text','script.write'),node('model','model.generate')];
 for(const node of p.graph.nodes.filter(node=>node.outputAssetIds.length))p.assetIndex[node.id]={id:node.id,name:node.id,kind:node.capabilityId==='image.generate'?'image':['audio.music','audio.tts'].includes(node.capabilityId)?'audio':'video',uri:`https://media.example/${node.id}`,durationSeconds:2,createdAt:p.createdAt,provenance:{source:'generated',parentAssetIds:[]}};
 p.graph.edges=[{id:'voice-text',sourceNodeId:'text',sourcePortId:'script',targetNodeId:'voice',targetPortId:'text'},{id:'music-text',sourceNodeId:'text',sourcePortId:'script',targetNodeId:'music',targetPortId:'prompt'}];
 return p;
}
function reconcile(p:VideoProject) {return applyProjectPatch(p,{baseRevision:p.headRevision,operations:finalEditingOperations(p)},registry,{revisionId:'synced',now:p.updatedAt}).project;}
describe('final editing media hub',()=>{
 it('creates one final hub for mixed real outputs and connects every media source exactly once',()=>{
  const original=fixture(),p=reconcile(original),final=finalEditingNode(p)!;
  expect(original.graph.nodes).toHaveLength(8);expect(final.title).toBe('最终剪辑');
  expect(p.graph.edges.filter(edge=>edge.targetNodeId===final.id).map(edge=>edge.sourceNodeId)).toEqual(['picture','motion','voice','music','web-mp4','draft']);
  expect(p.graph.edges.filter(edge=>edge.targetNodeId===final.id).every(edge=>edge.targetPortId==='media')).toBe(true);
  expect(final.position.x).toBeGreaterThan(Math.max(...original.graph.nodes.map(node=>node.position.x)));
  expect(finalEditingOperations(p)).toEqual([]);expect(p.timeline).toEqual(original.timeline);
 });
 it('keeps a manually dismissed editing hub absent until a new editing node is added',()=>{
  const project=fixture();
  project.graph.autoEditingHubDismissed=true;
  expect(finalEditingOperations(project)).toEqual([]);
  const edit={...project.graph.nodes[0],id:'added-edit',capabilityId:'timeline.compose',outputAssetIds:[]};
  const next=applyProjectPatch(project,{baseRevision:project.headRevision,operations:[{type:'addNode',node:edit}]},registry,{revisionId:'added',now:project.updatedAt}).project;
  expect(next.graph.autoEditingHubDismissed).toBeUndefined();
  expect(finalEditingOperations(next).some(op=>op.type==='connectPorts'&&op.edge.targetNodeId===edit.id)).toBe(true);
 });
 it('reuses the last historical editing node and excludes exported movies or cycle-creating sources',()=>{
  const p=fixture(),base=p.graph.nodes[0];
  p.graph.nodes.push({...base,id:'old-edit',capabilityId:'timeline.compose',outputAssetIds:[]},{...base,id:'last-edit',capabilityId:'timeline.compose',outputAssetIds:['movie']},{...base,id:'export',capabilityId:'asset.import',outputAssetIds:['movie']});
  p.assetIndex.movie={...p.assetIndex.motion,id:'movie',provenance:{source:'generated',nodeId:'last-edit',parentAssetIds:[],params:{renderEngine:'browser-timeline'}}};
  p.graph.edges.push({id:'reference',sourceNodeId:'last-edit',sourcePortId:'video',targetNodeId:'motion',targetPortId:'video'});
  const next=reconcile(p);expect(next.graph.nodes.filter(node=>node.capabilityId==='timeline.compose')).toHaveLength(2);
  expect(next.graph.edges.filter(edge=>edge.targetPortId==='media').every(edge=>edge.targetNodeId==='last-edit')).toBe(true);
  expect(next.graph.edges.some(edge=>edge.sourceNodeId==='export')).toBe(false);expect(next.graph.edges.some(edge=>edge.sourceNodeId==='motion'&&edge.targetNodeId==='last-edit')).toBe(false);
 });
 it('does not create a hub for empty forms, scripts or raw 3D outputs',()=>{
  const p=fixture();p.graph.nodes=p.graph.nodes.filter(node=>!node.outputAssetIds.length);p.assetIndex={};
  expect(finalEditingOperations(p)).toEqual([]);
 });
 it('appends picture/video to the picture track and voice/music to their own tracks, preserving earlier clips',async()=>{
  const p=reconcile(fixture()),final=finalEditingNode(p)!;
  const ids=editingInputs(p,final.id).flatMap(input=>input.assets.map(asset=>asset.id));
  const operations=await appendEditingInputs(p,final.id,ids,new AbortController().signal);
  const next=applyProjectPatch(p,{baseRevision:p.headRevision,operations},registry,{revisionId:'arranged',now:p.updatedAt}).project;
  const trackKind=(id:string)=>next.timeline.tracks.find(track=>track.id===next.timeline.clips.find(clip=>clip.assetId===id)?.trackId)?.kind;
  expect(trackKind('picture')).toBe('video');expect(trackKind('motion')).toBe('video');expect(trackKind('web-mp4')).toBe('video');expect(trackKind('voice')).toBe('voice');expect(trackKind('music')).toBe('music');
  expect(next.timeline.clips.filter(clip=>trackKind(clip.assetId)==='video').map(clip=>clip.startSeconds)).toEqual([0,3,5]);
  expect(connectMediaToEditing(next,final.id)).toEqual([]);
 });
 it('syncs later output nodes while keeping signature stable for edits, moves and disconnections',()=>{
  const p=reconcile(fixture()),signature=editingOutputSignature(p);p.graph.nodes[0].params.prompt='new';p.graph.nodes[0].position.x=500;p.graph.edges=[];
  expect(editingOutputSignature(p)).toBe(signature);
  p.graph.nodes.push({...p.graph.nodes[0],id:'new-picture',outputAssetIds:['later']});p.assetIndex.later={...p.assetIndex.picture,id:'later'};
  expect(editingOutputSignature(p)).not.toBe(signature);expect(finalEditingOperations(p).some(op=>op.type==='connectPorts'&&op.edge.sourceNodeId==='new-picture')).toBe(true);
 });
 it('keeps quality reports on a media side branch so final editing remains terminal',()=>{
  const p=fixture();
  p.graph.nodes.push({id:'quality',title:'质量检查',capabilityId:'quality.evaluate',capabilityVersion:'1',position:{x:900,y:100},params:{},inputs:{},status:'draft',approval:'required',outputAssetIds:[]});
  p.graph.nodes.push({id:'edit',title:'剪辑',capabilityId:'timeline.compose',capabilityVersion:'1',position:{x:1300,y:100},params:{},inputs:{},status:'draft',approval:'required',outputAssetIds:[]});
  p.graph.edges.push({id:'edit-quality',sourceNodeId:'edit',sourcePortId:'video',targetNodeId:'quality',targetPortId:'asset'});
  const next=reconcile(p);
  expect(next.graph.edges.some(edge=>edge.sourceNodeId==='edit'&&edge.targetNodeId==='quality')).toBe(false);
  expect(next.graph.edges.some(edge=>['picture','motion'].includes(edge.sourceNodeId)&&edge.targetNodeId==='quality'&&edge.targetPortId==='asset')).toBe(true);
  expect(next.graph.nodes.find(node=>node.id==='edit')?.position.x).toBeGreaterThan(next.graph.nodes.find(node=>node.id==='quality')?.position.x ?? 0);
 });
});

it('keeps a movie imported from another project eligible for editing',()=>{
 const p=fixture();p.assetIndex['web-mp4'].provenance={source:'generated',nodeId:'other-project-editor',parentAssetIds:[],params:{renderEngine:'browser-timeline'}};
 const next=reconcile(p);expect(next.graph.edges.some(edge=>edge.sourceNodeId==='web-mp4'&&edge.targetPortId==='media')).toBe(true);
});
