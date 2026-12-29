import {it,expect} from 'vitest';
import {createEmptyVideoProject,createVideoStudioCapabilityRegistry} from '@jarvis/runtime/videoStudio/browser';
import {flowNodes} from '../videoStudio/canvas/StudioFlow';

it('preserves linked text across a large board with reverse ordering',()=>{
 const p=createEmptyVideoProject({id:'demo',title:'demo',prompt:'demo',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 const registry=createVideoStudioCapabilityRegistry();
 const count=process.env.STUDIO_CANVAS_BENCH?1500:120;
 for(let i=0;i<count;i++){
   for(const kind of ['shot','text'])p.graph.nodes.push({id:kind+i,title:kind+i,position:{x:0,y:300*i},params:{prompt:'line'+i},
     inputs:{},capabilityId:'storyboard.'+kind,capabilityVersion:'1',approval:'required',status:'draft',outputAssetIds:[]});
   p.graph.edges.unshift({id:'edge'+i,sourceNodeId:'text'+i,sourcePortId:'text',targetNodeId:'shot'+i,targetPortId:'text'});
 }
 const samples=[];
 for(let i=0;i<(count===120?1:9);i++){
   const start=performance.now();
   const mapped=flowNodes(p,registry,{selectedIds:[]} as unknown as Parameters<typeof flowNodes>[2]);
   samples.push(performance.now()-start);
   expect(mapped.filter(n=>n.id.startsWith('shot')).every((n,j)=>n.data.linkedText==='line'+j)).toBe(true);
 }
 if(count>120)console.log('flowNodes 3000 median ms',samples.slice(2).sort((a,b)=>a-b)[3].toFixed(2));
},20000);
