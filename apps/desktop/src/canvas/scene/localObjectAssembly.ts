import {Box3, Vector3, Matrix4, Quaternion, Euler, PerspectiveCamera} from 'three';
import {webModelingPlanSchema, type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {bindCreativeModels} from './creativeModelAssets';
import {subjectMentions} from './modelSubjects';
import {modelMotionIntent} from './modelMotionIntent';
import {localObjectRequests} from './localObjectRequests';

export function objectBounds(objects:WebModelingPlan['objects']) {
  const box=new Box3();
  for(const o of objects){
    const m=new Matrix4().compose(new Vector3(...o.location),new Quaternion().setFromEuler(new Euler(...o.rotation)),new Vector3(...o.scale));
    const points=o.mesh?.vertices??[-1,1].flatMap(x=>[-1,1].flatMap(y=>[-1,1].map(z=>[x,y,z])));
    for(const point of points)box.expandByPoint(new Vector3(...point as [number,number,number]).applyMatrix4(m));
  }
  return box;
}
/** Per-noun local search + bounded modeling. No pre-authored scene, model calls,
 * hidden requests, or whole-scene Top1. Existing plan is never restaged. */
export async function assembleLocalObjects(request:string,base:WebModelingPlan,options:Omit<Parameters<typeof bindCreativeModels>[2],'event'>&{
 event:(objectName:string,phase:string,message:string,key?:string)=>Promise<void>;
}){
 const intent=modelMotionIntent(request); // Before catalogue/network/geometry.
 const {subjects,issues}=localObjectRequests(request);
 if(issues.length){
  for(const issue of issues)await options.event(issue.objectName,'missing',issue.message);
  throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
 }
 if(subjects.includes('person')&&/(?:坐着|坐在|躺|奔跑|行走|跳舞|\b(?:sitting|running|walking|lying|dancing)\b)/i.test(request)){
  await options.event('person','missing','本机补建目前支持站姿与整组悬浮/旋转，不支持该肢体动作；请使用获准的角色规划或先明确姿态，未替换为站姿。');throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');
 }
 let next=structuredClone(base);
 const empty=next.objects.length===0;
 for(const kind of subjects){
  const forceAdd=request.split(/[,，;；。]/).some(clause=>subjectMentions(clause).includes(kind)&&/(?:增加|添加|再添|再加|另加|新增|追加|再放|另(?:外)?一?(?:个|位|名|只|把|张|盏|棵|台|件|座|尊|条)|\b(?:another|add|append|additional)\b)/i.test(clause));
  const retained=next.objects.filter(o=>o.prompt?.startsWith('cc0-subject:'+kind+';')||o.prompt?.startsWith('local-subject:'+kind+';'));
  if(retained.length&&!forceAdd){await options.event(kind,'retained','保留现有 '+kind+'：'+retained.length+' 个部件，位置、锁定与材质不变');continue;}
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
  const z=intent.floating?Math.max(.5,(bounds.max.z-bounds.min.z)*.5):0;
  for(const o of built.objects){o.location=[x,0,z];if(intent.rotate)o.bodyType='dynamic';}
  next.objects.push(...built.objects);
  if(intent.rotate)next.objectMotions=[...next.objectMotions??[],{bodyGroup:prefix,easing:'linear',keyframes:[{at:0,location:[x,0,z],rotation:[0,0,0]},{at:1,location:[x,0,z],rotation:[0,0,Math.PI*2]}]}];
  next=webModelingPlanSchema.parse(next); // Atomic final save remains in host CAS.
 }
 if(empty){
  const bounds=objectBounds(next.objects),center=bounds.getCenter(new Vector3()),size=bounds.getSize(new Vector3());
  const distance=Math.max(.6,size.z/(2*Math.tan(Math.PI/9)),size.x/(2*Math.tan(Math.PI/9)*16/9))*1.32;
  next.camera={position:[center.x+distance*.24,-distance,center.z+distance*.24],target:[center.x,0,center.z],fov:40};
  next.background='#777c82';next.physics={gravity:[0,0,-9.81],groundZ:0};next.durationSeconds=4;
  next.output={aspectRatio:'16:9',resolution:'720p'};
  next.blender={engine:'eevee',quality:'preview',device:'cpu',worldStrength:.35,ground:!intent.floating,lights:[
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
 const camera=new PerspectiveCamera(next.camera?.fov??40,16/9,.01,200);
 if(next.camera){camera.up.set(0,0,1);camera.position.set(...next.camera.position);camera.lookAt(new Vector3(...next.camera.target));camera.updateMatrixWorld(true);}
 const measured=[...groups].map(([key,objects])=>{
  const box=objectBounds(objects),points=[...[-1,1].flatMap(x=>[-1,1].flatMap(y=>[-1,1].map(z=>new Vector3(x<0?box.min.x:box.max.x,y<0?box.min.y:box.max.y,z<0?box.min.z:box.max.z).project(camera))))];
  return{key,box,screen:{minX:Math.min(...points.map(p=>p.x)),maxX:Math.max(...points.map(p=>p.x)),minY:Math.min(...points.map(p=>p.y)),maxY:Math.max(...points.map(p=>p.y))},out:points.some(p=>Math.abs(p.x)>1||Math.abs(p.y)>1||Math.abs(p.z)>1)};
 });
 for(const [i,m]of measured.entries()){
  const added=!base.objects.some(o=>(o.bodyGroup??o.name)===m.key);
  if(!added)continue;
  await options.event(m.key,'geometry-check',`实际包围盒：底部 Z=${m.box.min.z.toFixed(5)}，高度 ${(m.box.max.z-m.box.min.z).toFixed(5)}m；${intent.floating?'明确悬浮，不自动贴地':'以 Z=0 为摆放基准'}。${m.out?'取景框存在裁切风险':'包围框完整入画'}；非像素或审美判断。`);
  for(const other of measured.slice(0,i)){
   const overlap=m.box.clone().intersect(other.box),s=m.screen,t=other.screen;
   if(!overlap.isEmpty()&&overlap.getSize(new Vector3()).toArray().every(n=>n>1e-6))await options.event(m.key,'intersection-warning','与 '+other.key+' 的空间包围框交叠，需人工确认穿插。');
   if(Math.min(s.maxX,t.maxX)-Math.max(s.minX,t.minX)>.02&&Math.min(s.maxY,t.maxY)-Math.max(s.minY,t.minY)>.02)await options.event(m.key,'occlusion-warning','与 '+other.key+' 的屏幕包围框重叠；可能遮挡，需真实帧审阅，不代表已经穿插。');
  }
 }
 return webModelingPlanSchema.parse(next);
}
