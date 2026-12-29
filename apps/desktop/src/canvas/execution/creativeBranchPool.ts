import {Worker} from 'node:worker_threads';
import {z} from 'zod';
const point=z.tuple([z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4)]);
export const creativeGeometrySchema=z.object({
 objectName:z.string().trim().min(1).max(100),mode:z.enum(['replace','append']).default('replace'),kind:z.enum(['lathe','tube','loft']),
 points:z.array(point).min(2).max(128),segments:z.number().int().min(8).max(64).default(24),
 radius:z.number().finite().min(.005).max(1).default(.05),
 radii:z.array(z.tuple([z.number().finite().min(.005).max(2),z.number().finite().min(.005).max(2)])).min(2).max(128).optional(),
 smoothSteps:z.number().int().min(1).max(8).default(1),
 relief:z.array(z.object({center:point,spread:z.tuple([z.number().finite().min(.005).max(2),z.number().finite().min(.005).max(2),z.number().finite().min(.005).max(2)]),offset:z.tuple([z.number().finite().min(-.5).max(.5),z.number().finite().min(-.5).max(.5),z.number().finite().min(-.5).max(.5)])}).strict()).max(24).optional()
}).strict().superRefine((g,ctx)=>{
 if(g.kind==='loft'&&!g.radii)ctx.addIssue({code:z.ZodIssueCode.custom,path:['radii'],message:'放样须为每个截面提供两个半径'});
 if(g.radii&&g.radii.length!==g.points.length)ctx.addIssue({code:z.ZodIssueCode.custom,path:['radii'],message:'截面半径必须与曲线点一一对应'});
 if(g.kind==='loft'&&g.points.some((p,i)=>i>0&&p[2]<=g.points[i-1][2]))ctx.addIssue({code:z.ZodIssueCode.custom,path:['points'],message:'水平截面放样按Z严格递增；任意弯曲路径请用 tube'});
 if(g.kind==='lathe'&&(g.radii||g.smoothSteps!==1))ctx.addIssue({code:z.ZodIssueCode.custom,path:['kind'],message:'旋转体保留原始剖面，平滑放样请用 loft'});
 if(((g.points.length-1)*g.smoothSteps+1)*g.segments+2>12000)ctx.addIssue({code:z.ZodIssueCode.custom,path:['smoothSteps'],message:'曲线细分超过单物体12000顶点预算'});
});
export type CreativeGeometry=z.infer<typeof creativeGeometrySchema>;
export type BranchEvent={role:string;phase:'started'|'finished'|'failed';at:number;threadId:number};
const program = `
const {parentPort,workerData,threadId}=require('node:worker_threads');
parentPort.postMessage({phase:'started',at:Date.now(),threadId});
try {
 const meshes=workerData.geometry.map(g=>{
  const vertices=[],faces=[],n=g.segments;let previousU;
  const points=[],radii=[];
  // Hermite/Catmull-Rom interpolation is trusted numeric code, never source supplied by a model.
  // It preserves every authored knot and clamps radii to each segment's endpoints to avoid overshoot.
  const sample=(a,b,c,d,t)=>.5*((2*b)+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t*t*t);
  for(let j=0;j<g.points.length-1;j++)for(let k=0;k<g.smoothSteps;k++){
   const t=k/g.smoothSteps;
   points.push(g.points[j].map((v,axis)=>g.kind==='loft'&&axis===2?v+(g.points[j+1][axis]-v)*t:sample(g.points[Math.max(0,j-1)][axis],v,g.points[j+1][axis],g.points[Math.min(g.points.length-1,j+2)][axis],t)));
   const base=g.radii??g.points.map(()=>[g.radius,g.radius]);
   radii.push(base[j].map((v,axis)=>Math.max(Math.min(v,base[j+1][axis]),Math.min(Math.max(v,base[j+1][axis]),sample(base[Math.max(0,j-1)][axis],v,base[j+1][axis],base[Math.min(base.length-1,j+2)][axis],t)))));
  }
  points.push(g.points.at(-1));radii.push(g.radii?.at(-1)??[g.radius,g.radius]);
  for(let j=0;j<points.length;j++){
   const p=points[j],prev=points[Math.max(0,j-1)],next=points[Math.min(points.length-1,j+1)];
   let dx=next[0]-prev[0],dy=next[1]-prev[1],dz=next[2]-prev[2];
   let length=Math.hypot(dx,dy,dz);
   if(g.kind==='tube'&&length<1e-8)throw Error('Degenerate tube path');
   dx/=length||1;dy/=length||1;dz/=length||1;
   let ux,uy,uz;
   if(previousU){
    const dot=previousU[0]*dx+previousU[1]*dy+previousU[2]*dz;
    ux=previousU[0]-dot*dx;uy=previousU[1]-dot*dy;uz=previousU[2]-dot*dz;
   }else{ux=Math.abs(dz)>.9?1:0;uy=0;uz=Math.abs(dz)>.9?0:1;}
   if(Math.hypot(ux,uy,uz)<1e-8){ux=Math.abs(dz)>.9?1:0;uy=0;uz=Math.abs(dz)>.9?0:1;}
   const dot=ux*dx+uy*dy+uz*dz;ux-=dot*dx;uy-=dot*dy;uz-=dot*dz;
   const ul=Math.hypot(ux,uy,uz)||1;ux/=ul;uy/=ul;uz/=ul;
   let vx=dy*uz-dz*uy,vy=dz*ux-dx*uz,vz=dx*uy-dy*ux;
   const vl=Math.hypot(vx,vy,vz)||1;vx/=vl;vy/=vl;vz/=vl;
   previousU=[ux,uy,uz];
   for(let i=0;i<n;i++){
    const a=i/n*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
    vertices.push(g.kind==='lathe'?[p[0]*c,p[0]*s,p[2]]:g.kind==='loft'?
      [p[0]+radii[j][0]*c,p[1]+radii[j][1]*s,p[2]]:
      [p[0]+radii[j][0]*c*ux+radii[j][1]*s*vx,p[1]+radii[j][0]*c*uy+radii[j][1]*s*vy,p[2]+radii[j][0]*c*uz+radii[j][1]*s*vz]);
   }
  }
  for(let j=0;j<points.length-1;j++)for(let i=0;i<n;i++){
   const k=(i+1)%n;faces.push([j*n+i,j*n+k,(j+1)*n+k,(j+1)*n+i]);
  }
  // Closed ends use individual triangles, compatible with the existing mesh contract.
  vertices.push(g.kind==='lathe'?[0,0,points[0][2]]:points[0]);
  const bottom=vertices.length-1;
  vertices.push(g.kind==='lathe'?[0,0,points.at(-1)[2]]:points.at(-1));
  const top=vertices.length-1,last=(points.length-1)*n;
  for(let i=0;i<n;i++){const k=(i+1)%n;faces.push([bottom,k,i],[top,last+i,last+k]);}
  for(const p of vertices){
   const base=p.slice(),delta=[0,0,0];
   for(const feature of g.relief??[]){const weight=Math.exp(-base.reduce((d,v,a)=>d+((v-feature.center[a])/feature.spread[a])**2,0));for(let a=0;a<3;a++)delta[a]+=feature.offset[a]*weight;}
   for(let a=0;a<3;a++)p[a]+=delta[a];
  }
  if(vertices.some(p=>p.some(v=>!Number.isFinite(v)||Math.abs(v)>4)))throw Error('Geometry outside mesh budget');
  return {objectName:g.objectName,mode:g.mode,mesh:{vertices,faces}};
 });
 parentPort.postMessage({phase:'finished',at:Date.now(),threadId,meshes});
}catch{parentPort.postMessage({phase:'failed',at:Date.now(),threadId});}
`;
/** Fixed trusted worker program. Inputs are bounded numeric geometry, never executable source. */
export async function produceCreativeBranches<T extends {role:string;geometry:CreativeGeometry[]}>(jobs:T[],options:{
 signal:AbortSignal;concurrency?:number;onEvent(event:BranchEvent):Promise<void>;
 onResult(job:T,meshes:Array<{objectName:string;mode?:'replace'|'append';mesh:{vertices:number[][];faces:number[][]}}> ):Promise<void>;
}){
 let cursor=0;
 const errors:string[]=[];
 const exits:Promise<void>[]=[];
 async function consume(){
  for(;;){
   options.signal.throwIfAborted();
   const job=jobs[cursor++];if(!job)return;
   try{
    const result=await new Promise<Array<{objectName:string;mode?:'replace'|'append';mesh:{vertices:number[][];faces:number[][]}}>>((resolve,reject)=>{
     const worker=new Worker(program,{eval:true,workerData:{geometry:job.geometry},resourceLimits:{maxOldGenerationSizeMb:64}});
     exits.push(new Promise<void>(resolve=>worker.once('exit',()=>resolve())));
     let done=false,serial=Promise.resolve();
     const stop=()=>{void worker.terminate();reject(options.signal.reason??Error('Cancelled'));};
     options.signal.addEventListener('abort',stop,{once:true});
     worker.on('message',value=>{
      serial=serial.then(async()=>{
       await options.onEvent({role:job.role,phase:value.phase,at:value.at,threadId:value.threadId});
       if(value.phase==='finished'){done=true;resolve(value.meshes);}
       else if(value.phase==='failed'){done=true;reject(Error('CREATIVE_GEOMETRY_FAILED'));}
      }).catch(reject);
     });
     worker.on('error',reject);
     worker.on('exit',()=>{
      options.signal.removeEventListener('abort',stop);
      void serial.then(()=>{if(!done)reject(Error('CREATIVE_WORKER_EXITED'));});
     });
     if(options.signal.aborted)stop();
    });
    options.signal.throwIfAborted();await options.onResult(job,result);
   }catch(error){if(options.signal.aborted)throw error;errors.push(job.role);}
  }
 }
 try{await Promise.all(Array.from({length:Math.min(jobs.length,Math.max(1,Math.min(2,options.concurrency??2)))},consume));}
 finally{await Promise.allSettled(exits);}
 return {failedRoles:errors};
}
