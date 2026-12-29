import * as THREE from 'three';
import {z} from 'zod';
import {webModelingPlanSchema,type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
const id=z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,48}$/);
const vector=z.tuple([z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4),z.number().finite().min(-4).max(4)]);
export const creativeRigSchema=z.object({
 joints:z.array(z.object({id,parent:id.optional(),pivot:vector,rotation:vector.default([0,0,0]),
  keys:z.array(z.object({at:z.number().min(0).max(1),rotation:vector}).strict()).min(2).max(16)
 }).strict()).min(1).max(16),
 bindings:z.array(z.object({objectName:z.string().min(1).max(100),jointId:id}).strict()).min(1).max(16)
}).strict().superRefine((rig,ctx)=>{
 const joints=new Map(rig.joints.map(j=>[j.id,j]));
 if(joints.size!==rig.joints.length)ctx.addIssue({code:'custom',message:'Duplicate joints'});
 for(const joint of rig.joints){
  const seen=new Set([joint.id]);let parent=joint.parent;
  while(parent){if(seen.has(parent)||!joints.has(parent)){ctx.addIssue({code:'custom',message:'Invalid joint hierarchy'});break;}
   seen.add(parent);parent=joints.get(parent)?.parent;}
  if(joint.keys[0].at!==0||joint.keys.at(-1)!.at!==1||joint.keys.some((k,i)=>i&&k.at<=joint.keys[i-1].at))
   ctx.addIssue({code:'custom',message:'Joint keys must cover ordered 0..1'});
 }
 if(new Set(rig.bindings.map(b=>b.objectName)).size!==rig.bindings.length||rig.bindings.some(b=>!joints.has(b.jointId)))
  ctx.addIssue({code:'custom',message:'Invalid joint bindings'});
});
export type CreativeRig=z.infer<typeof creativeRigSchema>;
/** Bake a declarative hierarchy into the existing shared Three/Blender motion format.
 * Rest-world inverse binding preserves authored placement, including floating objects.
 * These are rigid parts, not skin weights or an automatic anatomical rig.
 */
export function bakeCreativeRig(input:WebModelingPlan,raw:CreativeRig):WebModelingPlan {
 const plan=webModelingPlanSchema.parse(input),rig=creativeRigSchema.parse(raw);
 const joints=new Map(rig.joints.map(j=>[j.id,j]));
 function world(id:string,at:number):THREE.Matrix4{
  const j=joints.get(id)!;
  const right=Math.max(1,j.keys.findIndex(k=>k.at>=at)),a=j.keys[right-1],b=j.keys[right];
  const u=Math.max(0,Math.min(1,(at-a.at)/(b.at-a.at)));
  const angles=a.rotation.map((v,i)=>j.rotation[i]+v+(b.rotation[i]-v)*u);
  const matrix=new THREE.Matrix4().compose(new THREE.Vector3(...j.pivot),
   new THREE.Quaternion().setFromEuler(new THREE.Euler(angles[0],angles[1],angles[2],'XYZ')),new THREE.Vector3(1,1,1));
  return j.parent?world(j.parent,at).multiply(matrix):matrix;
 }
 const motions=plan.objectMotions??[];
 for(const [index,binding] of rig.bindings.entries()){
  const object=plan.objects.find(o=>o.name===binding.objectName);
  if(!object||object.locked||object.bodyGroup)throw Error('NODE_AGENT_TASK_RIG_BINDING_CONFLICT');
  let hash=2166136261;for(const ch of binding.objectName)hash=Math.imul(hash^ch.codePointAt(0)!,16777619);
  const group='creative_joint_'+(hash>>>0).toString(16)+'_'+index;
  if(plan.objects.some(o=>o.bodyGroup===group))throw Error('NODE_AGENT_TASK_RIG_BINDING_CONFLICT');
  object.bodyGroup=group;object.bodyType='dynamic';
  const inverse=world(binding.jointId,0).invert();
  let last:number[]|undefined;
  const keyframes=Array.from({length:16},(_,frame)=>{
   const at=frame/15,delta=world(binding.jointId,at).multiply(inverse);
   const position=new THREE.Vector3(...object.location).applyMatrix4(delta).toArray() as [number,number,number];
   const rotation=new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromRotationMatrix(delta),'XYZ').toArray().slice(0,3) as number[];
   if(last)for(let axis=0;axis<3;axis++){
    while(rotation[axis]-last[axis]>Math.PI)rotation[axis]-=Math.PI*2;
    while(rotation[axis]-last[axis]<-Math.PI)rotation[axis]+=Math.PI*2;
   }
   last=rotation;
   return {at,location:position,rotation:rotation as [number,number,number]};
  });
  motions.push({bodyGroup:group,easing:'linear',keyframes});
 }
 return webModelingPlanSchema.parse({...plan,objectMotions:motions});
}
