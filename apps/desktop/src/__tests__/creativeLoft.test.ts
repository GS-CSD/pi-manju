import{expect,it}from'vitest';
import{creativeGeometrySchema,produceCreativeBranches}from'../canvas/execution/creativeBranchPool';
async function mesh(raw:unknown){let result:any;const geometry=creativeGeometrySchema.parse(raw);const outcome=await produceCreativeBranches([{role:'character',geometry:[geometry]}],{signal:new AbortController().signal,onEvent:async()=>{},onResult:async(_,v)=>{result=v[0].mesh}});return{outcome,result};}
it('lofts a continuous asymmetric elliptical contour through every authored knot',async()=>{
 const points=[[0,0,-1],[.08,-.03,-.4],[0,.02,.3],[0,0,1]],radii=[[.15,.1],[.4,.3],[.3,.2],[.1,.08]];
 const {result,outcome}=await mesh({objectName:'organic',kind:'loft',points,radii,segments:32,smoothSteps:4});
 expect(outcome.failedRoles).toEqual([]);expect(result.vertices).toHaveLength(13*32+2);
 points.forEach((p,j)=>{const v=result.vertices[j*4*32];expect(v[0]).toBeCloseTo(p[0]+radii[j][0],12);expect(v[1]).toBeCloseTo(p[1],12);expect(v[2]).toBe(p[2]);});
 for(const v of result.vertices)expect(v.every(Number.isFinite)).toBe(true);
 const edges=new Map<string,number>();for(const f of result.faces)for(let i=0;i<f.length;i++){const e=[f[i],f[(i+1)%f.length]].sort((a,b)=>a-b).join(':');edges.set(e,(edges.get(e)??0)+1)}expect([...edges.values()].every(n=>n===2)).toBe(true);
});
it('tapers a curved tube while keeping its transported sections perpendicular',async()=>{
 const {result,outcome}=await mesh({objectName:'arm',kind:'tube',points:[[0,0,0],[.1,0,.5],[.3,-.2,1]],radii:[[.2,.15],[.12,.1],[.05,.04]],segments:24,smoothSteps:3});
 expect(outcome.failedRoles).toEqual([]);expect(result.vertices).toHaveLength(7*24+2);
 const end=result.vertices[6*24];expect(Math.hypot(end[0]-.3,end[1]+.2,end[2]-1)).toBeCloseTo(.05,10);
});
it('sculpts bounded local relief as smooth numeric displacement, independently of subject names',async()=>{
 const base={objectName:'unknown-sculpture',kind:'loft',points:[[0,0,0],[0,0,.5],[0,0,1]],radii:[[.2,.2],[.25,.25],[.2,.2]],segments:24,smoothSteps:2};
 const plain=await mesh(base),relieved=await mesh({...base,relief:[{center:[.25,0,.5],spread:[.1,.1,.2],offset:[.04,0,0]}]});
 expect(relieved.result.faces).toEqual(plain.result.faces);
 const center=2*24;expect(relieved.result.vertices[center][0]-plain.result.vertices[center][0]).toBeCloseTo(.04,12);
 expect(relieved.result.vertices[center+12][0]-plain.result.vertices[center+12][0]).toBeLessThan(1e-8);
 expect(creativeGeometrySchema.safeParse({...base,relief:[{center:[0,0,0],spread:[0,.1,.1],offset:[0,0,0]}]}).success).toBe(false);
});
it('rejects invalid section correspondence, reversed lofts and excess tessellation before starting work',()=>{
 for(const raw of [{kind:'loft',points:[[0,0,0],[0,0,1]]},{kind:'loft',points:[[0,0,1],[0,0,0]],radii:[[.2,.2],[.1,.1]]},{kind:'tube',points:[[0,0,0],[0,0,1]],radii:[[.2,.2],[.1,.1],[.3,.3]]},{kind:'loft',points:Array.from({length:128},(_,i)=>[0,0,i/127]),radii:Array.from({length:128},()=>[.1,.1]),smoothSteps:8,segments:64}])expect(creativeGeometrySchema.safeParse({objectName:'invalid',...raw}).success).toBe(false);
});
it('isolates an interpolated out-of-bounds worker result without publishing it',async()=>{
 const {outcome,result}=await mesh({objectName:'outside',kind:'loft',points:[[3.9,0,0],[3.9,0,1]],radii:[[.3,.2],[.3,.2]],segments:24,smoothSteps:2});
 expect(outcome.failedRoles).toEqual(['character']);expect(result).toBeUndefined();
});
