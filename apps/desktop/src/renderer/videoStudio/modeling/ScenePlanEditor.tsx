import type { SceneReviewCapture } from '../../../canvas/scene/sceneReviewTypes';
import { useSceneReviewTrigger } from './useSceneReviewTrigger';
import { defaultSceneOutput, fitSceneOutput, sceneOutputSize, type SceneOutput } from './sceneOutput';
import { createSceneImpulseEvents } from './sceneImpulseEvents';
import { SceneCameraPanel } from './SceneCameraPanel';
import { SceneCameraMotionPanel } from './SceneCameraMotionPanel';
import { activeCameraMotion, addCameraWaypoint, cameraEndpointView, enableCameraMotion, removeCameraWaypoint, removeCameraFollowSubject, sampleSceneCameraMotion, setCameraFollowSubject, setCameraWaypointTime, updateCameraEndpoint, type CameraEndpoint } from './sceneCameraMotion';
import { SceneObjectTree } from './SceneObjectTree';
import { SceneInspector } from './SceneInspector';
import { Play, Pause, RotateCcw, Camera, ScanEye, Download, Square } from 'lucide-react';
import { canManipulateSceneObject, copySceneObjects, sceneCopyProblem } from './sceneObjects';
import { addSceneCamera, readSceneCameraRig, removeSceneCamera, sceneCameraFields, sceneCamerasMatch, selectSceneCamera, presetSceneCamera, type SceneCamera, type SceneCameraRig } from './sceneCameras';
import './scenePlanEditor.css';
import{loadPhysicsRuntime}from'./physicsRuntime';
import{recordSceneMp4,sceneMp4Mime}from'./recordSceneMp4';
import{useEffect,useId,useRef,useState,type ReactNode}from'react';import{sampleWebSceneObjectMotion,sceneReviewPlanKey,webModelingPlanSchema,WEB_SCENE_MAX_SCALE,type WebModelingPlan,type StudioNode,type VisualConsistencyCard}from'@jarvis/runtime/videoStudio/browser';
type SceneViewport = { getCamera(): SceneCamera; getPlanKey(): string; getScreenshot(): string; applyCamera(view: SceneCamera): void; startPlayback(): void; stopPlayback(): void; finishPlayback(): void; resize(): void };
type ObjectPlan=WebModelingPlan['objects'][number];
const labels={sphere:'球体',cube:'方块',cylinder:'圆柱',cone:'圆锥',torus:'圆环',apple:'苹果'};
const MAX_REVIEW_DATA_URL_LENGTH = 400_000;

