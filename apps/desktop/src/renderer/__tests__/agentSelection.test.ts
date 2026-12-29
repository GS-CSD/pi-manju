import {it,expect} from 'vitest';
import {createEmptyVideoProject,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {batchDraft,selectionContext,roleBrief} from '../videoStudio/canvas/agentSelection';

function fixture(){
 const project=createEmptyVideoProject({id:'demo',title:'demo',prompt:'demo',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 project.graph.nodes=['a','b','c','d'].map((id):StudioNode=>({id,title:id,position:{x:1,y:2},params:{prompt:'private'},inputs:{},
  capabilityId:'image.generate',capabilityVersion:'1',approval:'required',status:'draft',outputAssetIds:[]}));
 project.graph.edges=['a','b','c'].map((id,i)=>({id,sourceNodeId:id,targetNodeId:project.graph.nodes[i+1].id,sourcePortId:'image',targetPortId:'reference'}));
 return project;
}
it('uses immediate neighbors, excluding selected peers and raw parameters',()=>{
 const p=fixture(),ids=['c','b','c'];
 const ctx=selectionContext(p,ids);
 expect(ctx.selected.map(n=>n.id)).toEqual(['b','c']);
 expect(ctx.upstream.map(n=>n.id)).toEqual(['a']);
 expect(ctx.downstream.map(n=>n.id)).toEqual(['d']);
 const message=roleBrief(p,ids,'导演');
 expect(message).toContain('导演');expect(message).not.toContain('private');
});
it('previews without writes and rejects the whole batch after a receipt',()=>{
 const p=fixture(),before=structuredClone(p);
 const ops=batchDraft(p,['b','c'],'wide');
 expect(ops.map(op=>op.params.prompt)).toEqual(['private\nwide','private\nwide']);
 expect(p).toEqual(before);
 p.graph.nodes[2].jobId='late';
 expect(()=>batchDraft(p,['b','c'],'wide')).toThrow();
 expect(()=>batchDraft(p,['a','missing'],'wide')).toThrow();
 expect(p.graph.nodes[1]).toEqual(before.graph.nodes[1]);
});
