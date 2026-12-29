import {it,expect} from 'vitest';
import {resolveCanvasAgentInputs,applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {lockCard,releaseCard} from '../videoStudio/canvas/visualLibraryData';

const capabilities=createVideoStudioCapabilityRegistry().asValidationMap();
const now='2026-01-01T00:00:00.000Z';
const card={id:'actor',label:'A',description:'coat',visualAnchors:['side'],referenceAssetIds:['ref']};
function project(){
 const p=createEmptyVideoProject({id:'demo',title:'demo',prompt:'demo',createdAt:now,initialRevisionId:'r'});
 p.graph.nodes=['n1','n2'].map((id):StudioNode=>({id,title:id,capabilityId:'image.generate',capabilityVersion:'1',
   inputs:{},position:{x:0,y:50},params:{prompt:'prior'},status:'draft',approval:'required',outputAssetIds:[]}));
 p.assetIndex.ref={id:'ref',name:'ref',kind:'image',uri:'blob:ref',createdAt:now,provenance:{source:'upload',parentAssetIds:[]}};
 return p;
}
it('protects prompt and image bindings on both drafts until release',()=>{
 const p=project();
 const locked=lockCard(p,'characterCards',card,['n1','n2'],capabilities,{now,revisionId:'two'});
 expect(p.graph.nodes[0].inputs).toEqual({});
 expect(locked.graph.nodes[1].inputs.reference).toEqual([{kind:'asset',assetId:'ref'}]);
 const overwrite={type:'setNodeParams' as const,nodeId:'n1',params:{prompt:'changed'}};
 const change=(source:typeof locked)=>applyProjectPatch(source,{baseRevision:'two',operations:[overwrite]},capabilities,{now,revisionId:'three'});
 expect(()=>change(locked)).toThrow('锁定');
 expect(()=>applyProjectPatch(locked,{baseRevision:'two',operations:[{type:'setNodeInput',nodeId:'n2',portId:'reference',bindings:[]}]},capabilities,{now,revisionId:'three'})).toThrow('锁定');
 expect(change(releaseCard(locked,'actor',['n1'])).project.graph.nodes[1].visualLocks).toHaveLength(1);
});
it('rejects stale references and invalidates no subset of a mixed selection',()=>{
 const p=project();p.graph.nodes[1].status='running';
 expect(()=>lockCard(p,'sceneCards',card,['n1','n2'],capabilities,{now,revisionId:'two'})).toThrow();
 expect(p.graph.nodes[0].params.prompt).toBe('prior');
 delete p.assetIndex.ref;
 expect(()=>lockCard(p,'sceneCards',card,['n1'],capabilities,{now,revisionId:'two'})).toThrow();
});
const angles={...card,visualAnchors:['参考图 1 · 正面','参考图 2 · 侧面'],referenceAssetIds:['ref','side']};
function pair(){
 const p=project();p.graph.nodes[1].capabilityId='video.generate';
 p.assetIndex.side={...p.assetIndex.ref,id:'side',uri:'blob:side'};
 return p;
}
it('keeps both views on stills and only the explicitly chosen angle on video inputs',()=>{
 const p=pair();
 const lock=(id?:string)=>lockCard(p,'characterCards',angles,['n1','n2'],capabilities,{now,revisionId:'two'},id);
 expect(()=>lock()).toThrow('视角');
 const q=lock('side'),n=q.graph.nodes[1];
 expect(q.graph.nodes[0].inputs.reference).toHaveLength(2);
 expect(n.params.prompt).toContain('参考图 1 · 侧面');expect(n.params.prompt).not.toContain('正面');
 expect(n.params.image_mode).toBe('reference_image');
 expect(resolveCanvasAgentInputs(q,'n2').image).toEqual([expect.objectContaining({id:'side'})]);
 expect(n.approval).toBe('required');
 n.params.image_mode='first_frame';
 expect(()=>resolveCanvasAgentInputs(q,'n2')).toThrow('锁定');
});
it('blocks frame conflicts, input reordering and mismatched visual reference positions',()=>{
 const p=pair();p.graph.nodes[1].params.firstFrameAssetId='ref';
 expect(()=>lockCard(p,'sceneCards',angles,['n2'],capabilities,{now,revisionId:'two'},'side')).toThrow('首尾帧');
 const q=lockCard(p,'sceneCards',angles,['n1'],capabilities,{now,revisionId:'two'});
 const bindings=q.graph.nodes[0].inputs.reference.slice().reverse();
 expect(()=>applyProjectPatch(q,{baseRevision:'two',operations:[{type:'setNodeInput',nodeId:'n1',portId:'reference',bindings}]},capabilities,{now,revisionId:'r3'})).toThrow('锁定');
 q.graph.nodes[0].inputs.reference=bindings;
 expect(()=>resolveCanvasAgentInputs(q,'n1')).toThrow('锁定');
});
