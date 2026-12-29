import * as THREE from 'three';
import {sampleWebSceneObjectMotion,sampleWebSceneCameraPath,webModelingPlanSchema,type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {createSceneGeometry} from '../../renderer/videoStudio/modeling/sceneGeometry';
export type CreativeFrameChecks={source:'geometry-projection';imageReviewed:false;occlusionChecked:false;
 frames:number[];issues:Array<{objectName:string;frame:number;code:'outside_camera'|'partially_outside_camera'}>};
export function checkCreativeFrames(input:WebModelingPlan):CreativeFrameChecks{
 const plan=webModelingPlanSchema.parse(input),duration=plan.durationSeconds??4,count=duration*24;
 const frames=[1,Math.round((count+1)/2),count],issues:CreativeFrameChecks['issues']=[];
 function transform(item:WebModelingPlan['objects'][number],time:number){
  const position=new THREE.Vector3(...item.location),q=new THREE.Quaternion().setFromEuler(new THREE.Euler(...item.rotation,'XYZ'));
  const motion=plan.objectMotions?.find(m=>m.bodyGroup===item.bodyGroup);
  if(motion){
   const origin=plan.objects.find(o=>o.bodyGroup===item.bodyGroup)!.location;
   const pose=sampleWebSceneObjectMotion(motion,time,duration);
   const group=new THREE.Quaternion().setFromEuler(new THREE.Euler(...(pose.rotation??[0,0,0]),'XYZ'));
   position.sub(new THREE.Vector3(...origin)).applyQuaternion(group).add(new THREE.Vector3(...pose.location));q.premultiply(group);
  }
  return new THREE.Matrix4().compose(position,q,new THREE.Vector3(...item.scale));
 }
 const active=plan.cameras?.find(c=>c.id===plan.activeCameraId);
 const initial=active??plan.camera??{position:[0,-10,4] as [number,number,number],target:[0,0,0] as [number,number,number],fov:40};
 for(const frame of frames){
  const time=(frame-1)/(count-1)*duration,view=sampleWebSceneCameraPath(initial,active?.motion,time,duration);
  const subject=active?.motion?.follow&&plan.objects[active.motion.follow.objectIndex];
  if(subject){
   const position=new THREE.Vector3().setFromMatrixPosition(transform(subject,time));
   const delta=position.sub(new THREE.Vector3(...subject.location));
   view.position=new THREE.Vector3(...view.position).add(delta).toArray() as [number,number,number];
   view.target=new THREE.Vector3(...view.target).add(delta).toArray() as [number,number,number];
  }
  const aspect=({'16:9':16/9,'9:16':9/16,'1:1':1})[plan.output?.aspectRatio??'16:9'];
  const camera=new THREE.PerspectiveCamera(view.fov??40,aspect,.1,1000);
  camera.up.set(0,0,1);camera.position.set(...view.position);camera.lookAt(new THREE.Vector3(...view.target));camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  for(const item of plan.objects.filter(o=>!o.hidden)){
   const geometry=createSceneGeometry(THREE,item.shape,item.mesh);
   try{
    geometry.computeBoundingBox();
    const box=geometry.boundingBox!.clone().applyMatrix4(transform(item,time));
    const corners=Array.from({length:8},(_,i)=>new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z));
    if(!frustum.intersectsBox(box))issues.push({objectName:item.name,frame,code:'outside_camera'});
    else if(corners.some(p=>!frustum.containsPoint(p)))issues.push({objectName:item.name,frame,code:'partially_outside_camera'});
   }finally{geometry.dispose()}
  }
 }
 return {source:'geometry-projection',imageReviewed:false,occlusionChecked:false,frames,issues};
}
