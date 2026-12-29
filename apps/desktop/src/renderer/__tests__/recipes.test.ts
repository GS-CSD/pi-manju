import {it,expect} from 'vitest';
import {applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,videoProjectSchema} from '@jarvis/runtime/videoStudio/browser';
import {proposeRecipe,approveRecipe,expandRecipe} from '../videoStudio/canvas/recipes';

const project=createEmptyVideoProject({id:'demo',title:'Demo',prompt:'demo',createdAt:'2026-01-01T00:00:00.000Z',initialRevisionId:'r'});
const input={id:'local.test',title:'晨景',mode:'sequence' as const,instruction:'蓝色'};
const pending=proposeRecipe([],input);
const approved=approveRecipe(pending,input.id);
const point={x:20,y:10};
it('requires an explicit unique proposal before approval and expansion',()=>{
  expect(()=>expandRecipe({...project,graph:{...project.graph,recipes:pending}},input.id,'山',point)).toThrow(/批准/);
  expect(()=>approveRecipe(approved,input.id)).toThrow();
  expect(()=>proposeRecipe(pending,input)).toThrow();
  expect(()=>proposeRecipe([],{...input,id:'video.generate'})).toThrow();
  expect(()=>proposeRecipe([],{...input,...{approvedAt:project.createdAt}})).toThrow();
});
it('rejects unsupported operations, extra fields, and duplicate definitions in persisted data',()=>{
  for(const recipes of [[...approved,...approved],...[{mode:'shell'},{providerOperation:'remote'},{code:'foo'},{permissions:[]}].map(extra=>[{...approved[0],...extra}])])
    expect(videoProjectSchema.safeParse({...project,graph:{...project.graph,recipes}}).success).toBe(false);
});
it.each(['sequence','image','video'] as const)('compiles %s to valid graphs without granting execution',mode=>{
  const recipes=approveRecipe(proposeRecipe([],{...input,mode}),input.id);
  const p=videoProjectSchema.parse({...project,graph:{...project.graph,recipes}});
  const operations=expandRecipe(p,input.id,'山',point);
  const next=applyProjectPatch(p,{baseRevision:'r',operations,summary:'插入'},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'next',now:p.createdAt}).project;
  expect(next.graph.nodes).toHaveLength(mode==='sequence'?2:1);
  expect(next.graph.edges).toHaveLength(mode==='sequence'?1:0);
  for(const node of next.graph.nodes){
    expect(node.params.prompt).toBe('山\n蓝色');expect(node.approval).toBe('required');
    expect(node.providerBinding).toBeUndefined();expect(node.jobId).toBeUndefined();
  }
});
