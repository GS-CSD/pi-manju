import {it,expect} from 'vitest';
import {createEmptyVideoProject,createCanvasConnectionCheck,findCanvasCycle,planCycleRepair,
  createVideoStudioCapabilityRegistry,applyProjectPatch,validateStudioGraph,type StudioNode} from '../videoStudio/browser';

const now='2026-12-18T01:00:00Z';
const capabilities=createVideoStudioCapabilityRegistry().asValidationMap();
function fixture(count=4){
  const project=createEmptyVideoProject({id:'p',title:'test',prompt:'test',createdAt:now,initialRevisionId:'r'});
  project.graph.nodes=Array.from({length:count},(_,i):StudioNode=>({id:'n'+i,title:'图'+i,position:{x:0,y:0},
    capabilityId:'image.generate',capabilityVersion:'1',inputs:{},params:{prompt:'prompt'},approval:'required',status:'draft',outputAssetIds:[]}));
  return project;
}
const edge=(source:number,target:number)=>({id:'wire'+source+'-'+target,sourceNodeId:'n'+source,targetNodeId:'n'+target,sourcePortId:'image',targetPortId:'reference'});
it('does not overflow on long chains or include descendants in a cycle witness',()=>{
  const p=fixture(15000);
  p.graph.edges=p.graph.nodes.slice(1).map((_,i)=>edge(i,i+1));
  expect(validateStudioGraph(p,capabilities).ok).toBe(true);
  p.graph.edges.push(edge(14997,14995));
  expect(findCanvasCycle(p.graph)?.path).toEqual(['n14995','n14996','n14997','n14995']);
  expect(planCycleRepair(p.graph)).toEqual([edge(14997,14995)]);
});
it('suggests only physical loop wires and validates all cuts together without changing the original',()=>{
  const p=fixture();
  p.graph.edges=[edge(0,1),edge(1,2),edge(2,3),edge(2,0),edge(3,3)];
  const before=structuredClone(p);
  const cuts=planCycleRepair(p.graph);
  expect(cuts.map(e=>e.id).sort()).toEqual(['wire2-0','wire3-3']);
  const after=applyProjectPatch(p,{baseRevision:'r',operations:cuts.map(e=>({type:'disconnectPorts',edgeId:e.id}))},
    capabilities,{revisionId:'r2',now}).project;
  expect(after.graph.edges).toEqual(before.graph.edges.slice(0,3));
  expect(after.graph.nodes).toEqual(before.graph.nodes);
  expect(p).toEqual(before);
});
it.each(['image','video'])('blocks an implicit %s back-edge on preview and patch, and repairs a saved graph',role=>{
  const p=fixture(2);
  p.graph.nodes.forEach((n,i)=>{
    n.capabilityId=role+'.generate';n.params={chainFromTail:true,timedShot:{boardId:'story',role,sequence:i+1,order:i+1}};
  });
  const reverse=role==='image'?edge(1,0):{...edge(1,0),sourcePortId:'video',targetPortId:'video'};
  expect(createCanvasConnectionCheck(p)(reverse)).toBe(false);
  expect(()=>applyProjectPatch(p,{baseRevision:'r',operations:[{type:'connectPorts',edge:reverse}]},capabilities,{revisionId:'r2',now})).toThrow(/分镜顺序依赖.*wire1-0/);
  p.graph.edges.push(reverse);
  expect(planCycleRepair(p.graph)).toEqual([reverse]);
});
