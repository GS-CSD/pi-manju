import {it,expect} from 'vitest';
import {createEmptyVideoProject,type StudioNode,applyProjectPatch,createVideoStudioCapabilityRegistry} from '@jarvis/runtime/videoStudio/browser';
import {CanvasHistory,assignGroup,variation,localVersions} from '../videoStudio/canvas/canvasEdits';
function setup(){
 const p=createEmptyVideoProject({id:'test',title:'Test',createdAt:new Date().toISOString(),prompt:'demo',initialRevisionId:'r'});
 p.graph.nodes=['a','b','c'].map((id,i):StudioNode=>({id,title:id,capabilityId:'image.generate',capabilityVersion:'1',
   position:{x:400*i,y:0},inputs:{},params:{prompt:id},approval:'approved',status:'succeeded',jobId:'job_'+id,outputAssetIds:[id]}));
 p.graph.edges=['a','b'].map((id,i)=>({id,sourceNodeId:id,targetNodeId:i?'c':'b',sourcePortId:'image',targetPortId:'reference'}));
 for(const id of ['a','b','c'])p.assetIndex[id]={id,name:id,kind:'image',uri:'blob:'+id,createdAt:p.createdAt,provenance:{source:'generated',nodeId:id,parentAssetIds:[]}};
 return p;
}
it('groups without modifying provenance, execution or edges and supports multiple history steps',()=>{
 const p=setup(), h=new CanvasHistory();
 const a={...assignGroup(p,['a','b'],'group'),headRevision:'a'};
 const b={...assignGroup(a,['b']),headRevision:'b'};
 expect(a.graph.edges).toEqual(p.graph.edges);expect(b.graph.nodes[1]).toEqual(p.graph.nodes[1]);
 h.record(p,a,'group');h.record(a,b,'ungroup');
 const prev=h.step(b,false,'r1',p.createdAt)!;expect(prev.graph).toEqual(a.graph);
 const first=h.step(prev,false,'r2',p.createdAt)!;expect(first.graph).toEqual(p.graph);
 const redo=h.step(first,true,'r3',p.createdAt)!;expect(redo.graph).toEqual(a.graph);
 h.record(redo,{...p,headRevision:'new'},'fork');expect(h.label({...p,headRevision:'new'},true)).toBeUndefined();
});
it('protects receipts and cross-project changes even for matching revision IDs',()=>{
 for(const change of ['project','job','revision']){
   const p=setup(),h=new CanvasHistory(),next={...assignGroup(p,['a','b'],'g'),headRevision:'r2'};
   h.record(p,next,'group');
   if(change==='project')next.id='other';else if(change==='job')next.graph.nodes[0].jobId='late';else next.headRevision='other';
   expect(h.step(next,false,'r3',p.createdAt)).toBeUndefined();
 }
});
it('forks a draft with its input path only, preserving old results and downstream links',()=>{
 const p=setup(),copy=structuredClone(p);
 const {operations,id}=variation(p,p.graph.nodes[1]);
 const next=applyProjectPatch(p,{baseRevision:'r',operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'new',now:p.createdAt}).project;
 const draft=next.graph.nodes.find(n=>n.id===id)!;
 expect(draft).toMatchObject({status:'draft',approval:'required',outputAssetIds:[],params:{prompt:'b'}});
 expect(draft.jobId).toBeUndefined();expect(next.graph.edges.filter(e=>e.targetNodeId===id)).toHaveLength(1);
 expect(next.graph.edges.some(e=>e.sourceNodeId===id)).toBe(false);
 expect(next.graph.nodes[1].outputAssetIds).toEqual(['b']);expect(next.assetIndex).toEqual(copy.assetIndex);expect(p).toEqual(copy);
});
it('includes automatic editing links in one undo and redo without swallowing a late job',()=>{
 const p=setup(),h=new CanvasHistory(),next={...assignGroup(p,['a','b'],'g'),headRevision:'r2'};
 h.record(p,next,'edit');
 const hub={...next,headRevision:'r3',graph:{...next.graph,edges:[]}};
 h.includeEditingHub(next,hub);
 const undo=h.step(hub,false,'r4',p.createdAt)!;
 expect(undo.graph).toEqual(p.graph);
 const redo=h.step(undo,true,'r5',p.createdAt)!;
 expect(redo.graph).toEqual(hub.graph);
 redo.graph.nodes[0].jobId='late';
 h.includeEditingHub(redo,hub);
 expect(h.step(hub,false,'r6',p.createdAt)).toBeUndefined();
});
it('filters local media and omits other projects and remote URLs',()=>{
 const p=setup();p.assetIndex.c.uri='/api/jarvis/studio-image/other/user/x.png';
 p.assetIndex.a.uri='https://example.invalid/a';p.assetIndex.b.kind='video';
 expect(localVersions(p,['a','b','c']).map(a=>a.id)).toEqual(['b']);
});
it('shares reversible timeline edits without treating undo as a new edit or crossing file changes',()=>{
  const h=new CanvasHistory(),p=setup();
  const next={...p,headRevision:'n',timeline:{...p.timeline,tracks:[{id:'v',kind:'video' as const,title:'画面',exclusive:true}]}};
  h.timeline(p,next);
  const undone={...p,headRevision:'u'};
  h.timeline(next,undone,'undo');
  expect(h.label(undone)).toBeUndefined();
  expect(h.label(undone,true)).toBe('时间线剪辑');
  const redo=h.step(undone,true,'r2',p.createdAt)!;
  expect(redo.timeline).toEqual(next.timeline);
  const changed={...redo,assetIndex:{},headRevision:'file'};
  h.timeline(redo,changed);
  expect(h.label(changed)).toBeUndefined();
});
