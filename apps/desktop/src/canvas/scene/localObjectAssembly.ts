import {Box3, Vector3, Matrix4, Quaternion, Euler, PerspectiveCamera} from 'three';
import * as THREE from 'three';
import {createSceneGeometry} from '../../renderer/videoStudio/modeling/sceneGeometry';
import {webModelingPlanSchema, type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {bindCreativeModels} from './creativeModelAssets';
import {subjectMentions} from './modelSubjects';
import {localSceneIntent} from './localSceneIntent';
import {checkCreativeFrames} from './creativeFrameChecks';
import {localObjectRequests} from './localObjectRequests';
import {resolveObjectBindings} from './localObjectBindings';

export function objectBounds(objects:WebModelingPlan['objects']) {
  const box=new Box3();
  for(const o of objects){
    const m=new Matrix4().compose(new Vector3(...o.location),new Quaternion().setFromEuler(new Euler(...o.rotation)),new Vector3(...o.scale));
    if(o.mesh){for(const point of o.mesh.vertices)box.expandByPoint(new Vector3(...point).applyMatrix4(m));}
    else {
     const geometry=createSceneGeometry(THREE,o.shape),positions=geometry.getAttribute('position');
     try{for(let i=0;i<positions.count;i++)box.expandByPoint(new Vector3(positions.getX(i),positions.getY(i),positions.getZ(i)).applyMatrix4(m));}finally{geometry.dispose();}
    }
  }
  return box;
}
/** Per-noun local search + bounded modeling. No pre-authored scene, model calls,
 * hidden requests, or whole-scene Top1. Existing plan is never restaged. */
export async function assembleLocalObjects(request:string,base:WebModelingPlan,options:Omit<Parameters<typeof bindCreativeModels>[2],'event'>&{
 event:(objectName:string,phase:string,message:string,key?:string)=>Promise<void>;
}){
 const intent=localSceneIntent(request,base.objectBindings); // Before catalogue/network/geometry.
 const {subjects,issues}=localObjectRequests(request,intent.references,base.objectBindings);
 if(issues.length){
  for(const issue of issues)await options.event(issue.objectName,'missing',issue.message);
  throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
 }
 if(subjects.includes('person')&&/(?:坐着|坐在|躺|奔跑|行走|跳舞|\b(?:sitting|running|walking|lying|dancing)\b)/i.test(request)){
  await options.event('person','missing','本机补建目前支持站姿与整组悬浮/旋转，不支持该肢体动作；请使用获准的角色规划或先明确姿态，未替换为站姿。');throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
 }
 const bound=resolveObjectBindings(request,base,intent);
 let next=structuredClone(base);
 const empty=next.objects.length===0;
 const matching=(kind:typeof subjects[number],plan=next)=>plan.objects.filter(o=>bound.selection.get(kind)?.memberNames.includes(o.name));
 const clarify=():never=>{throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');};
 for(const kind of subjects){
  const existing=matching(kind,base),edit=intent.controls.has(kind)||intent.spatial?.subject===kind;


  if(edit&&bound.created.get(kind)!==bound.selection.get(kind)&&existing.length){
   if(existing.some(o=>o.locked)||new Set(existing.map(o=>o.bodyGroup??o.name)).size!==1||base.objectMotions?.some(m=>existing.some(o=>o.bodyGroup===m.bodyGroup)))clarify();
   const selected=new Set(existing.map(o=>o.name));
   if(base.objects.some(o=>o.bodyGroup&&existing.some(e=>e.bodyGroup===o.bodyGroup)&&!selected.has(o.name)))clarify();
   const control=intent.controls.get(kind);
   if(control?.height==='keep'&&control.floating&&objectBounds(existing).min.z<=(base.physics?.groundZ??0)+1e-9)clarify();
  }
 }
 if(intent.spatial){const anchors=matching(intent.spatial.anchor,base);if(new Set(anchors.map(o=>o.bodyGroup??o.name)).size>1)clarify();}
 const targets=new Map<typeof subjects[number],typeof next.objects>();
 const ordered=[...new Set(subjects)];
 if(intent.spatial){const a=ordered.indexOf(intent.spatial.anchor),b=ordered.indexOf(intent.spatial.subject);if(a>b){ordered.splice(a,1);ordered.splice(b,0,intent.spatial.anchor);}}
 for(const kind of ordered){
  const forceAdd=bound.created.get(kind)===bound.selection.get(kind),retained=matching(kind);
  if(retained.length&&!forceAdd){targets.set(kind,retained);await options.event(kind,'retained','Existing object retained; only explicit scoped edits may change it.');continue;}
  let n=1;while(next.objects.some(o=>o.bodyGroup===`subject-${kind}-${n}`||o.name.startsWith(`subject-${kind}-${n}-`)))n++;
  const prefix=`subject-${kind}-${n}`;
  const built=await bindCreativeModels(webModelingPlanSchema.parse({version:1,objects:[]}),[{objectName:prefix,keywords:[kind],location:[0,0,0],scale:1}],{
   ...options,event:(phase,message,key)=>options.event(kind,phase,message,key)
  });
  if(next.objects.length+built.objects.length>32){
   await options.event(kind,'missing',`新增实例需要 ${built.objects.length} 个部件，现有 ${next.objects.length} 个部件，超过32对象容量；未用现有实例替代新增要求，未提交部分场景。`);
   throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
  }
  const bounds=objectBounds(built.objects),previous=objectBounds(next.objects);
  const x=previous.isEmpty()?0:previous.max.x+.32-bounds.min.x;
  const z=base.physics?.groundZ??0;
  for(const o of built.objects)o.location=[x,0,z];
  targets.set(kind,built.objects);
  next.objects.push(...built.objects);
  webModelingPlanSchema.parse(next); // Atomic final save remains in host CAS.
 }
 if(intent.spatial){
  const {subject,anchor,side}=intent.spatial,objects=targets.get(subject),anchors=targets.get(anchor);
  if(!objects?.length||!anchors?.length||objects.some(o=>o.locked)||new Set(anchors.map(o=>o.bodyGroup??o.name)).size!==1)clarify();
  const view=next.cameras?.find(c=>c.id===next.activeCameraId)??next.camera;
  const right=view?new Vector3(...view.target).sub(new Vector3(...view.position)).cross(new Vector3(0,0,1)).normalize():new Vector3(1,0,0);
  if(right.lengthSq()<.9)clarify();
  const span=(items:typeof next.objects)=>{const box=objectBounds(items);return [-1,1].flatMap(x=>[-1,1].flatMap(y=>[-1,1].map(z=>new Vector3(x<0?box.min.x:box.max.x,y<0?box.min.y:box.max.y,z<0?box.min.z:box.max.z).dot(right))));};
  const a=span(anchors!),b=span(objects!),delta=side<0?Math.min(...a)-.32-Math.max(...b):Math.max(...a)+.32-Math.min(...b);
  for(const o of objects!)o.location=new Vector3(...o.location).addScaledVector(right,delta).toArray() as [number,number,number];
 }
 for(const [kind,control]of intent.controls){
  const objects=targets.get(kind);if(!objects?.length)clarify();
  const added=!objects!.some(o=>base.objects.some(old=>old.name===o.name));
  const box=objectBounds(objects!),ground=next.physics?.groundZ??0;
  if(control.height==='float'||(added&&control.height==='keep'&&control.floating)){
   const delta=Math.max(0,ground+Math.max(.5,(box.max.z-box.min.z)*.5)-box.min.z);for(const o of objects!)o.location[2]+=delta;
  }else if(control.height==='ground'||(added&&control.height==='unspecified')){
   const delta=ground-box.min.z;for(const o of objects!)o.location[2]+=delta;
  }
  if(control.rotate){
   if(!objects![0].bodyGroup){
    let n=1;const used=new Set([...next.objects.flatMap(o=>[o.name,o.bodyGroup]),...next.objectMotions?.map(m=>m.bodyGroup)??[]]);
    while(used.has(`edit-${kind}-${n}`))n++;
    for(const o of objects!)o.bodyGroup=`edit-${kind}-${n}`;
   }
   for(const o of objects!)o.bodyType='dynamic';
   const origin=objects![0].location,prefix=objects![0].bodyGroup!;
   next.objectMotions=[...next.objectMotions??[],{bodyGroup:prefix,easing:'linear',keyframes:[{at:0,location:[...origin],rotation:[0,0,0]},{at:1,location:[...origin],rotation:[0,0,Math.PI*2]}]}];
  }
 }
 if(empty&&!base.camera&&!base.cameras?.length){
  const bounds=objectBounds(next.objects),center=bounds.getCenter(new Vector3()),size=bounds.getSize(new Vector3());
  const distance=Math.max(.6,size.z/(2*Math.tan(Math.PI/9)),size.x/(2*Math.tan(Math.PI/9)*({"16:9":16/9,"9:16":9/16,"1:1":1})[base.output?.aspectRatio??"16:9"]))*1.32;
  next.camera={position:[center.x+distance*.24,-distance,center.z+distance*.24],target:[center.x,0,center.z],fov:40};
  next.background=base.background??'#777c82';next.physics=base.physics??{gravity:[0,0,-9.81],groundZ:0};next.durationSeconds=base.durationSeconds??4;
  next.output=base.output??{aspectRatio:'16:9',resolution:'720p'};
  next.blender=base.blender??{engine:'eevee',quality:'preview',device:'cpu',worldStrength:.35,ground:true,lights:[
   {name:'SoftKey',type:'area',color:'#fff1e5',energy:650,position:[center.x-2,-3,4.5],target:[center.x,0,1],size:4},
   {name:'SoftFill',type:'area',color:'#e2edff',energy:280,position:[center.x+3,-1,3],target:[center.x,0,1],size:3},
  ]};
  next.cameras=[{id:'overview',name:'整体取景',...next.camera}];next.activeCameraId='overview';
  const person=next.objects.find(o=>o.prompt?.startsWith('local-subject:person;'));
  if(person){const [x,y,z]=person.location;next.cameras.push({id:'subject-detail',name:'人物细节（程序建模）',position:[x+.12,y-1.12,z+1.68],target:[x,y-.02,z+1.60],fov:40});}
 }
 // Objective diagnostics use actual geometry, not an invented aesthetic score.
 // Bounding boxes can flag possible occlusion, never prove pixel visibility.
 const groups=new Map<string,WebModelingPlan['objects']>();
 for(const o of next.objects.filter(o=>!o.hidden)){const key=o.bodyGroup??o.name;groups.set(key,[...groups.get(key)??[],o]);}
 const view=next.cameras?.find(c=>c.id===next.activeCameraId)??next.camera;
 const camera=new PerspectiveCamera(view?.fov??40,({"16:9":16/9,"9:16":9/16,"1:1":1})[next.output?.aspectRatio??"16:9"],.1,1000);
 const frames=checkCreativeFrames(next);
 if(view){camera.up.set(0,0,1);camera.position.set(...view.position);camera.lookAt(new Vector3(...view.target));camera.updateMatrixWorld(true);}
 const measured=[...groups].map(([key,objects])=>{
  const box=objectBounds(objects),points=[...[-1,1].flatMap(x=>[-1,1].flatMap(y=>[-1,1].map(z=>new Vector3(x<0?box.min.x:box.max.x,y<0?box.min.y:box.max.y,z<0?box.min.z:box.max.z).project(camera))))];
  return{key,box,screen:{minX:Math.min(...points.map(p=>p.x)),maxX:Math.max(...points.map(p=>p.x)),minY:Math.min(...points.map(p=>p.y)),maxY:Math.max(...points.map(p=>p.y))},out:points.some(p=>Math.abs(p.x)>1||Math.abs(p.y)>1||Math.abs(p.z)>1)};
 });
 for(const [i,m]of measured.entries()){
  const added=!base.objects.some(o=>(o.bodyGroup??o.name)===m.key);
  if(!added)continue;
  const matchingIssues=frames.issues.filter(issue=>issue.frame===frames.frames[0]&&next.objects.some(o=>o.name===issue.objectName&&(o.bodyGroup??o.name)===m.key));
  const framing=matchingIssues.some(i=>i.code==='outside_camera')?'镜头外':matchingIssues.length?'可能裁切':'包围框完整入画';
  await options.event(m.key,'geometry-check',`实际包围盒：底部 Z=${m.box.min.z.toFixed(5)}，高度 ${(m.box.max.z-m.box.min.z).toFixed(5)}m；${intent.controls.get(ordered.find(k=>targets.get(k)?.some(o=>(o.bodyGroup??o.name)===m.key))!)?.floating?'明确悬浮，不自动贴地':`以 Z=${next.physics?.groundZ??0} 为摆放基准`}。${framing}；非像素或审美判断。`);
  for(const other of measured.slice(0,i)){
   const overlap=m.box.clone().intersect(other.box),s=m.screen,t=other.screen;
   if(!overlap.isEmpty()&&overlap.getSize(new Vector3()).toArray().every(n=>n>1e-6))await options.event(m.key,'intersection-warning','与 '+other.key+' 的空间包围框交叠，需人工确认穿插。');
   if(Math.min(s.maxX,t.maxX)-Math.max(s.minX,t.minX)>.02&&Math.min(s.maxY,t.maxY)-Math.max(s.minY,t.minY)>.02)await options.event(m.key,'occlusion-warning','与 '+other.key+' 的屏幕包围框重叠；可能遮挡，需真实帧审阅，不代表已经穿插。');
  }
 }
 return webModelingPlanSchema.parse(bound.finish(next,targets));
}
