import {expect,it} from 'vitest';
import * as THREE from 'three';
import {webModelingPlanSchema} from '@jarvis/runtime/videoStudio/browser';
import {creativeRigSchema,bakeCreativeRig} from '../canvas/scene/creativeRig';
import {checkCreativeFrames} from '../canvas/scene/creativeFrameChecks';
const plan=()=>webModelingPlanSchema.parse({version:1,camera:{position:[0,-8,3],target:[0,0,3],fov:40},
 objects:[{name:'hand',shape:'cube',location:[2,0,3],rotation:[.2,-.1,.3],scale:[.25,.1,.1]}]});
const rig=()=>creativeRigSchema.parse({joints:[
 {id:'shoulder',pivot:[0,0,3],keys:[{at:0,rotation:[0,0,0]},{at:1,rotation:[0,0,Math.PI/2]}]},
 {id:'elbow',parent:'shoulder',pivot:[1,0,0],keys:[{at:0,rotation:[0,0,0]},{at:1,rotation:[0,0,Math.PI/2]}]}
],bindings:[{objectName:'hand',jointId:'elbow'}]});
it('composes the parent and child joints, preserves the floating rest pose and local orientation',()=>{
 const original=plan(),baked=bakeCreativeRig(original,rig()),motion=baked.objectMotions![0];
 expect(original.objects[0].bodyGroup).toBeUndefined();
 expect(motion.keyframes[0].location).toEqual([2,0,3]);
 const last=motion.keyframes.at(-1)!;
 expect(last.location[0]).toBeCloseTo(-1);expect(last.location[1]).toBeCloseTo(1);expect(last.location[2]).toBeCloseTo(3);
 const actual=new THREE.Quaternion().setFromEuler(new THREE.Euler(...last.rotation!,'XYZ'))
 .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...original.objects[0].rotation,'XYZ')));
 const expected=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),Math.PI)
 .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(.2,-.1,.3,'XYZ')));
 expect(Math.abs(actual.dot(expected))).toBeCloseTo(1);
 expect(motion.keyframes).toHaveLength(16);
});
it('rejects cyclic joints, missing members and binding a locked or already animated object',()=>{
 const raw=rig();raw.joints[0].parent='elbow';expect(()=>creativeRigSchema.parse(raw)).toThrow();
 const locked=plan();locked.objects[0].locked=true;expect(()=>bakeCreativeRig(locked,rig())).toThrow();
 const missing=rig();missing.bindings[0].objectName='missing';expect(()=>bakeCreativeRig(plan(),missing)).toThrow();
 const animated=plan();animated.objects[0].bodyGroup='existing';expect(()=>bakeCreativeRig(animated,rig())).toThrow();
});
it('reports exact objects and frames outside the camera without enforcing ground or claiming image review',()=>{
 const p=plan();p.objects.push({...p.objects[0],name:'outside',location:[19,19,3]});
 p.objects.push({...p.objects[0],name:'hidden',hidden:true,location:[19,19,3]});
 const result=checkCreativeFrames(p);
 expect(result.imageReviewed).toBe(false);expect(result.occlusionChecked).toBe(false);
 expect(result.issues.filter(i=>i.objectName==='outside')).toHaveLength(3);
 expect(result.issues.some(i=>i.objectName==='hidden')).toBe(false);
 expect(p.objects[0].location[2]).toBe(3);
 console.log('OBJECTIVE PROJECTION',JSON.stringify(result));
});
