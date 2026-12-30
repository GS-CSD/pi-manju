import type {WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
type Mesh=NonNullable<WebModelingPlan['objects'][number]['mesh']>;

/** Front (-Y) intersection on the actual triangulated numeric surface. Inputs
 * must share local coordinates; no approximate ellipsoid or rounded position. */
export function surfaceFrontY(surface:Mesh,x:number,z:number){
 let y=Infinity;
 for(const face of surface.faces)for(let i=1;i<face.length-1;i++){
  const a=surface.vertices[face[0]],b=surface.vertices[face[i]],c=surface.vertices[face[i+1]];
  const d=(b[2]-c[2])*(a[0]-c[0])+(c[0]-b[0])*(a[2]-c[2]);
  if(Math.abs(d)<1e-12)continue;
  const u=((b[2]-c[2])*(x-c[0])+(c[0]-b[0])*(z-c[2]))/d;
  const v=((c[2]-a[2])*(x-c[0])+(a[0]-c[0])*(z-c[2]))/d,w=1-u-v;
  if(Math.min(u,v,w)>=-1e-9)y=Math.min(y,u*a[1]+v*b[1]+w*c[1]);
 }
 if(!Number.isFinite(y))throw Error('NODE_AGENT_TASK_LOCAL_MODEL_SURFACE_MISSING');
 return y;
}
/** Seat a closed trusted-worker tube in a surface: rear rings penetrate by a
 * bounded amount, front rings form shallow relief. Keeps topology/editability;
 * intersecting parts are not claimed to be a watertight boolean union. */
export function seatTubeOnSurface(surface:Mesh,feature:Mesh,segments:number,embed=.0012,relief=.0018):Mesh{
 if(!Number.isInteger(segments)||segments<8||(feature.vertices.length-2)%segments!==0)throw Error('NODE_AGENT_TASK_LOCAL_MODEL_ATTACHMENT_INVALID');
 const result=structuredClone(feature),rings=(feature.vertices.length-2)/segments;
 for(let ring=0;ring<rings;ring++){
  const start=ring*segments,points=feature.vertices.slice(start,start+segments),min=Math.min(...points.map(p=>p[1])),max=Math.max(...points.map(p=>p[1]));
  for(let j=0;j<segments;j++){
   const p=result.vertices[start+j],fraction=max-min>1e-12?(max-feature.vertices[start+j][1])/(max-min):.5;
   p[1]=surfaceFrontY(surface,p[0],p[2])+embed-(embed+relief)*fraction;
  }
 }
 for(const index of [feature.vertices.length-2,feature.vertices.length-1]){
  const p=result.vertices[index];p[1]=surfaceFrontY(surface,p[0],p[2])+(embed-relief)/2;
 }
 return result;
}
