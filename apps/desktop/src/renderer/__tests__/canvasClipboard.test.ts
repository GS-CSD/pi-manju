import {expect,it} from 'vitest';
import {createEmptyVideoProject,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {copyCanvasNodes,pasteCanvasNodes} from '../videoStudio/canvas/canvasClipboard';
it('copies only internal edges and creates independent draft nodes with new identities',()=>{
 const p=createEmptyVideoProject({id:'qa',title:'qa',prompt:'test',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 const node:StudioNode={id:'a',title:'来源',capabilityId:'asset.import',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{},status:'cached',approval:'approved',outputAssetIds:['ref']};
 p.graph.nodes=[node,{...node,id:'b',capabilityId:'model.generate',jobId:'old',lastSuccessfulHash:'hash',params:{modelingIteration:{id:'old'},modelingPlan:{version:1}},position:{x:400,y:0}},{...node,id:'c'}];
 p.graph.edges=['b','c'].map(id=>({id,sourceNodeId:'a',sourcePortId:'asset',targetNodeId:id,targetPortId:'image'}));
 const clip=copyCanvasNodes(p,['a','b']);p.graph.nodes[0].title='changed';
 const result=pasteCanvasNodes(p,clip);
 expect(result.operations).toHaveLength(3);expect(result.operations[0]).toMatchObject({node:{title:'来源 · 副本',outputAssetIds:['ref']}});
 const op=result.operations[1];if(op.type!=='addNode')throw Error();
 expect(op.node).toMatchObject({id:result.ids[1],approval:'required',status:'draft',outputAssetIds:[],params:{modelingPlan:{version:1}}});
 expect(op.node.jobId).toBeUndefined();expect(op.node.lastSuccessfulHash).toBeUndefined();expect(op.node.params.modelingIteration).toBeUndefined();
 expect(result.operations[2]).toMatchObject({type:'connectPorts',edge:{sourceNodeId:result.ids[0],targetNodeId:result.ids[1]}});
 expect(()=>pasteCanvasNodes({...p,id:'other'},clip)).toThrow();
});
