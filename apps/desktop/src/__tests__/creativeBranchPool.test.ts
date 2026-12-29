import {expect,it} from 'vitest';
import {creativeGeometrySchema,produceCreativeBranches,type BranchEvent} from '../canvas/execution/creativeBranchPool';
it('runs independent geometry workers, records overlap, and leaves a failed sibling isolated',async()=>{
 const events:BranchEvent[]=[],results:string[]=[];
 const geometry=Array.from({length:8},(_,i)=>creativeGeometrySchema.parse({objectName:'surface'+i,kind:'lathe',segments:64,
  points:Array.from({length:128},(_,j)=>[.5+Math.sin(j/127*Math.PI)*.3,0,j/127])}));
 const result=await produceCreativeBranches([{role:'character',geometry},{role:'environment',geometry},
  {role:'props',geometry:[creativeGeometrySchema.parse({objectName:'bad',kind:'tube',points:[[0,0,0],[0,0,0]]})]}],{
 signal:new AbortController().signal,
 onEvent:async e=>{events.push(e)},
 onResult:async(job,meshes)=>{expect(meshes[0].mesh.vertices.length).toBe(8194);results.push(job.role)}
 });
 expect(result.failedRoles).toEqual(['props']);expect(results.sort()).toEqual(['character','environment']);
 const first=events.filter(e=>e.role!=='props');
 const peak=first.filter(e=>e.phase==='started').map(start=>first.filter(e=>e.phase==='started'&&e.at<=start.at&&
  !first.some(end=>end.phase==='finished'&&end.role===e.role&&end.at<=start.at)).length);
 expect(Math.max(...peak)).toBe(2);
 expect(new Set(first.map(e=>e.threadId)).size).toBe(2);
 console.log('REAL THREAD EVENTS',JSON.stringify(events));
});
it('cancels actual workers and never publishes a cancelled result',async()=>{
 const c=new AbortController(),results:string[]=[];
 const jobs=[{role:'one',geometry:[creativeGeometrySchema.parse({objectName:'s',kind:'lathe',points:[[1,0,0],[1,0,1]]})]}];
 await expect(produceCreativeBranches(jobs,{signal:c.signal,onEvent:async()=>{c.abort()},onResult:async j=>{results.push(j.role)}})).rejects.toThrow();
 expect(results).toEqual([]);
});

it('transports curved tube frames continuously through vertical tangents',async()=>{
 const points=Array.from({length:96},(_,i)=>[Math.cos(i/95*Math.PI),0,Math.sin(i/95*Math.PI)] as [number,number,number]);
 const geometry=[creativeGeometrySchema.parse({objectName:'arc',kind:'tube',points,segments:24,radius:.1})];
 let normals:number[][]=[];
 await produceCreativeBranches([{role:'environment',geometry}],{signal:new AbortController().signal,onEvent:async()=>{},
  onResult:async(_job,meshes)=>{normals=points.map((p,i)=>meshes[0].mesh.vertices[i*24].map((v,a)=>(v-p[a])/.1));}});
 for(let i=1;i<normals.length;i++)expect(normals[i].reduce((sum,v,a)=>sum+v*normals[i-1][a],0)).toBeGreaterThan(.99);
});