/** Render the current WebGL state and produce a bounded JPEG for visual review. */
export function captureSceneScreenshot(renderer: { domElement: HTMLCanvasElement; render(scene: unknown, camera: unknown): void }, scene: unknown, camera: unknown): string {
 renderer.render(scene, camera);
 const source = renderer.domElement;
 const sourceWidth = Math.max(1, source.width || source.clientWidth || 1);
 const sourceHeight = Math.max(1, source.height || source.clientHeight || 1);
 let scale = Math.min(1, 1024 / Math.max(sourceWidth, sourceHeight));
 for (let attempt = 0; attempt < 6; attempt += 1) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sourceWidth * scale));
  canvas.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw Error('无法创建截图压缩画布');
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.72, 0.62, 0.52, 0.44]) {
   const dataUrl = canvas.toDataURL('image/jpeg', quality);
   if (dataUrl.length <= MAX_REVIEW_DATA_URL_LENGTH) return dataUrl;
  }
  scale *= 0.8;
 }
 throw Error('建模截图压缩后仍超过 400KB，请降低场景输出尺寸后重试。');
}
export function canPreviewScene(input:{disabled:boolean;recording:boolean;dirty:boolean;viewportReady:boolean;visibleObjectCount:number;parsed:boolean}):boolean{
 return !input.disabled&&!input.recording&&input.viewportReady&&input.visibleObjectCount>0&&input.parsed;
}
type BlenderSceneRenderResult = { id: string; projectId: string; nodeId: string; engine: 'blender'; uri: string; filePath: string; durationSeconds: number; mimeType: 'video/mp4'; createdAt: string };
export function buildCharacterObjectPrompt(object:ObjectPlan,card:VisualConsistencyCard):string{return[`角色：${card.label}`,`角色设定：${card.description}`,card.visualAnchors.length?`视觉锚点：${card.visualAnchors.join('、')}`:undefined,`场景对象：${object.name}（${object.shape}）`].filter(Boolean).join('\n')}
export function ScenePlanEditor({node,enginePicker,exportBlocked=false,versionPanel,previewOnly=false,projectId,disabled,onSave,onVideo,onBlenderVideo,onVisualReview,onMultiModalReview,reviewTrigger=0,reviewRound=0,reviewModelName,reviewDisabled=false,reviewActive=false,reviewMessage,onStopReview,referencePanel,reviewHistory,characterCards=[],engine='three',engineNotice}:{node:StudioNode;enginePicker?:(locked:boolean)=>ReactNode;exportBlocked?:boolean;versionPanel?:(blocked:boolean,active:boolean)=>ReactNode;previewOnly?:boolean;projectId?:string;disabled:boolean;onSave(plan:WebModelingPlan):void;onVideo?(blob:Blob):Promise<void>;onBlenderVideo?(input:{projectId:string;nodeId:string;plan:WebModelingPlan}):Promise<BlenderSceneRenderResult>;onVisualReview?(imageDataUrl:string):Promise<void>;onMultiModalReview?(imageDataUrl:string,options?:{continuous?:boolean;capture?:SceneReviewCapture}):Promise<void>;reviewTrigger?:number;reviewRound?:number;reviewModelName?:string;reviewDisabled?:boolean;reviewActive?:boolean;reviewMessage?:string;onStopReview?():void;referencePanel?:ReactNode;reviewHistory?:ReactNode;characterCards?:VisualConsistencyCard[];engine?:'blender'|'three';engineNotice?:string}){
 const [simulating,setSimulating]=useState(false),[recording,setRecording]=useState(false);const simRef=useRef(false),recorderAbort=useRef<AbortController>();simRef.current=simulating;
 useEffect(()=>()=>recorderAbort.current?.abort(),[]);
 const reviewHintId=useId();
 const [mode,setMode]=useState<'translate'|'rotate'|'scale'>('translate');
 const parsed=webModelingPlanSchema.safeParse(node.params.modelingPlan);const initial:WebModelingPlan=parsed.success?parsed.data:{version:1 as const,objects:[]};const[background,setBackground]=useState(initial.background??'#20232b');const[objects,setObjects]=useState<ObjectPlan[]>(initial.objects),[selected,setSelected]=useState(0),[dirty,setDirty]=useState(false),[error,setError]=useState('');const host=useRef<HTMLDivElement>(null),sceneRef=useRef<SceneViewport>(),pickRef=useRef<(index:number)=>void>();pickRef.current=setSelected;
 const [output,setOutput]=useState<SceneOutput|undefined>(parsed.success?initial.output:defaultSceneOutput);const outputRef=useRef(output);outputRef.current=output;
 useEffect(()=>{sceneRef.current?.resize()},[output]);
 const [events,setEvents]=useState(initial.events);
 const [cameraEndpoint,setCameraEndpoint]=useState<CameraEndpoint>('start'),[duration,setDuration]=useState(initial.durationSeconds??4),[previewProgress,setPreviewProgress]=useState(0),[previewNotice,setPreviewNotice]=useState('');
 const endpointRef=useRef(cameraEndpoint);endpointRef.current=cameraEndpoint;
 const progressChanged=useRef<(time:number)=>void>(),playbackEnded=useRef<()=>void>();progressChanged.current=setPreviewProgress;
 playbackEnded.current=()=>{if(recorderAbort.current)return;simRef.current=false;setSimulating(false);sceneRef.current?.stopPlayback();setPreviewNotice('镜头预演完成，已返回编辑视角。')};
 const [cameraRig,setCameraRig]=useState(()=>readSceneCameraRig(initial)),[viewportReady,setViewportReady]=useState(false),[reviewing,setReviewing]=useState(false);
 const cameraRigRef=useRef(cameraRig);cameraRigRef.current=cameraRig;
 const orbitEnded=useRef<()=>void>();
 orbitEnded.current=()=>{
  if(disabled||simRef.current||recorderAbort.current)return;
  const view=sceneRef.current?.getCamera();
  if(view&&!sceneCamerasMatch(cameraEndpointView(cameraRigRef.current,endpointRef.current),view)){
   const next=updateCameraEndpoint(cameraRigRef.current,view,endpointRef.current);cameraRigRef.current=next;setCameraRig(next);setDirty(true);
  }
 };
 useEffect(()=>{const result=webModelingPlanSchema.safeParse(node.params.modelingPlan);const plan=result.success?result.data:{version:1 as const,objects:[]};setOutput(result.success?plan.output:defaultSceneOutput);setObjects(plan.objects);setEvents(plan.events);setDuration(plan.durationSeconds??4);setPreviewProgress(0);setPreviewNotice('');setBackground(plan.background??'#20232b');setSelected(index=>Math.min(index,Math.max(0,plan.objects.length-1)));setSimulating(false);setDirty(false);setError('');const rig=readSceneCameraRig(plan);cameraRigRef.current=rig;setCameraRig(rig);if(!activeCameraMotion(rig)||(typeof endpointRef.current==='number'&&!activeCameraMotion(rig)?.waypoints?.[endpointRef.current])){endpointRef.current='start';setCameraEndpoint('start')}},[node.params.modelingPlan]);
 function currentViewRig(){return updateCameraEndpoint(cameraRigRef.current,sceneRef.current?.getCamera()??cameraEndpointView(cameraRigRef.current,endpointRef.current),endpointRef.current)}
 function changeCameraRig(next:SceneCameraRig,endpoint:CameraEndpoint=endpointRef.current){if(disabled||simulating||recording)return;endpointRef.current=endpoint;setCameraEndpoint(endpoint);cameraRigRef.current=next;setCameraRig(next);sceneRef.current?.applyCamera(cameraEndpointView(next,endpoint));setDirty(true);setPreviewProgress(0);setPreviewNotice('');setError('')}
 function showEndpoint(endpoint:CameraEndpoint){
  if(disabled||simulating||recording)return;const rig=currentViewRig();cameraRigRef.current=rig;setCameraRig(rig);endpointRef.current=endpoint;setCameraEndpoint(endpoint);sceneRef.current?.applyCamera(cameraEndpointView(rig,endpoint));setPreviewNotice('');
 }
 function togglePlayback(){
  if(simulating){simRef.current=false;setSimulating(false);if(activeCameraMotion(cameraRigRef.current)){sceneRef.current?.stopPlayback();setPreviewNotice('已停止镜头预演，返回编辑视角。')}return}
  if(activeCameraMotion(cameraRigRef.current))sceneRef.current?.startPlayback();setPreviewProgress(0);setPreviewNotice('');simRef.current=true;setSimulating(true);
 }
 function resetPlayback(){simRef.current=false;setSimulating(false);sceneRef.current?.stopPlayback();setPreviewProgress(0);setPreviewNotice('')}
 function discardChanges(){
  const rig=readSceneCameraRig(initial);cameraRigRef.current=rig;setCameraRig(rig);endpointRef.current='start';setCameraEndpoint('start');sceneRef.current?.applyCamera(rig.camera);setDuration(initial.durationSeconds??4);setPreviewProgress(0);setPreviewNotice('');
  setOutput(parsed.success?initial.output:defaultSceneOutput);setSimulating(false);setObjects(initial.objects);setEvents(initial.events);setSelected(0);setBackground(initial.background??'#20232b');setDirty(false);setError('');
 }
 function update(next:ObjectPlan[]){if(disabled||simRef.current||recorderAbort.current)return;setObjects(next);setDirty(true)}
 function toggleObject(index:number,key:'hidden'|'locked'){
  const item=objects[index];if(!item||disabled||simRef.current||recorderAbort.current||(key==='hidden'&&item.locked))return;
  if(key==='hidden'&&!item.hidden){const rig=removeCameraFollowSubject(currentViewRig(),index,false);cameraRigRef.current=rig;setCameraRig(rig)}
  update(objects.map((object,i)=>i===index?{...object,[key]:!object[key]}:object));
 }
 function clearObjects(){if(objects.some(item=>item.locked))return;let rig=currentViewRig();for(let index=objects.length-1;index>=0;index--)rig=removeCameraFollowSubject(rig,index,true);cameraRigRef.current=rig;setCameraRig(rig);update([]);setSelected(0)}
 function duplicateObject(){
  if(disabled||simRef.current||recorderAbort.current)return;
  try{const copy=copySceneObjects(objects,selected,events);update(copy.objects);setEvents(copy.events);setSelected(copy.selected);setError('')}
  catch(error){setError(error instanceof Error?error.message:'无法复制物体')}
 }
 function deleteObject(){if(objects[selected]?.locked)return;const rig=removeCameraFollowSubject(currentViewRig(),selected,true);cameraRigRef.current=rig;setCameraRig(rig);update(objects.filter((_,index)=>index!==selected));setSelected(0)}
 useEffect(()=>{let gone=false,cleanup=()=>{};setViewportReady(false);sceneRef.current=undefined;void(async()=>{const[T,{OrbitControls},{TransformControls},R]=await Promise.all([import('three'),import('three/addons/controls/OrbitControls.js'),import('three/addons/controls/TransformControls.js'),loadPhysicsRuntime()]);if(gone||!host.current)return;const viewportPlan:WebModelingPlan={...initial,objects,background,durationSeconds:duration,output,events,...sceneCameraFields(cameraRig)};const element=host.current,renderer=new T.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));element.appendChild(renderer.domElement);const scene=new T.Scene();scene.background=new T.Color(background);const view=cameraEndpointView(cameraRigRef.current,endpointRef.current);const camera=new T.PerspectiveCamera(view.fov??40,1,.01,300);camera.position.fromArray(view.position);camera.up.set(0,0,1);const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.minDistance=.1;controls.maxDistance=30;controls.target.fromArray(view.target);controls.update();controls.addEventListener('end',()=>orbitEnded.current?.());scene.add(new T.HemisphereLight(0xffffff,0x444455,2));const light=new T.DirectionalLight(0xffffff,3);light.position.set(4,-4,8);scene.add(light);const grid=new T.GridHelper(40,40,0x667788,0x39424d);grid.rotation.x=Math.PI/2;scene.add(grid);const group=new T.Group();scene.add(group);const meshes:any[]=[];const resources:any[]=[];
 objects.forEach((o,index)=>{let geometry;if(o.shape==='cube')geometry=new T.BoxGeometry(2,2,2);else if(o.shape==='sphere'||o.shape==='apple'){geometry=new T.SphereGeometry(1,48,32);if(o.shape==='apple'){const p=geometry.attributes.position;for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),a=Math.atan2(y,x),b=1+.055*Math.cos(5*a)*z*z;p.setXYZ(i,x*b*(1+.1*z),y*b*(1+.1*z),.88*z-.14*Math.exp(-(((1-z)/.22)**2))+.06*Math.exp(-(((1+z)/.2)**2)))}geometry.computeVertexNormals()}}else if(o.shape==='cylinder'||o.shape==='cone'){geometry=o.shape==='cylinder'?new T.CylinderGeometry(1,1,2,48):new T.ConeGeometry(1,2,48);geometry.rotateX(Math.PI/2)}else geometry=new T.TorusGeometry(1,.25,16,48);const material=new T.MeshStandardMaterial({color:o.color,roughness:o.roughness,emissive:index===selected?0x222222:0});const mesh=new T.Mesh(geometry,material);mesh.position.fromArray(o.location);mesh.scale.fromArray(o.scale);mesh.rotation.set(...o.rotation);mesh.userData.index=index;mesh.visible=!o.hidden;group.add(mesh);meshes.push(mesh);resources.push(geometry,material)});
 const world=new R.World({x:viewportPlan.physics?.gravity[0]??0,y:viewportPlan.physics?.gravity[1]??0,z:viewportPlan.physics?.gravity[2]??-9.81});world.timestep=1/60;const floor=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0,0,(viewportPlan.physics?.groundZ??-2)-.15));world.createCollider(R.ColliderDesc.cuboid(20,20,.15),floor);const motionByGroup=new Map((viewportPlan.objectMotions??[]).map(motion=>[motion.bodyGroup,motion]as const));const groups=new Map<string,{body:any;origin:number[];motion?:any}>();const bodies=meshes.map((mesh,index)=>{const o=objects[index],key=o.bodyGroup?`group:${o.bodyGroup}`:`object:${index}`;let entry=groups.get(key);if(!entry){const desc=o.bodyType==='fixed'?R.RigidBodyDesc.fixed():R.RigidBodyDesc.dynamic();entry={body:world.createRigidBody(desc.setTranslation(...o.location)),origin:o.location,motion:motionByGroup.get(key)};groups.set(key,entry)}const offset=o.location.map((v,i)=>v-entry!.origin[i]);const q=mesh.quaternion;const collider=(o.shape==='sphere'||o.shape==='apple')?R.ColliderDesc.ball(Math.max(...o.scale)):R.ColliderDesc.cuboid(...o.scale);world.createCollider(collider.setTranslation(...offset as [number,number,number]).setRotation({x:q.x,y:q.y,z:q.z,w:q.w}).setRestitution(o.restitution??.25).setFriction(o.friction??.6),entry.body);return{body:entry.body,offset:new T.Vector3(...offset as [number,number,number]),rotation:q.clone(),previousPosition:mesh.position.clone(),previousQuaternion:q.clone()}});const impulseEvents=createSceneImpulseEvents(viewportPlan.events);let simulationTime=0;let accumulator=0,lastTime=performance.now();
 const transform=new TransformControls(camera,renderer.domElement);transform.setMode(mode);transform.enabled=canManipulateSceneObject(objects[selected])&&!disabled&&!simRef.current;scene.add(transform.getHelper());if(!previewOnly&&meshes[selected]&&canManipulateSceneObject(objects[selected]))transform.attach(meshes[selected]);let manipulating=false;transform.addEventListener('dragging-changed',event=>{manipulating=Boolean(event.value);controls.enabled=!manipulating});transform.addEventListener('mouseUp',()=>{if(disabled||simRef.current||recorderAbort.current||!meshes[selected]||!canManipulateSceneObject(objects[selected]))return;const mesh=meshes[selected],bounded=(values:number[],min:number,max:number)=>values.map(v=>Math.min(max,Math.max(min,Number(v.toFixed(4)))));const location=bounded(mesh.position.toArray(),-20,20),rotation=bounded([mesh.rotation.x,mesh.rotation.y,mesh.rotation.z],-20,20),scale=bounded(mesh.scale.toArray(),.01,WEB_SCENE_MAX_SCALE);update(objects.map((o,i)=>i===selected?{...o,location:location as [number,number,number],rotation:rotation as [number,number,number],scale:scale as [number,number,number]}:o))});
 const raycaster=new T.Raycaster();let down=[0,0];const start=(event:PointerEvent)=>{down=[event.clientX,event.clientY]};const pick=(event:PointerEvent)=>{if(disabled||simRef.current||recorderAbort.current||manipulating||transform.axis||Math.hypot(event.clientX-down[0],event.clientY-down[1])>5)return;const r=renderer.domElement.getBoundingClientRect();raycaster.setFromCamera(new T.Vector2((event.clientX-r.left)/r.width*2-1,-(event.clientY-r.top)/r.height*2+1),camera);const hit=raycaster.intersectObjects(meshes.filter(mesh=>canManipulateSceneObject(objects[mesh.userData.index])))[0];if(hit)pickRef.current?.(hit.object.userData.index)};renderer.domElement.addEventListener('pointerdown',start);renderer.domElement.addEventListener('pointerup',pick);const savedRig=readSceneCameraRig(viewportPlan),motion=activeCameraMotion(savedRig),playDuration=viewportPlan.durationSeconds??4;
 const applyCamera=(next:SceneCamera)=>{controls.enableDamping=false;controls.update();camera.position.fromArray(next.position);controls.target.fromArray(next.target);camera.fov=next.fov??40;camera.updateProjectionMatrix();controls.update();controls.enableDamping=true};
 const followOrigin = motion?.follow ? objects[motion.follow.objectIndex]?.location : undefined;
 const applyMotion=(time:number)=>{const subject=motion?.follow ? meshes[motion.follow.objectIndex] : undefined;const view=sampleSceneCameraMotion(savedRig.camera,motion,time,playDuration,subject&&followOrigin?{initialPosition:followOrigin,position:subject.position.toArray()}:undefined);camera.position.fromArray(view.position);controls.target.fromArray(view.target);camera.fov=view.fov??40;camera.updateProjectionMatrix();camera.lookAt(controls.target)};
 const bodyPose=({body,offset,rotation}:typeof bodies[number])=>{const p=body.translation(),q=body.rotation(),orientation=new T.Quaternion(q.x,q.y,q.z,q.w);return{position:offset.clone().applyQuaternion(orientation).add(new T.Vector3(p.x,p.y,p.z)),quaternion:orientation.multiply(rotation)}};
 // Interpolate the same fixed-step poses for the subject and camera, including high-refresh displays.
 const syncMeshes=(alpha=1)=>bodies.forEach((entry,i)=>{const pose=bodyPose(entry);meshes[i].position.lerpVectors(entry.previousPosition,pose.position,alpha);meshes[i].quaternion.slerpQuaternions(entry.previousQuaternion,pose.quaternion,alpha)});
 const applyObjectMotions=(time:number)=>groups.forEach(entry=>{if(!entry.motion)return;const pose=sampleWebSceneObjectMotion(entry.motion,time,playDuration);entry.body.setTranslation({x:pose.location[0],y:pose.location[1],z:pose.location[2]},true);if(pose.rotation){const euler=new T.Euler(...pose.rotation),q=new T.Quaternion().setFromEuler(euler);entry.body.setRotation({x:q.x,y:q.y,z:q.z,w:q.w},true)}entry.body.setLinvel({x:0,y:0,z:0},true);entry.body.setAngvel({x:0,y:0,z:0},true)});
 const advancePhysics=(time:number)=>{while(simulationTime<time-.000001){bodies.forEach(entry=>{const pose=bodyPose(entry);entry.previousPosition.copy(pose.position);entry.previousQuaternion.copy(pose.quaternion)});world.step();simulationTime+=1/60;impulseEvents.advance(simulationTime,event=>{const group=groups.get(`group:${event.objectGroup}`);if(!group)throw Error('Missing dynamic group');group.body.applyImpulse({x:event.vector[0],y:event.vector[1],z:event.vector[2]},true)});applyObjectMotions(Math.min(simulationTime,time))}applyObjectMotions(time);syncMeshes(simulationTime?Math.max(0,Math.min(1,1-(simulationTime-time)*60)):1)};
 let playbackStartedAt=performance.now(),ended=false,lastProgress=-1;
 const resetBodies=()=>{groups.forEach(({body,origin})=>{body.setTranslation({x:origin[0],y:origin[1],z:origin[2]},true);body.setRotation({x:0,y:0,z:0,w:1},true);body.setLinvel({x:0,y:0,z:0},true);body.setAngvel({x:0,y:0,z:0},true)});applyObjectMotions(0);simulationTime=0;accumulator=0;lastTime=performance.now();playbackStartedAt=lastTime;ended=false;lastProgress=-1;impulseEvents.reset();syncMeshes()};
 sceneRef.current={getCamera:()=>({position:camera.position.toArray() as SceneCamera['position'],target:controls.target.toArray() as SceneCamera['target'],fov:camera.fov}),getPlanKey:()=>sceneReviewPlanKey(initial),getScreenshot:()=>{resetBodies();return captureSceneScreenshot(renderer,scene,camera)},applyCamera,
  startPlayback:()=>{resetBodies();if(motion)applyMotion(0);transform.getHelper().visible=false;renderer.render(scene,camera)},
  stopPlayback:()=>{resetBodies();applyCamera(cameraEndpointView(cameraRigRef.current,endpointRef.current));renderer.render(scene,camera)},
  finishPlayback:()=>{advancePhysics(playDuration);if(motion)applyMotion(playDuration);renderer.render(scene,camera)},resize:()=>resize()};
 const resize=()=>{const stage={width:element.clientWidth||320,height:element.clientHeight||420},fixed=outputRef.current?sceneOutputSize(outputRef.current):undefined,size=fixed??stage,fit=fixed?fitSceneOutput(fixed,stage):stage;renderer.setPixelRatio(fixed?1:Math.min(devicePixelRatio,2));renderer.setSize(size.width,size.height,false);renderer.domElement.style.width=`${fit.width}px`;renderer.domElement.style.height=`${fit.height}px`;camera.aspect=size.width/size.height;camera.updateProjectionMatrix()};const observer=new ResizeObserver(resize);observer.observe(element);resize();let frame=0;
 const draw=()=>{if(gone)return;controls.enabled=!disabled&&!manipulating&&!simRef.current&&!recorderAbort.current;const now=performance.now(),delta=Math.min((now-lastTime)/1000,.1);lastTime=now;transform.enabled=canManipulateSceneObject(objects[selected])&&!disabled&&!simRef.current&&!recorderAbort.current;transform.getHelper().visible=canManipulateSceneObject(objects[selected])&&!simRef.current&&!recorderAbort.current;let completed=false;
  if(simRef.current){if(motion){const time=Math.min(playDuration,(now-playbackStartedAt)/1000);advancePhysics(time);applyMotion(time);if(time-lastProgress>=.1||time===playDuration){lastProgress=time;progressChanged.current?.(time)}if(time===playDuration&&!ended&&!recorderAbort.current){ended=true;completed=true}}else{accumulator+=delta;advancePhysics(accumulator)}}
  if(!recorderAbort.current&&!simRef.current)controls.update();renderer.render(scene,camera);if(completed)playbackEnded.current?.();frame=requestAnimationFrame(draw)};draw();setViewportReady(true);cleanup=()=>{sceneRef.current=undefined;cancelAnimationFrame(frame);observer.disconnect();world.free();transform.dispose();controls.dispose();grid.geometry.dispose();(grid.material as any).dispose();resources.forEach(r=>r.dispose());renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove()};})().catch(()=>{if(!gone)setError('浏览器3D视口不可用，请检查WebGL支持')});return()=>{gone=true;cleanup()}},[objects,background,selected,mode,disabled,node.params.modelingPlan,cameraRig,duration,events,output]);
 const object=objects[selected],visibleObjectCount=objects.filter(item=>!item.hidden).length,copyProblem=sceneCopyProblem(objects,selected,events);function field(key:keyof ObjectPlan,value:any){if(object?.locked)return;update(objects.map((o,i)=>i===selected?{...o,[key]:value}:o))}
 function currentPlan() {
  const groups = new Set(objects.filter(item => (item.bodyType ?? 'dynamic') === 'dynamic').map(item => item.bodyGroup).filter(Boolean));
  return {...initial,...sceneCameraFields(currentViewRig()),version:1 as const,objects,background,durationSeconds:duration,output,...(events ? {events:events.filter(event => groups.has(event.objectGroup))} : {})};
 }
 function saveScene(ensureNamedCamera=false){
  let rig=currentViewRig();
  if(ensureNamedCamera&&!rig.activeCameraId)rig=addSceneCamera(rig,`camera_${crypto.randomUUID()}`);
  const result=webModelingPlanSchema.safeParse({...currentPlan(),...sceneCameraFields(rig)});
  if(!result.success){setError(`场景未保存：${result.error.issues.slice(0,3).map(issue=>`${issue.path.join('.')}：${issue.message}`).join('；')}`);return}
  onSave(result.data);rig=readSceneCameraRig(result.data);cameraRigRef.current=rig;setCameraRig(rig);setDirty(false);setError('');
 }
 function saveCamera(){if(!sceneRef.current){setError('视口尚未准备好');return}saveScene(true)}
 async function visualReview(continuous=false){
  const viewport=sceneRef.current;
  if(!(onMultiModalReview||onVisualReview)||!viewport||reviewing||recording||simulating||dirty)return;
  setReviewing(true);setError('');
  try{
   const planKey=viewport.getPlanKey();
   if(planKey!==sceneReviewPlanKey(initial))throw Error('旧视口尚未更新，请等待当前场景渲染后重新截图');
   const camera=viewport.getCamera();
   if(!sceneCamerasMatch(camera,cameraEndpointView(readSceneCameraRig(initial),endpointRef.current)))throw Error('视角尚未保存，请先保存当前机位再截图复核');
   // Snapshot the initial object state, not a leftover paused simulation pose.
   const image=viewport.getScreenshot();
   const capture:SceneReviewCapture={camera,endpoint:String(endpointRef.current),timeSeconds:0,planKey};
   if(onMultiModalReview)await onMultiModalReview(image,{continuous,capture});else await onVisualReview!(image);
   setPreviewNotice('本轮初始场景截图已发送给所选多模态模型；不代表动画或成片已验收。');
  }catch(error){if(reviewActive||continuous)onStopReview?.();setError(error instanceof Error?error.message:'视觉复核失败')}finally{setReviewing(false)}
 }
 useSceneReviewTrigger(reviewTrigger,Boolean((onMultiModalReview||onVisualReview)&&!reviewDisabled&&viewportReady&&!dirty&&!recording&&!simulating&&!reviewing),()=>visualReview());
 async function exportVideo(){
  if(exportBlocked)return;
  const canvas=host.current?.querySelector('canvas');if(!canvas)return;
  const actualCamera=sceneRef.current?.getCamera?.(),savedCamera=cameraEndpointView(readSceneCameraRig(initial),endpointRef.current);
  if(!sceneCamerasMatch(actualCamera,savedCamera)){setError('视角尚未保存，请先点击“保存当前机位”，再导出');return}
  const controller=new AbortController();recorderAbort.current=controller;setRecording(true);setError('');setPreviewNotice('');
  try{
   if(engine==='blender'){
    if(!onBlenderVideo||!projectId)throw Error('Blender 渲染缺少项目上下文，请重新打开建模节点');
    if(!parsed.success)throw Error('请先保存有效的场景计划，再使用 Blender 渲染');
    await onBlenderVideo({projectId,nodeId:node.id,plan:parsed.data});
   }else{
    sceneRef.current?.startPlayback();setSimulating(true);simRef.current=true;const blob=await recordSceneMp4(canvas,controller.signal,initial.durationSeconds??4,{...(initial.output?{outputSize:sceneOutputSize(initial.output)}:{}),...(activeCameraMotion(readSceneCameraRig(initial))?{beforeStop:()=>sceneRef.current?.finishPlayback()}:{})});await onVideo!(blob);
   }
  }
  catch(e){setError(e instanceof Error?e.message:'导出失败')}
  finally{recorderAbort.current=undefined;setSimulating(false);simRef.current=false;setRecording(false);sceneRef.current?.stopPlayback()}
 }
  if(previewOnly)return <div className="modeling-version-preview">
    <div className="web-scene-viewport" ref={host}/>
    <button type="button" disabled={!viewportReady} onClick={togglePlayback}>{simulating?'停止版本预演':'播放版本预演'}</button>
    {error&&<small role="alert">{error}</small>}
  </div>;
  return <section className="web-scene-editor" aria-label="页面内场景编辑器">
  {reviewMessage&&<p role="status">{reviewMessage}</p>}
  <header className="web-scene-heading"><strong className="web-scene-title">场景编辑</strong><span className="web-scene-state">{objects.length} 个对象{objects.length!==visibleObjectCount?` · ${objects.length-visibleObjectCount} 已隐藏`:''} · {dirty?'未保存':parsed.success?'已保存':'空白场景'}</span><small aria-label="建模渲染引擎">{engine==='blender'?'Blender 本地渲染':'Three.js 浏览器渲染'}{engineNotice?` · ${engineNotice}`:''}</small>{onMultiModalReview&&<small aria-label="视觉复核模型">复核模型 · {reviewModelName||'当前 Agent 模型'}{reviewRound?` · 第 ${reviewRound} 轮`:''}</small>}</header>
  {enginePicker?.(disabled||simulating||recording||reviewing)}
  <div className="web-scene-toolbar" role="toolbar" aria-label="建模操作">
   <div className="web-scene-action-group" role="group" aria-label="场景预演">
    <button className="web-scene-play" type="button" disabled={!canPreviewScene({disabled,recording,dirty,viewportReady,visibleObjectCount,parsed:parsed.success})} onClick={togglePlayback}>{simulating?<Pause size={14} aria-hidden="true"/>:<Play size={14} aria-hidden="true"/>}{activeCameraMotion(cameraRig)?simulating?'停止镜头预演':'播放镜头预演':simulating?'暂停模拟':'播放物理模拟'}</button>
    <button type="button" disabled={disabled||recording||!objects.length} onClick={resetPlayback}><RotateCcw size={14} aria-hidden="true"/>重置模拟</button>
    <button type="button" disabled={disabled||simulating||recording||!viewportReady} title="保存当前场景及全部机位，不执行生成" onClick={saveCamera}><Camera size={14} aria-hidden="true"/>保存当前机位（不导出）</button>
   </div>
   {(onMultiModalReview||onVisualReview)&&<div className="web-scene-review-actions">
    <div className="web-scene-action-group" role="group" aria-label="场景截图复核">
     <button type="button" disabled={disabled||reviewActive||reviewDisabled||dirty||simulating||recording||reviewing||!viewportReady} onClick={()=>void visualReview()}><ScanEye size={14} aria-hidden="true"/>{reviewing?'多模态模型复核中…':reviewDisabled?'请先处理待审阅方案':reviewRound?`截图复核 · 第 ${reviewRound+1} 轮`:'截图复核'}</button>
     {onMultiModalReview&&(reviewActive?<button className="web-scene-stop" type="button" onClick={onStopReview}><Square size={14} aria-hidden="true"/>停止优化</button>:<button type="button" aria-describedby={reviewHintId} disabled={disabled||reviewDisabled||dirty||simulating||recording||reviewing||!viewportReady||!visibleObjectCount} onClick={()=>void visualReview(true)}>连续截图优化</button>)}
    </div>
    {onMultiModalReview&&<small id={reviewHintId}>连续优化会逐轮调用当前模型，并自动更新本节点场景；可随时停止。</small>}
   </div>}
   <div className="web-scene-export-actions" role="group" aria-label="场景视频导出">
    {recording&&<small role="status">正在导出 MP4…</small>}
    <button type="button" disabled={disabled||exportBlocked||simulating||recording||dirty||!viewportReady||!visibleObjectCount||(engine==='blender'?!onBlenderVideo:!onVideo)||(engine==='three'&&!sceneMp4Mime())} onClick={()=>void exportVideo()}><Download size={14} aria-hidden="true"/>导出场景MP4到画布</button>
    {recording&&<button className="web-scene-stop" type="button" onClick={()=>recorderAbort.current?.abort()}>取消MP4导出</button>}
   </div>
  </div>
  <div className="web-scene-layout">
   <SceneObjectTree objects={objects} selected={selected} disabled={disabled||simulating||recording} onSelect={setSelected} onToggle={toggleObject} onClear={clearObjects}/>
   <div className="web-scene-stage">
    <div className="web-scene-viewport-wrap"><div className="web-scene-viewport" ref={host}/>
     {!visibleObjectCount&&<div className="web-scene-empty" role="status"><span aria-hidden="true">＋</span><strong>{objects.length?'全部对象已隐藏':'从空白场景开始'}</strong><p>{objects.length?'在对象树中点击眼睛图标，重新显示物体。':'在右侧选择基础形状，或让 Agent 创建场景方案。'}</p></div>}
    </div>
    <p className="web-scene-navigation">{output?`${output.aspectRatio} · ${sceneOutputSize(output).width} × ${sceneOutputSize(output).height} · `:'跟随视口 · '}拖动环绕 · 滚轮缩放 · 点击选择</p>
   </div>
   <SceneInspector versions={versionPanel?active=>versionPanel(dirty||disabled||recording||simulating||reviewing,active):undefined} history={reviewHistory} properties={<fieldset className="web-scene-properties" disabled={disabled||simulating||recording}><legend>场景与物体属性</legend>
    <label>添加道具<select aria-label="添加场景物体" disabled={objects.length>=32} value="" onChange={e=>{if(!e.target.value||objects.length>=32)return;const item=webModelingPlanSchema.parse({version:1,objects:[{name:`${labels[e.target.value as keyof typeof labels]} ${objects.length+1}`,shape:e.target.value}]}).objects[0];update([...objects,item]);setSelected(objects.length)}}><option value="">选择基础形状…</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>天空颜色<input aria-label="场景天空颜色" type="color" value={background} onChange={e=>{setBackground(e.target.value);setDirty(true)}}/></label>
    <fieldset className="web-scene-output"><legend>画幅与输出</legend>
     <label>画幅<select aria-label="场景输出画幅" value={output?.aspectRatio??'viewport'} onChange={e=>{setOutput(e.target.value==='viewport'?undefined:{aspectRatio:e.target.value as SceneOutput['aspectRatio'],resolution:output?.resolution??'720p'});setDirty(true);setError('')}}>
      <option value="16:9">横屏 16:9</option><option value="9:16">竖屏 9:16</option><option value="1:1">方形 1:1</option><option value="viewport">跟随视口（旧版）</option>
     </select></label>
     {output&&<label>清晰度<select aria-label="场景输出清晰度" value={output.resolution} onChange={e=>{setOutput({...output,resolution:e.target.value as SceneOutput['resolution']});setDirty(true);setError('')}}><option value="720p">720p</option><option value="1080p">1080p</option></select></label>}
     <small role="status" aria-label="场景输出尺寸">{output?`输出 ${sceneOutputSize(output).width} × ${sceneOutputSize(output).height} · 预览与导出构图一致`:'输出尺寸跟随视口，选择固定画幅可避免窗口尺寸影响导出。'}</small>
    </fieldset>
    <SceneCameraPanel rig={{...cameraRig,camera:cameraEndpointView(cameraRig,cameraEndpoint)}} disabled={disabled||simulating||recording}
     onSelect={id=>changeCameraRig(selectSceneCamera(currentViewRig(),id),'start')}
     onAdd={()=>changeCameraRig(addSceneCamera(currentViewRig(),`camera_${crypto.randomUUID()}`),'start')}
     onRemove={()=>changeCameraRig(removeSceneCamera(currentViewRig()),'start')}
     onRename={name=>{const rig=currentViewRig();changeCameraRig({...rig,cameras:rig.cameras.map(item=>item.id===rig.activeCameraId?{...item,name}:item)})}}
     onFov={fov=>{const rig=currentViewRig();changeCameraRig(updateCameraEndpoint(rig,{...cameraEndpointView(rig,endpointRef.current),fov},endpointRef.current))}}
     onPreset={preset=>{const rig=currentViewRig();changeCameraRig(updateCameraEndpoint(rig,presetSceneCamera(cameraEndpointView(rig,endpointRef.current),preset),endpointRef.current))}} />
    <SceneCameraMotionPanel motion={activeCameraMotion(cameraRig)} endpoint={cameraEndpoint} duration={duration} progress={previewProgress} playing={simulating} disabled={disabled||recording} objectOptions={objects.map((item,index)=>({item,index})).filter(entry=>!entry.item.hidden).map(entry=>({index:entry.index,name:entry.item.name}))}
     onEnable={enabled=>{let rig=enableCameraMotion(currentViewRig(),enabled);if(enabled&&objects[selected]&&!objects[selected].hidden)rig=setCameraFollowSubject(rig,{index:selected,position:objects[selected].location});changeCameraRig(rig,'start')}} onEndpoint={showEndpoint}
     onDuration={seconds=>{setDuration(seconds);setDirty(true)}}
     onEasing={easing=>{const rig=currentViewRig();changeCameraRig({...rig,cameras:rig.cameras.map(item=>item.id===rig.activeCameraId&&item.motion?{...item,motion:{...item.motion,easing}}:item)})}} onAddWaypoint={()=>{try{const rig=currentViewRig(),next=addCameraWaypoint(rig),oldPoints=activeCameraMotion(rig)?.waypoints??[],points=activeCameraMotion(next)?.waypoints??[];changeCameraRig(next,points.findIndex(point=>!oldPoints.some(old=>old.at===point.at)))}catch(error){setError(error instanceof Error?error.message:'无法添加关键帧')}}}
     onFollow={objectIndex=>changeCameraRig(setCameraFollowSubject(currentViewRig(),objectIndex===undefined?undefined:{index:objectIndex,position:objects[objectIndex].location}))}
     onRemoveWaypoint={index=>{const rig=currentViewRig();changeCameraRig(removeCameraWaypoint(rig,index),'start')}}
     onWaypointTime={(index,seconds)=>{const rig=currentViewRig();changeCameraRig(setCameraWaypointTime(rig,index,seconds/duration))}}/>
    {referencePanel}
    {object?<>
     <label>场景对象<select aria-label="选中场景物体" value={selected} onChange={e=>setSelected(Number(e.target.value))}>{objects.map((item,index)=><option key={index} value={index}>{item.name}</option>)}</select></label>
     <button type="button" disabled={Boolean(copyProblem)} title={copyProblem??(object.bodyGroup?'复制整个组合及其动作，副本可见且解锁':'复制为可见、可编辑的独立物体')} onClick={duplicateObject}>{object.bodyGroup?'复制整个组合':'复制选中物体'}</button>
     {copyProblem&&<small>{copyProblem}</small>}
     {(object.locked||object.hidden)&&<p className="web-scene-object-notice">{object.locked?'已锁定：请先在对象树中解锁，再调整属性或删除。':''}{object.hidden?' 已隐藏：不会出现在画面与导出中，仍参与物理碰撞。':''}</p>}
     <fieldset className="web-scene-character-fields" disabled={Boolean(object.locked)} aria-label="物体角色与提示词">
      <legend>角色绑定与提示词</legend>
      <label>绑定角色卡<select aria-label="绑定角色卡" value={object.characterCardId??''} onChange={e=>field('characterCardId',e.target.value||undefined)}><option value="">不绑定角色</option>{characterCards.map(card=><option key={card.id} value={card.id}>{card.label}</option>)}</select></label>
      {object.characterCardId&&characterCards.find(card=>card.id===object.characterCardId)&&<small className="web-scene-character-card-summary">{characterCards.find(card=>card.id===object.characterCardId)!.description}</small>}
      <label>物体提示词<textarea aria-label="物体提示词" maxLength={2000} value={object.prompt??''} placeholder="描述这个物体在镜头中的外观、动作、材质与一致性要求…" onChange={e=>field('prompt',e.target.value||undefined)}/></label>
      <button type="button" disabled={!object.characterCardId||!characterCards.some(card=>card.id===object.characterCardId)} onClick={()=>{const card=characterCards.find(item=>item.id===object.characterCardId);if(card)field('prompt',buildCharacterObjectPrompt(object,card))}}>根据角色卡填充提示词</button>
      <small>角色绑定只记录创作一致性关系，不会自动生成角色或调用模型；提示词保存后可供后续图片／视频节点复用。</small>
     </fieldset>
     <fieldset className="web-scene-object-fields" disabled={Boolean(object.locked)} aria-label="选中物体属性">
     <label>物体名称<input aria-label="物体名称" value={object.name} maxLength={100} onChange={e=>field('name',e.target.value)}/></label>
     <label>拖拽操作<select aria-label="物体拖拽模式" value={mode} onChange={e=>setMode(e.target.value as typeof mode)}><option value="translate">移动</option><option value="rotate">旋转</option><option value="scale">缩放</option></select></label>
     {(['location','rotation','scale']as const).map(key=><div className="web-scene-vector" key={key}><strong>{({location:'位置',rotation:'旋转（弧度）',scale:'尺寸'})[key]}</strong><div>{object[key].map((value,axis)=><label key={axis}>{'XYZ'[axis]}<input aria-label={`${key} ${'XYZ'[axis]}`} type="number" min={key==='scale'?.01:-20} max={key==='scale'?WEB_SCENE_MAX_SCALE:20} step={.1} value={value} onChange={e=>{const v=Number(e.target.value);if(!Number.isFinite(v))return;const next=[...object[key]];next[axis]=v;field(key,next)}}/></label>)}</div></div>)}
     <label>颜色<input type="color" value={object.color} onChange={e=>field('color',e.target.value)}/></label>
     <label>粗糙度<input type="range" min={0} max={1} step={.05} value={object.roughness} onChange={e=>field('roughness',Number(e.target.value))}/></label>
     <details className="web-scene-physics"><summary>物理属性</summary>
      <label>物理类型<select aria-label="物体物理类型" value={object.bodyType??'dynamic'} onChange={e=>field('bodyType',e.target.value)}><option value="dynamic">动态刚体（受重力影响）</option><option value="fixed">固定物体（场地／墙体）</option></select></label>
      <label>复合刚体分组<input aria-label="复合刚体分组" maxLength={60} value={object.bodyGroup??''} placeholder="留空为独立刚体" onChange={e=>field('bodyGroup',e.target.value||undefined)}/></label>
      <small>同组物体一起运动；名称使用英文字母、数字、下划线或连字符，同组动态／固定类型须一致。</small>
      <label>摩擦力<input aria-label="物体摩擦力" type="number" min={0} max={2} step={.05} value={object.friction??.6} onChange={e=>field('friction',Number(e.target.value))}/></label>
      <label>碰撞弹性<input aria-label="物体碰撞弹性" type="number" min={0} max={1} step={.05} value={object.restitution??.25} onChange={e=>field('restitution',Number(e.target.value))}/></label>
     </details>
     <button type="button" className="web-scene-delete" onClick={deleteObject}>删除选中物体</button>
     </fieldset>
    </>:<p className="web-scene-properties-empty">添加物体后，这里显示位置、尺寸、材质与物理属性。</p>}
   </fieldset>}/>
  </div>
  <footer className="web-scene-footer"><div><button type="button" disabled={disabled||simulating||recording||!dirty} onClick={()=>saveScene()}>保存场景计划（不执行）</button><button type="button" disabled={disabled||recording||!dirty} onClick={discardChanges}>放弃未保存调整</button></div>
   <div className="web-scene-footer-status">{error?<p role="alert">{error}</p>:<small>{previewNotice|| (dirty?'场景有未保存调整，可先预演；导出前请保存。':'先保存场景与机位，再导出 MP4。')}</small>}
    <details className="web-scene-help"><summary>预演与导出说明</summary><div><p>球体与苹果采用包围球，其他道具采用包围盒碰撞。重力、地面与时长沿用当前草案。隐藏物体不出现在画面与导出中，但仍参与碰撞；锁定仅防止编辑，不会冻结物理运动。镜头预演使用当前草案的对象、机位和关键帧，停止后返回编辑视角；导出使用已保存的场景计划。固定画幅按所选分辨率导出，预览完整显示输出区域；跟随视口模式使用当前视口尺寸。导出时请保持页面可见。</p><small>支持多机位、连续曲线运镜、主体跟随、基础几何与刚体预演；照片重建、角色骨骼与表情编辑尚未接入。</small></div></details>
   </div>
  </footer>
 </section>
}
