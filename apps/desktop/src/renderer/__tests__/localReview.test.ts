import {it,expect} from 'vitest';
import {createEmptyVideoProject,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {inspectRole} from '../videoStudio/canvas/reviewRules';
import {assignment,startReview,finishParallel,nextReview,reviewEdits,sharedNotes} from '../videoStudio/canvas/localReview';
import {roleBrief,selectionContext} from '../videoStudio/canvas/agentSelection';
function fixture(){
  const p=createEmptyVideoProject({id:'demo',title:'demo',prompt:'demo',createdAt:'2026-01-01T00:00:00.000Z',initialRevisionId:'r'});
  p.brief.constraints=['统一色调'];
  p.graph.nodes=['a','b','c','d'].map((id):StudioNode=>({id,title:id,position:{x:1,y:2},params:{prompt:id+'\n阴天散射光\n阴天散射光'},inputs:{},
    capabilityId:'image.generate',capabilityVersion:'1',approval:'required',status:'draft',outputAssetIds:[]}));
  return p;
}
const ids=['a','b'];
const p=fixture();
const camera=nextReview(p,ids);
const art=nextReview(p,ids,camera);
const edit=nextReview(p,ids,art);
const final=nextReview(p,ids,edit);
it('merges out of order worker results by role and rejects stale or duplicate answers',()=>{
  const scope=startReview(p,ids);
  const answers=([2,0,1] as const).map(role=>inspectRole(assignment(p,scope,role)));
  expect(nextReview(p,ids,finishParallel(p,ids,scope,answers))).toEqual(final);
  expect(()=>finishParallel(p,ids,scope,answers.slice(1))).toThrow();
  expect(()=>finishParallel(p,ids,scope,[answers[0],answers[0],answers[1]])).toThrow();
  expect(()=>finishParallel({...p,id:'different'},ids,scope,answers)).toThrow();
  const foreign=structuredClone(answers);foreign[0].rows[0].id='other';
  expect(()=>finishParallel(p,ids,scope,foreign)).toThrow();
  const changed=fixture();
  changed.graph.edges.push({id:'e',sourceNodeId:'c',targetNodeId:'a',sourcePortId:'image',targetPortId:'reference'});
  const original=startReview(changed,ids);
  changed.graph.nodes[2].jobId='new_receipt';
  expect(()=>finishParallel(changed,ids,original,answers)).toThrow(/选区/);
});
it('suggests repeated lines once per node, and avoids suggesting existing notes',()=>{
  expect(sharedNotes(p,ids)).toEqual([['阴天散射光',2]]);
  expect(sharedNotes(p,['a'])).toEqual([]);
  const other=fixture();other.brief.constraints=['阴天散射光'];
  expect(sharedNotes(other,ids)).toEqual([]);
});
it('follows directed edges within depth and limits chat content to reviewed identifiers',()=>{
  const other=fixture();
  other.graph.edges=['a','b','c','d'].map((id,i)=>({id,sourceNodeId:id,sourcePortId:'image',targetNodeId:'bcda'[i],targetPortId:'reference'}));
  const scope=selectionContext(other,['c'],3);
  expect(scope.upstream.map(n=>n.id)).toEqual(['a','b','d']);
  const text=roleBrief(other,['c'],'导演',2);
  expect(text).toContain('reference');expect(text).not.toContain('阴天散射光');
});
it('hands off findings without edits and checks project, scope, receipt and prompt at confirmation',()=>{
  expect(camera.rows[0].findings).toHaveLength(1);
  expect(final.rows[0].findings).toHaveLength(4);
  expect(reviewEdits(p,ids,final,'统一色调')).toHaveLength(2);
  expect(()=>reviewEdits(p,ids,camera,'统一色调')).toThrow();
  expect(()=>nextReview({...p,headRevision:'late'},ids,edit)).toThrow();
  expect(()=>nextReview({...p,id:'foreign'},ids,edit)).toThrow();
  expect(()=>nextReview(p,['a'],edit)).toThrow();
  const late=fixture();late.graph.nodes[0].jobId='late';
  expect(()=>reviewEdits(late,ids,final,'统一色调')).toThrow();
  expect(()=>reviewEdits(p,ids,final,'未审阅')).toThrow();
  expect(p).toEqual(fixture());
  const changed=fixture();changed.graph.nodes[0].params.prompt='other';
  expect(()=>nextReview(changed,ids,edit)).toThrow();
});
it('routes unresolved inputs to the director and skips blocked and completed nodes',()=>{
  const other=fixture();
  other.graph.edges=[{id:'link',sourceNodeId:'c',targetNodeId:'a',sourcePortId:'image',targetPortId:'reference'}];
  let review=nextReview(other,ids);
  for(let i=1;i<4;i++)review=nextReview(other,ids,review);
  expect(review.rows[0].blocked).toBe(true);
  expect(reviewEdits(other,ids,review,'统一色调')).toEqual([expect.objectContaining({nodeId:'b'})]);
});
