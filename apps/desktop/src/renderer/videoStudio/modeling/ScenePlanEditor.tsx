import type { BlenderProductionTask } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import {CreativeTaskPanel,type CreativeRoute} from './CreativeTaskPanel';
import { AssetAgentPanel } from './AssetAgentPanel';
import { BlenderSceneSettings } from './BlenderSceneSettings';
import { BlenderProductionPanel } from './BlenderProductionPanel';
import { buildBlenderStarter } from './blenderStarter';
import { createRainNightExample, RAIN_NIGHT_BRIEF } from './rainNightExample';
import type { SceneReviewCapture } from '../../../canvas/scene/sceneReviewTypes';
import { useSceneReviewTrigger } from './useSceneReviewTrigger';
import { defaultSceneOutput, fitSceneOutput, sceneOutputSize, type SceneOutput } from './sceneOutput';
import { createSceneImpulseEvents } from './sceneImpulseEvents';
import { SceneCameraPanel } from './SceneCameraPanel';
import { SceneCameraMotionPanel } from './SceneCameraMotionPanel';
import { activeCameraMotion, addCameraWaypoint, cameraEndpointView, enableCameraMotion, removeCameraWaypoint, removeCameraFollowSubject, sampleSceneCameraMotion, setCameraFollowSubject, setCameraWaypointTime, updateCameraEndpoint, type CameraEndpoint } from './sceneCameraMotion';
import { useSceneHistory } from './useSceneHistory';
import { historyKey } from '../canvas/ProjectHistoryBar';
import { SceneObjectTree } from './SceneObjectTree';
import { SceneInspector } from './SceneInspector';
import { SceneGroups } from './SceneGroups';
import { SceneAssembly } from './SceneAssembly.jsx';
import { ScenePrecision } from './ScenePrecision.jsx';
import { createSceneGeometry } from './sceneGeometry';
import { createSceneGizmo, SceneGizmoTools, type GizmoSettings } from './SceneGizmo';
import { Play, Pause, RotateCcw, Camera, ScanEye, Download, Square } from 'lucide-react';
import { canManipulateSceneObject, copySceneObjects, sceneCopyProblem } from './sceneObjects';
import { addSceneCamera, readSceneCameraRig, removeSceneCamera, sceneCameraFields, sceneCamerasMatch, selectSceneCamera, presetSceneCamera, type SceneCamera, type SceneCameraRig } from './sceneCameras';
import './scenePlanEditor.css';
import{loadPhysicsRuntime}from'./physicsRuntime';
import{recordSceneMp4,sceneMp4Mime}from'./recordSceneMp4';
import{useEffect,useLayoutEffect,useId,useRef,useState,type ReactNode}from'react';import{sampleWebSceneObjectMotion,sceneReviewPlanKey,webModelingPlanSchema,retainSceneObjectBindings,WEB_SCENE_MAX_SCALE,type WebModelingPlan,type StudioNode,type VisualConsistencyCard}from'@jarvis/runtime/videoStudio/browser';
type SceneViewport = { getCamera(): SceneCamera; getPlanKey(): string; getScreenshot(): string; applyCamera(view: SceneCamera): void; startPlayback(): void; stopPlayback(): void; finishPlayback(): void; resize(): void };
type ObjectPlan=WebModelingPlan['objects'][number];
const labels={sphere:'球体',cube:'方块',cylinder:'圆柱',cone:'圆锥',torus:'圆环',apple:'苹果'};
const MAX_REVIEW_DATA_URL_LENGTH = 400_000;
function editorPlanKey(plan:WebModelingPlan){return sceneReviewPlanKey({...plan,...sceneCameraFields(readSceneCameraRig(plan)),background:plan.background??'#20232b',durationSeconds:plan.durationSeconds??4})}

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
export function ScenePlanEditor({persistScene,savedSceneRevision,savedScenePlanKey,savedSceneRequestId,creativeAdopt,creativeOnBusy,creativeFlush,creativeRoute,bridge,onProductionVideo,node,revision,enginePicker,exportBlocked=false,versionPanel,previewOnly=false,projectId,disabled,onSave,onVideo,onBlenderVideo,onVisualReview,onMultiModalReview,reviewTrigger=0,reviewRound=0,reviewModelName,reviewDisabled=false,reviewActive=false,reviewMessage,onStopReview,referencePanel,reviewHistory,characterCards=[],engine='three',engineNotice}:{persistScene?:(plan:WebModelingPlan,requestId:string)=>Promise<void>;savedSceneRevision?:string;savedScenePlanKey?:string;savedSceneRequestId?:string;creativeAdopt?:(projectId:string,expectedRevision:string,desiredRevision:string,canAdopt?:()=>boolean)=>Promise<unknown>;creativeOnBusy?:(busy:boolean)=>void;creativeFlush?:()=>Promise<unknown>;creativeRoute?:CreativeRoute;bridge?:VideoStudioBridge;onProductionVideo?(task:BlenderProductionTask):Promise<void>;node:StudioNode;revision?:string;enginePicker?:(locked:boolean)=>ReactNode;exportBlocked?:boolean;versionPanel?:(blocked:boolean,active:boolean)=>ReactNode;previewOnly?:boolean;projectId?:string;disabled:boolean;onSave(plan:WebModelingPlan):void;onVideo?(blob:Blob):Promise<void>;onBlenderVideo?(input:{projectId:string;nodeId:string;plan:WebModelingPlan}):Promise<BlenderSceneRenderResult>;onVisualReview?(imageDataUrl:string):Promise<void>;onMultiModalReview?(imageDataUrl:string,options?:{continuous?:boolean;capture?:SceneReviewCapture}):Promise<void>;reviewTrigger?:number;reviewRound?:number;reviewModelName?:string;reviewDisabled?:boolean;reviewActive?:boolean;reviewMessage?:string;onStopReview?():void;referencePanel?:ReactNode;reviewHistory?:ReactNode;characterCards?:VisualConsistencyCard[];engine?:'blender'|'three';engineNotice?:string}){
 const [simulating,setSimulating]=useState(false),[recording,setRecording]=useState(false);const simRef=useRef(false),recorderAbort=useRef<AbortController>();simRef.current=simulating;
 useEffect(()=>()=>recorderAbort.current?.abort(),[]);
 const reviewHintId=useId();
 const [tools, setTools] = useState<GizmoSettings>({ mode:'translate', snap:false, clean:false, step:.1, group:false });
 const { mode } = tools;
 const toolsRef = useRef(tools);
 toolsRef.current = tools;
 const parsed=webModelingPlanSchema.safeParse(node.params.modelingPlan);const initial:WebModelingPlan=parsed.success?parsed.data:{version:1 as const,objects:[]};const[background,setBackground]=useState(initial.background??'#20232b');const[objects,setObjects]=useState<ObjectPlan[]>(initial.objects),[selected,setSelected]=useState(0),[dirty,setDirty]=useState(false),[error,setError]=useState('');const host=useRef<HTMLDivElement>(null),sceneRef=useRef<SceneViewport>(),pickRef=useRef<(index:number)=>void>();pickRef.current=setSelected;
 const [draftBase,setDraftBase]=useState<WebModelingPlan>(initial);
 const [groupDraft,setGroupDraft]=useState<{index:number;value:string;object:ObjectPlan}|undefined>();
 const groupDraftRef=useRef(groupDraft);groupDraftRef.current=groupDraft;
 function clearGroupDraft(){groupDraftRef.current=undefined;setGroupDraft(undefined)}
 const pendingGroup=groupDraft&&objects[groupDraft.index]===groupDraft.object?groupDraft:undefined;
 const groupPending=Boolean(pendingGroup&&pendingGroup.value!==(pendingGroup.object.bodyGroup??''));
 const groupScope=JSON.stringify([projectId,node.id,disabled,reviewActive,recording,previewOnly]);
 const previousGroupScope=useRef(groupScope);
 useEffect(()=>{const changed=previousGroupScope.current!==groupScope;previousGroupScope.current=groupScope;if((!ownSave&&!incomingSaveConflict)||changed)clearGroupDraft()},[groupScope,revision,node.params.modelingPlan]);
 pickRef.current=selectObject;
 const [output,setOutput]=useState<SceneOutput|undefined>(parsed.success?initial.output:defaultSceneOutput);const outputRef=useRef(output);outputRef.current=output;
 useEffect(()=>{sceneRef.current?.resize()},[output]);
 const [events,setEvents]=useState(initial.events);
 const [cameraEndpoint,setCameraEndpoint]=useState<CameraEndpoint>('start'),[duration,setDuration]=useState(initial.durationSeconds??4),[previewProgress,setPreviewProgress]=useState(0),[previewNotice,setPreviewNotice]=useState('');
 const endpointRef=useRef(cameraEndpoint);endpointRef.current=cameraEndpoint;
 const progressChanged=useRef<(time:number)=>void>(),playbackEnded=useRef<()=>void>();progressChanged.current=setPreviewProgress;
 playbackEnded.current=()=>{if(recorderAbort.current)return;simRef.current=false;setSimulating(false);sceneRef.current?.stopPlayback();setPreviewNotice('镜头预演完成，已返回编辑视角。')};
 const [cameraRig,setCameraRig]=useState(()=>readSceneCameraRig(initial)),[viewportReady,setViewportReady]=useState(false),[reviewing,setReviewing]=useState(false);
 const cameraRigRef=useRef(cameraRig);cameraRigRef.current=cameraRig;
 const [savePending,setSavePending]=useState(false),[saveError,setSaveError]=useState(''),[saveNotice,setSaveNotice]=useState('');
 const saveEpoch=useRef(0),saving=useRef(false),saveOwnerAlive=useRef(true);
 useLayoutEffect(()=>{saveOwnerAlive.current=true;saving.current=false;setSavePending(false);return()=>{saveOwnerAlive.current=false;++saveEpoch.current;submittedSaves.current.clear();confirmedEditor.current=undefined}},[projectId,node.id]);
 const submittedSaves=useRef(new Set<string>()),hasDraftHistory=useRef(false),receiptConflict=useRef(false);
 const confirmedEditor=useRef<{projectId?:string;nodeId:string;persistedKey:string;editorKey:string;plan:WebModelingPlan}>();
 const receiptMatches=savedSceneRevision!==undefined&&savedSceneRevision===revision&&savedScenePlanKey===sceneReviewPlanKey(initial);
 // A revision/plan match proves the stored content, not which mounted editor submitted it.
 // Retain the previous own receipt while the next explicit save is in flight.
 const ownSave=receiptMatches&&savedSceneRequestId!==undefined&&submittedSaves.current.has(savedSceneRequestId);
 const historySource=useRef({projectId,nodeId:node.id,revision,source:node.params.modelingPlan});
 const sameEditor=historySource.current.projectId===projectId&&historySource.current.nodeId===node.id;
 if(!sameEditor)receiptConflict.current=false;
 if(sameEditor&&receiptMatches&&!ownSave&&historySource.current.source!==node.params.modelingPlan&&(dirty||groupPending||hasDraftHistory.current))receiptConflict.current=true;
 const incomingSaveConflict=receiptConflict.current;
 if(!sameEditor||!ownSave&&!incomingSaveConflict)historySource.current={projectId,nodeId:node.id,revision,source:node.params.modelingPlan};
 const draftGeneration=useRef(0);
 const liveEditor=useRef<{key?:string;generation:number;groupPending:boolean}>({generation:0,groupPending:false});
 const livePlan=webModelingPlanSchema.safeParse({...draftBase,...sceneCameraFields(cameraRig),objects,background,events,durationSeconds:duration,output});
 liveEditor.current={key:livePlan.success?editorPlanKey(livePlan.data):undefined,generation:draftGeneration.current,groupPending};
 const {history,remember:recordHistory,reset}=useSceneHistory(
  {objects,selected,background,events,duration,output,cameraRig,cameraEndpoint,dirty,draftBase},
  draft=>{
   ++draftGeneration.current;
   const restored={...draft.draftBase,...retainSceneObjectBindings(draft.draftBase,draft.objects),...sceneCameraFields(draft.cameraRig),objects:draft.objects,background:draft.background,events:draft.events,durationSeconds:draft.duration,output:draft.output};
   const key=editorPlanKey(restored),confirmed=confirmedEditor.current;
   // This exact editor state produced a confirmed save. Reconcile only an
   // explicit history return to it, never the later live draft or nearby numbers.
   const canonical=confirmed&&confirmed.projectId===projectId&&confirmed.nodeId===node.id&&confirmed.persistedKey===sceneReviewPlanKey(initial)&&confirmed.editorKey===key?confirmed.plan:undefined;
   liveEditor.current={key:canonical?editorPlanKey(canonical):key,generation:draftGeneration.current,groupPending:false};
   const rig=canonical?readSceneCameraRig(canonical):draft.cameraRig;
   clearGroupDraft();setDraftBase(canonical??draft.draftBase);setObjects(canonical?canonical.objects:draft.objects);setSelected(draft.selected);setBackground(canonical?canonical.background??'#20232b':draft.background);
   setEvents(canonical?canonical.events:draft.events);setDuration(canonical?canonical.durationSeconds??4:draft.duration);setOutput(canonical?canonical.output:draft.output);setDirty(!canonical&&key!==editorPlanKey(initial));setSaveNotice('');
   cameraRigRef.current=rig;endpointRef.current=draft.cameraEndpoint;
   setCameraRig(rig);setCameraEndpoint(draft.cameraEndpoint);
   sceneRef.current?.applyCamera(cameraEndpointView(rig,draft.cameraEndpoint));
   setPreviewProgress(0);setPreviewNotice('');setError('');
  },
  JSON.stringify([projectId,node.id,historySource.current.revision,node.jobId,node.status,node.approval,node.outputAssetIds,
   disabled,reviewing,reviewActive,reviewTrigger,recording,previewOnly]),
  historySource.current.source,disabled||reviewing||reviewActive||recording||simulating||previewOnly
 );
 hasDraftHistory.current=Boolean(history.undo||history.redo);
 // A scene draft is intentionally outside the persisted project. Keep its live
 // gate synchronous, including edits before React commits and redo-only history.
 const creativeAdoptionAllowed=useRef(false);
 const adoptionAllowed=!incomingSaveConflict&&!savePending&&!disabled&&!dirty&&!groupPending&&!history.undo&&!history.redo&&!simulating&&!recording&&!reviewing&&!reviewActive;
 creativeAdoptionAllowed.current=adoptionAllowed;
 useLayoutEffect(()=>{creativeAdoptionAllowed.current=adoptionAllowed;return()=>{creativeAdoptionAllowed.current=false}},[adoptionAllowed]);
 function remember(){++draftGeneration.current;creativeAdoptionAllowed.current=false;setSaveNotice('');recordHistory()}
 function markEdited(){remember();setDirty(true)}
 function adoptCreativeRevision(id:string,expected:string,desired:string,canAdopt?:()=>boolean){
  const generation=draftGeneration.current;
  return creativeAdopt!(id,expected,desired,()=>generation===draftGeneration.current&&creativeAdoptionAllowed.current&&canAdopt?.()!==false);
 }
 const orbitEnded=useRef<()=>void>();
 orbitEnded.current=()=>{
  if(disabled||simRef.current||recorderAbort.current)return;
  const view=sceneRef.current?.getCamera();
  if(view&&!sceneCamerasMatch(cameraEndpointView(cameraRigRef.current,endpointRef.current),view)){
   const next=updateCameraEndpoint(cameraRigRef.current,view,endpointRef.current);cameraRigRef.current=next;setCameraRig(next);markEdited();
  }
 };
 useEffect(()=>{if(ownSave||incomingSaveConflict)return;const result=webModelingPlanSchema.safeParse(node.params.modelingPlan);const plan=result.success?result.data:{version:1 as const,objects:[]};setDraftBase(plan);setOutput(result.success?plan.output:defaultSceneOutput);setObjects(plan.objects);setEvents(plan.events);setDuration(plan.durationSeconds??4);setPreviewProgress(0);setPreviewNotice('');setBackground(plan.background??'#20232b');setSelected(index=>Math.min(index,Math.max(0,plan.objects.length-1)));setSimulating(false);setDirty(false);setError('');const rig=readSceneCameraRig(plan);cameraRigRef.current=rig;setCameraRig(rig);if(!activeCameraMotion(rig)||(typeof endpointRef.current==='number'&&!activeCameraMotion(rig)?.waypoints?.[endpointRef.current])){endpointRef.current='start';setCameraEndpoint('start')}},[projectId,node.id,node.params.modelingPlan,incomingSaveConflict]);
 function currentViewRig(){return updateCameraEndpoint(cameraRigRef.current,sceneRef.current?.getCamera()??cameraEndpointView(cameraRigRef.current,endpointRef.current),endpointRef.current)}
 function changeCameraRig(next:SceneCameraRig,endpoint:CameraEndpoint=endpointRef.current){if(disabled||simulating||recording)return;endpointRef.current=endpoint;setCameraEndpoint(endpoint);cameraRigRef.current=next;setCameraRig(next);sceneRef.current?.applyCamera(cameraEndpointView(next,endpoint));markEdited();setPreviewProgress(0);setPreviewNotice('');setError('')}
 function showEndpoint(endpoint:CameraEndpoint){
  if(disabled||simulating||recording)return;const rig=currentViewRig();cameraRigRef.current=rig;setCameraRig(rig);endpointRef.current=endpoint;setCameraEndpoint(endpoint);sceneRef.current?.applyCamera(cameraEndpointView(rig,endpoint));setPreviewNotice('');
 }
 function togglePlayback(){
  if(simulating){simRef.current=false;setSimulating(false);if(activeCameraMotion(cameraRigRef.current)){sceneRef.current?.stopPlayback();setPreviewNotice('已停止镜头预演，返回编辑视角。')}return}
  if(activeCameraMotion(cameraRigRef.current))sceneRef.current?.startPlayback();setPreviewProgress(0);setPreviewNotice('');simRef.current=true;setSimulating(true);
 }
 function resetPlayback(){simRef.current=false;setSimulating(false);sceneRef.current?.stopPlayback();setPreviewProgress(0);setPreviewNotice('')}
 function discardChanges(){receiptConflict.current=false;historySource.current={projectId,nodeId:node.id,revision,source:node.params.modelingPlan};++draftGeneration.current;clearGroupDraft();setSaveError('');setSaveNotice('');reset();setDraftBase(initial);
  const rig=readSceneCameraRig(initial);cameraRigRef.current=rig;setCameraRig(rig);endpointRef.current='start';setCameraEndpoint('start');sceneRef.current?.applyCamera(rig.camera);setDuration(initial.durationSeconds??4);setPreviewProgress(0);setPreviewNotice('');
  setOutput(parsed.success?initial.output:defaultSceneOutput);setSimulating(false);setObjects(initial.objects);setEvents(initial.events);setSelected(0);setBackground(initial.background??'#20232b');setDirty(false);setError('');
 }
 function update(next:ObjectPlan[]){if(disabled||simRef.current||recorderAbort.current)return;markEdited();setDraftBase(base=>({...base,...retainSceneObjectBindings(base,next)}));setObjects(next)}
 function toggleObject(index:number,key:'hidden'|'locked'){
  const item=objects[index];if(!item||disabled||simRef.current||recorderAbort.current||(key==='hidden'&&item.locked))return;
  if(key==='hidden'&&!item.hidden){const rig=removeCameraFollowSubject(currentViewRig(),index,false);cameraRigRef.current=rig;setCameraRig(rig)}
  update(objects.map((object,i)=>i===index?{...object,[key]:!object[key]}:object));
 }
 function clearObjects(){if(objects.some(item=>item.locked))return;if(draftBase.objectMotions?.length){setError('场景包含运动轨迹，不能清空并遗留动作；请先处理原轨迹。');return}let rig=currentViewRig();for(let index=objects.length-1;index>=0;index--)rig=removeCameraFollowSubject(rig,index,true);cameraRigRef.current=rig;setCameraRig(rig);update([]);setSelected(0)}
 function duplicateObject(){
  if(disabled||simRef.current||recorderAbort.current)return;
  try{const copy=copySceneObjects(objects,selected,events);update(copy.objects);setEvents(copy.events);setSelected(copy.selected);setError('')}
  catch(error){setError(error instanceof Error?error.message:'无法复制物体')}
 }
 function deleteObject(){if(objects[selected]?.locked)return;const group=objects[selected]?.bodyGroup;if(group&&(draftBase.objectMotions?.some(m=>m.bodyGroup===group)||(events?.some(e=>e.objectGroup===group)&&objects.some((o,i)=>i!==selected&&o.bodyGroup===group)))){setError('组合已有运动轨迹或冲量，不能删除部件而改变动作；请先处理原动作。');return}const rig=removeCameraFollowSubject(currentViewRig(),selected,true);cameraRigRef.current=rig;setCameraRig(rig);update(objects.filter((_,index)=>index!==selected));setSelected(0)}
 useEffect(()=>{let gone=false,cleanup=()=>{};setViewportReady(false);sceneRef.current=undefined;void(async()=>{const[T,{OrbitControls},{TransformControls},R]=await Promise.all([import('three'),import('three/addons/controls/OrbitControls.js'),import('three/addons/controls/TransformControls.js'),loadPhysicsRuntime()]);if(gone||!host.current)return;const viewportPlan:WebModelingPlan={...draftBase,objects,background,durationSeconds:duration,output,events,...sceneCameraFields(cameraRig)};const element=host.current,renderer=new T.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));element.appendChild(renderer.domElement);const scene=new T.Scene();scene.background=new T.Color(background);const view=cameraEndpointView(cameraRigRef.current,endpointRef.current);const camera=new T.PerspectiveCamera(view.fov??40,1,.01,300);camera.position.fromArray(view.position);camera.up.set(0,0,1);const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.minDistance=.1;controls.maxDistance=30;controls.target.fromArray(view.target);controls.update();controls.addEventListener('end',()=>orbitEnded.current?.());scene.add(new T.HemisphereLight(0xffffff,0x444455,2));const light=new T.DirectionalLight(0xffffff,3);light.position.set(4,-4,8);scene.add(light);const grid=new T.GridHelper(40,40,0x667788,0x39424d);grid.rotation.x=Math.PI/2;scene.add(grid);const group=new T.Group();scene.add(group);const meshes:any[]=[];const resources:any[]=[];
 objects.forEach((o,index)=>{const geometry=createSceneGeometry(T,o.shape,o.mesh);const material=new T.MeshStandardMaterial({color:o.color,roughness:o.roughness,metalness:o.surface?.metallic??0,emissive:o.color,emissiveIntensity:o.surface?.emission??0});const mesh=new T.Mesh(geometry,material);mesh.position.fromArray(o.location);mesh.scale.fromArray(o.scale);mesh.rotation.set(...o.rotation);mesh.userData.index=index;mesh.visible=!o.hidden;group.add(mesh);meshes.push(mesh);resources.push(geometry,material)});
 const world=new R.World({x:viewportPlan.physics?.gravity[0]??0,y:viewportPlan.physics?.gravity[1]??0,z:viewportPlan.physics?.gravity[2]??-9.81});world.timestep=1/60;const floor=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0,0,(viewportPlan.physics?.groundZ??-2)-.15));world.createCollider(R.ColliderDesc.cuboid(20,20,.15),floor);const motionByGroup=new Map((viewportPlan.objectMotions??[]).map(motion=>[motion.bodyGroup,motion]as const));const groups=new Map<string,{body:any;origin:number[];motion?:any}>();const bodies=meshes.map((mesh,index)=>{const o=objects[index],key=o.bodyGroup?`group:${o.bodyGroup}`:`object:${index}`;let entry=groups.get(key);if(!entry){const desc=o.bodyType==='fixed'?R.RigidBodyDesc.fixed():R.RigidBodyDesc.dynamic();entry={body:world.createRigidBody(desc.setTranslation(...o.location)),origin:o.location,motion:o.bodyGroup?motionByGroup.get(o.bodyGroup):undefined};groups.set(key,entry)}const offset=o.location.map((v,i)=>v-entry!.origin[i]);const q=mesh.quaternion;const collider=(o.shape==='sphere'||o.shape==='apple')?R.ColliderDesc.ball(Math.max(...o.scale)):R.ColliderDesc.cuboid(...o.scale);world.createCollider(collider.setTranslation(...offset as [number,number,number]).setRotation({x:q.x,y:q.y,z:q.z,w:q.w}).setRestitution(o.restitution??.25).setFriction(o.friction??.6),entry.body);return{body:entry.body,offset:new T.Vector3(...offset as [number,number,number]),rotation:q.clone(),previousPosition:mesh.position.clone(),previousQuaternion:q.clone()}});const impulseEvents=createSceneImpulseEvents(viewportPlan.events);let simulationTime=0;let accumulator=0,lastTime=performance.now();
 const transform=new TransformControls(camera,renderer.domElement);
 scene.add(transform.getHelper());
 const gizmo=createSceneGizmo({transform,controls,meshes,objects,selected,grid,toolsRef,motions:viewportPlan.objectMotions,
  blocked:()=>disabled||previewOnly||simRef.current||Boolean(recorderAbort.current),update,setError});
 const raycaster=new T.Raycaster();let down=[0,0];const start=(event:PointerEvent)=>{down=[event.clientX,event.clientY]};const pick=(event:PointerEvent)=>{if(disabled||simRef.current||recorderAbort.current||previewOnly||toolsRef.current.clean||transform.dragging||transform.axis||Math.hypot(event.clientX-down[0],event.clientY-down[1])>5)return;const r=renderer.domElement.getBoundingClientRect();raycaster.setFromCamera(new T.Vector2((event.clientX-r.left)/r.width*2-1,-(event.clientY-r.top)/r.height*2+1),camera);const hit=raycaster.intersectObjects(meshes.filter(mesh=>canManipulateSceneObject(objects[mesh.userData.index])))[0];if(hit)pickRef.current?.(hit.object.userData.index)};renderer.domElement.addEventListener('pointerdown',start);renderer.domElement.addEventListener('pointerup',pick);const savedRig=readSceneCameraRig(viewportPlan),motion=activeCameraMotion(savedRig),playDuration=viewportPlan.durationSeconds??4;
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
 sceneRef.current={getCamera:()=>({position:camera.position.toArray() as SceneCamera['position'],target:controls.target.toArray() as SceneCamera['target'],fov:camera.fov}),getPlanKey:()=>sceneReviewPlanKey(initial),getScreenshot:()=>{resetBodies();gizmo.sync(true);try{return captureSceneScreenshot(renderer,scene,camera)}finally{gizmo.sync(previewOnly)}},applyCamera,
  startPlayback:()=>{resetBodies();if(motion)applyMotion(0);gizmo.sync(true);renderer.render(scene,camera)},
  stopPlayback:()=>{resetBodies();applyCamera(cameraEndpointView(cameraRigRef.current,endpointRef.current));renderer.render(scene,camera)},
  finishPlayback:()=>{advancePhysics(playDuration);if(motion)applyMotion(playDuration);renderer.render(scene,camera)},resize:()=>resize()};
 const resize=()=>{const stage={width:element.clientWidth||320,height:element.clientHeight||420},fixed=outputRef.current?sceneOutputSize(outputRef.current):undefined,size=fixed??stage,fit=fixed?fitSceneOutput(fixed,stage):stage;renderer.setPixelRatio(fixed?1:Math.min(devicePixelRatio,2));renderer.setSize(size.width,size.height,false);renderer.domElement.style.width=`${fit.width}px`;renderer.domElement.style.height=`${fit.height}px`;camera.aspect=size.width/size.height;camera.updateProjectionMatrix()};const observer=new ResizeObserver(resize);observer.observe(element);resize();let frame=0;
 const draw=()=>{if(gone)return;controls.enabled=!disabled&&!transform.dragging&&!simRef.current&&!recorderAbort.current;const now=performance.now(),delta=Math.min((now-lastTime)/1000,.1);lastTime=now;gizmo.sync(previewOnly||simRef.current||Boolean(recorderAbort.current));let completed=false;
  if(simRef.current){if(motion){const time=Math.min(playDuration,(now-playbackStartedAt)/1000);advancePhysics(time);applyMotion(time);if(time-lastProgress>=.1||time===playDuration){lastProgress=time;progressChanged.current?.(time)}if(time===playDuration&&!ended&&!recorderAbort.current){ended=true;completed=true}}else{accumulator+=delta;advancePhysics(accumulator)}}
  if(!recorderAbort.current&&!simRef.current)controls.update();renderer.render(scene,camera);if(completed)playbackEnded.current?.();frame=requestAnimationFrame(draw)};draw();setViewportReady(true);cleanup=()=>{sceneRef.current=undefined;cancelAnimationFrame(frame);observer.disconnect();world.free();gizmo.dispose();transform.dispose();controls.dispose();grid.geometry.dispose();(grid.material as any).dispose();resources.forEach(r=>r.dispose());renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove()};})().catch(()=>{if(!gone)setError('浏览器3D视口不可用，请检查WebGL支持')});return()=>{gone=true;cleanup()}},[objects,background,selected,disabled,previewOnly,node.params.modelingPlan,cameraRig,duration,events,output,draftBase]);
 const object=objects[selected],visibleObjectCount=objects.filter(item=>!item.hidden).length,copyProblem=sceneCopyProblem(objects,selected,events);
 function groupHasAction(group:string|undefined){return Boolean(group&&(draftBase.objectMotions?.some(m=>m.bodyGroup===group)||events?.some(e=>e.objectGroup===group)))}
 function resolveGroupDraft():ObjectPlan[]|undefined {
  const draft=groupDraftRef.current;
  if(!draft||objects[draft.index]!==draft.object){clearGroupDraft();return objects}
  const value=draft.value||undefined,source=draft.object;
  if(value===source.bodyGroup){clearGroupDraft();return objects}
  let problem='';
  if(disabled||reviewing||reviewActive||simRef.current||recorderAbort.current||source.locked)problem='当前不能编辑组合';
  else if(value&&!/^[\w-]{1,60}$/.test(value))problem='组合名称只能包含英文字母、数字、下划线或连字符（最多60个字符）';
  else if(groupHasAction(source.bodyGroup)||groupHasAction(value))problem='组合已有运动轨迹或冲量，不能更改源组、加入动作组或改变物理类型，以免改变动作成员；请先处理原动作。';
  const next=objects.map((o,i)=>i===draft.index?{...o,bodyGroup:value}:o);
  if(!problem){const result=webModelingPlanSchema.safeParse({...draftBase,objects:next,events});if(!result.success)problem=result.error.issues.slice(0,2).map(i=>i.message).join('；')}
  clearGroupDraft();
  if(problem){setError(problem);return}
  setError('');return next;
 }
 function commitGroupDraft(){const next=resolveGroupDraft();if(!next)return false;if(next!==objects)update(next);return true}
 function selectObject(index:number){if(commitGroupDraft())setSelected(index)}
 function travelScene(redo:boolean){if(groupDraftRef.current){clearGroupDraft();setError('');return}history.travel(redo)}
 function field(key:keyof ObjectPlan,value:any){
  if(!object||object.locked)return;
  if((key==='bodyGroup'&&value!==object.bodyGroup&&(groupHasAction(object.bodyGroup)||groupHasAction(value)))||
   (key==='bodyType'&&value!==(object.bodyType??'dynamic')&&groupHasAction(object.bodyGroup))){
   setError('组合已有运动轨迹或冲量，不能更改源组、加入动作组或改变物理类型，以免改变动作成员；请先处理原动作。');return;
  }
  const next=objects.map((o,i)=>i===selected?{...o,[key]:value}:o);
  if(key==='name')setDraftBase(base=>({...base,...retainSceneObjectBindings(base,next,{from:object.name,to:value})}));
  update(next);setError('');
 }
 function currentPlan(nextObjects=objects) {
  const groups = new Set(nextObjects.filter(item => (item.bodyType ?? 'dynamic') === 'dynamic').map(item => item.bodyGroup).filter(Boolean));
  return {...draftBase,...retainSceneObjectBindings(draftBase,nextObjects),...sceneCameraFields(currentViewRig()),version:1 as const,objects:nextObjects,background,durationSeconds:duration,output,...(events ? {events:events.filter(event => groups.has(event.objectGroup))} : {})};
 }
 function loadDraft(plan:WebModelingPlan){
  if(disabled||simulating||recording||reviewing||reviewActive||groupPending)return;
  const result=webModelingPlanSchema.safeParse(plan);if(!result.success){setError('草稿无效，未替换当前场景');return}
  remember();clearGroupDraft();const next=result.data,rig=readSceneCameraRig(next);setDraftBase(next);setObjects(next.objects);setSelected(0);setBackground(next.background??'#20232b');setEvents(next.events);setDuration(next.durationSeconds??4);setOutput(next.output);cameraRigRef.current=rig;setCameraRig(rig);endpointRef.current='start';setCameraEndpoint('start');sceneRef.current?.applyCamera(rig.camera);setDirty(true);setPreviewProgress(0);setPreviewNotice('已载入草稿，保存后才可用于生产。');setError('');
 }
 function saveScene(ensureNamedCamera=false){
  if(saving.current||incomingSaveConflict)return;
  const nextObjects=resolveGroupDraft();if(!nextObjects)return;
  let rig=currentViewRig();
  if(ensureNamedCamera&&!rig.activeCameraId)rig=addSceneCamera(rig,`camera_${crypto.randomUUID()}`);
  const result=webModelingPlanSchema.safeParse({...currentPlan(nextObjects),...sceneCameraFields(rig)});
  if(!result.success){setError(`场景未保存：${result.error.issues.slice(0,3).map(issue=>`${issue.path.join('.')}：${issue.message}`).join('；')}`);return}
  if(nextObjects!==objects){remember();setObjects(nextObjects);setDirty(true)}
  if(!persistScene){
   try{const accepted=onSave(result.data) as unknown;if(accepted===false)throw Error('Workspace rejected');
    reset();setObjects(result.data.objects);rig=readSceneCameraRig(result.data);cameraRigRef.current=rig;setCameraRig(rig);setDirty(false);setError('');setSaveError('');setSaveNotice('已保存到工作区；当前未连接项目数据库。');
   }catch{setSaveError('场景未交给工作区，编辑与撤销/重做仍保留。')}
   return;
  }
  const submittedEditorKey=editorPlanKey({...currentPlan(nextObjects),...sceneCameraFields(cameraRigRef.current)});
  const generation=draftGeneration.current,epoch=++saveEpoch.current;
  const valid=()=>saveOwnerAlive.current&&saveEpoch.current===epoch;
  saving.current=true;setSavePending(true);setSaveError('');setSaveNotice('');
  const requestId=crypto.randomUUID();submittedSaves.current.add(requestId);
  while(submittedSaves.current.size>64)submittedSaves.current.delete(submittedSaves.current.values().next().value!);
  void persistScene(result.data,requestId).then(()=>{
   if(!valid())return;
   confirmedEditor.current={projectId,nodeId:node.id,persistedKey:sceneReviewPlanKey(result.data),editorKey:submittedEditorKey,plan:result.data};
   const live=liveEditor.current;
   const matches=live.generation===draftGeneration.current&&!live.groupPending&&live.key===submittedEditorKey;
   if(matches){
    // Saving materializes defaults and captures the exact viewport camera. Keep
    // the editor baseline equal to that confirmed snapshot, without rounding edits.
    setDraftBase(result.data);setObjects(result.data.objects);setBackground(result.data.background??'#20232b');setEvents(result.data.events);setDuration(result.data.durationSeconds??4);setOutput(result.data.output);
    const savedRig=readSceneCameraRig(result.data);cameraRigRef.current=savedRig;setCameraRig(savedRig);
    if(generation===draftGeneration.current)reset();setDirty(false);setError('');setSaveNotice('场景已确认写入项目数据库。');
   }
   else {setDirty(true);setSaveNotice('较早提交的场景已落库，后续调整仍未保存；撤销/重做已保留。')}
  }).catch(cause=>{
   if(!valid())return;
   if(cause instanceof Error&&cause.message==='SCENE_SAVED_SCOPE_CHANGED'){setSaveError('场景已落库，但工作区已变化，当前调整未标为保存。请核对数据库版本。');return;}
   const conflict=cause instanceof Error&&/PROJECT_CONFLICT|数据库中已有更新|版本/.test(cause.message);
   setSaveError(conflict?'场景保存冲突，尚未落库。草稿与撤销/重做已保留；请保留副本并核对后台版本，或明确放弃后重新核对。':'场景保存失败，尚未确认落库。草稿与撤销/重做已保留，请检查连接后重试。');
  }).finally(()=>{if(valid()){saving.current=false;setSavePending(false)}});
 }
 function saveCamera(){if(!sceneRef.current){setError('视口尚未准备好');return}saveScene(true)}
 async function visualReview(continuous=false){
  const viewport=sceneRef.current;
  if(incomingSaveConflict||!(onMultiModalReview||onVisualReview)||!viewport||reviewing||recording||simulating||dirty||groupPending)return;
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
 useSceneReviewTrigger(reviewTrigger,Boolean(!incomingSaveConflict&&(onMultiModalReview||onVisualReview)&&!reviewDisabled&&viewportReady&&!dirty&&!groupPending&&!recording&&!simulating&&!reviewing),()=>visualReview());
 async function exportVideo(){
  if(incomingSaveConflict||exportBlocked||engine==='blender')return;
  const canvas=host.current?.querySelector('canvas');if(!canvas)return;
  const actualCamera=sceneRef.current?.getCamera?.(),savedCamera=cameraEndpointView(readSceneCameraRig(initial),endpointRef.current);
  if(!sceneCamerasMatch(actualCamera,savedCamera)){setError('视角尚未保存，请先点击“保存当前机位”，再导出');return}
  const controller=new AbortController();recorderAbort.current=controller;setRecording(true);setError('');setPreviewNotice('');
  try{
   sceneRef.current?.startPlayback();setSimulating(true);simRef.current=true;const blob=await recordSceneMp4(canvas,controller.signal,initial.durationSeconds??4,{...(initial.output?{outputSize:sceneOutputSize(initial.output)}:{}),...(activeCameraMotion(readSceneCameraRig(initial))?{beforeStop:()=>sceneRef.current?.finishPlayback()}:{})});await onVideo!(blob);
  }
  catch(e){setError(e instanceof Error?e.message:'导出失败')}
  finally{recorderAbort.current=undefined;setSimulating(false);simRef.current=false;setRecording(false);sceneRef.current?.stopPlayback()}
 }
  if(previewOnly)return <div className="modeling-version-preview">
    <div className="web-scene-viewport" ref={host}/>
    <button type="button" disabled={!viewportReady} onClick={togglePlayback}>{simulating?'停止版本预演':'播放版本预演'}</button>
    {error&&<small role="alert">{error}</small>}
  </div>;
  return <section className="web-scene-editor" aria-label="页面内场景编辑器" tabIndex={-1} onKeyDown={event=>{
    if((event.ctrlKey||event.metaKey)&&/^[zy]$/i.test(event.key))historyKey(event,{...history,travel:travelScene});
  }}>
  {reviewMessage&&<p role="status">{reviewMessage}</p>}
  <header className="web-scene-heading"><strong className="web-scene-title">场景编辑</strong><span className="web-scene-state">{objects.length} 个对象{objects.length!==visibleObjectCount?` · ${objects.length-visibleObjectCount} 已隐藏`:''} · {savePending?'正在保存 · 仍可编辑':incomingSaveConflict?'未保存 · 版本冲突 · 草稿已保留':groupPending?'组合名待确认':dirty?'未保存':parsed.success?'已保存':'空白场景'}</span><small aria-label="建模渲染引擎">{engine==='blender'?'Blender 本地渲染':'Three.js 浏览器渲染'}{engineNotice?` · ${engineNotice}`:''}</small>{onMultiModalReview&&<small aria-label="视觉复核模型">复核模型 · {reviewModelName||'当前 Agent 模型'}{reviewRound?` · 第 ${reviewRound} 轮`:''}</small>}</header>
  {bridge&&projectId&&revision&&bridge.startCreativeTask&&<CreativeTaskPanel captureAdoptionGuard={()=>{const generation=draftGeneration.current;return()=>generation===draftGeneration.current}} canAdopt={()=>creativeAdoptionAllowed.current} adopt={creativeAdopt?adoptCreativeRevision:undefined} onBusy={creativeOnBusy} flush={creativeFlush} key={projectId+node.id} bridge={bridge} projectId={projectId} nodeId={node.id} baseRevision={revision} route={creativeRoute} disabled={incomingSaveConflict||savePending||disabled||dirty||simulating||recording||reviewing||groupPending||reviewActive} request={String(node.params.sourceRequest??node.params.prompt??'')}/>}
  {enginePicker?.(disabled||simulating||recording||reviewing)}
  {engine==='blender'&&<>
   <p>Blender 导出请使用下方生产面板；关闭页面不取消宿主任务，取消须使用生产面板的宿主取消按钮。Three 视口仅近似材质，灯光仍为编辑预览灯，不代表最终 Blender 灯光。</p>
   <details><summary>雨夜末班车 · 原创简报</summary><p>{RAIN_NIGHT_BRIEF}</p><p>手工编写的辅助建模示例，不是自然语言模型自动生成；不会自动执行或覆盖已保存计划。</p></details>
   <div role="group" aria-label="辅助建模示例">
    <button type="button" disabled={disabled||simulating||recording||reviewing||reviewActive||groupPending} onClick={()=>{if(!objects.length||window.confirm('将当前场景替换为雨夜示例草稿？可撤销，保存前不影响已保存计划。'))loadDraft(createRainNightExample())}}>载入雨夜末班车示例（辅助建模）</button>
    <button type="button" disabled={disabled||simulating||recording||reviewing||reviewActive||groupPending} onClick={()=>{try{loadDraft(buildBlenderStarter(currentPlan(),'character'))}catch(e){setError(e instanceof Error?e.message:'无法追加样例')}}}>追加人物简便样例</button>
    <button type="button" disabled={disabled||simulating||recording||reviewing||reviewActive||groupPending} onClick={()=>{try{loadDraft(buildBlenderStarter(currentPlan(),'environment'))}catch(e){setError(e instanceof Error?e.message:'无法追加样例')}}}>追加环境简便样例</button>
   </div>
   {bridge&&projectId&&revision&&<BlenderProductionPanel plan={initial} projectId={projectId} nodeId={node.id} baseRevision={revision} bridge={bridge} disabled={incomingSaveConflict||!parsed.success||!visibleObjectCount||dirty||groupPending||disabled||exportBlocked||simulating||recording||reviewing||reviewActive} onRestore={loadDraft} onVideo={onProductionVideo}/>}
  </>}
  <div className="web-scene-toolbar" role="toolbar" aria-label="建模操作">
   <div className="web-scene-action-group" role="group" aria-label="场景草稿历史">
    <button type="button" disabled={!history.undo} data-scene-group-action="cancel" title="撤销未保存的编辑 (Ctrl / ⌘ Z)" onClick={()=>travelScene(false)}>撤销场景</button>
    <button type="button" disabled={!history.redo} data-scene-group-action="cancel" title="重做未保存的编辑 (Ctrl / ⌘ Shift Z 或 Ctrl / ⌘ Y)" onClick={()=>travelScene(true)}>重做场景</button>
   </div>
   <div className="web-scene-action-group" role="group" aria-label="场景预演">
    <button className="web-scene-play" type="button" disabled={!canPreviewScene({disabled,recording,dirty,viewportReady,visibleObjectCount,parsed:parsed.success})} onClick={togglePlayback}>{simulating?<Pause size={14} aria-hidden="true"/>:<Play size={14} aria-hidden="true"/>}{activeCameraMotion(cameraRig)?simulating?'停止镜头预演':'播放镜头预演':simulating?'暂停模拟':'播放物理模拟'}</button>
    <button type="button" disabled={disabled||recording||!objects.length} onClick={resetPlayback}><RotateCcw size={14} aria-hidden="true"/>重置模拟</button>
    <button type="button" disabled={disabled||simulating||recording||!viewportReady} title="保存当前场景及全部机位，不执行生成" data-scene-group-action="save" onClick={saveCamera}><Camera size={14} aria-hidden="true"/>保存当前机位（不导出）</button>
   </div>
   {(onMultiModalReview||onVisualReview)&&<div className="web-scene-review-actions">
    <div className="web-scene-action-group" role="group" aria-label="场景截图复核">
     <button type="button" disabled={disabled||reviewActive||reviewDisabled||dirty||groupPending||simulating||recording||reviewing||!viewportReady} onClick={()=>void visualReview()}><ScanEye size={14} aria-hidden="true"/>{reviewing?'多模态模型复核中…':reviewDisabled?'请先处理待审阅方案':reviewRound?`截图复核 · 第 ${reviewRound+1} 轮`:'截图复核'}</button>
     {onMultiModalReview&&(reviewActive?<button className="web-scene-stop" type="button" onClick={onStopReview}><Square size={14} aria-hidden="true"/>停止优化</button>:<button type="button" aria-describedby={reviewHintId} disabled={disabled||reviewDisabled||dirty||groupPending||simulating||recording||reviewing||!viewportReady||!visibleObjectCount} onClick={()=>void visualReview(true)}>连续截图优化</button>)}
    </div>
    {onMultiModalReview&&<small id={reviewHintId}>连续优化会逐轮调用当前模型，并自动更新本节点场景；可随时停止。</small>}
   </div>}
   {engine==='three'&&<div className="web-scene-export-actions" role="group" aria-label="场景视频导出">
    {recording&&<small role="status">正在导出 MP4…</small>}
    <button type="button" disabled={disabled||exportBlocked||simulating||recording||dirty||groupPending||!viewportReady||!visibleObjectCount||!onVideo||!sceneMp4Mime()} onClick={()=>void exportVideo()}><Download size={14} aria-hidden="true"/>导出场景MP4到画布</button>
    {recording&&<button className="web-scene-stop" type="button" onClick={()=>recorderAbort.current?.abort()}>取消MP4导出</button>}
   </div>}
  </div>
  <div className="web-scene-layout">
   <SceneObjectTree objects={objects} selected={selected} disabled={disabled||simulating||recording} onSelect={selectObject} onToggle={toggleObject} onClear={clearObjects}/>
   <div className="web-scene-stage">
    <SceneGizmoTools tools={tools} onChange={setTools} grouped={Boolean(object?.bodyGroup)} disabled={disabled||simulating||recording||reviewing||reviewActive} />
    <div className="web-scene-viewport-wrap"><div className="web-scene-viewport" ref={host}/>
     {!visibleObjectCount&&<div className="web-scene-empty" role="status"><span aria-hidden="true">＋</span><strong>{objects.length?'全部对象已隐藏':'从空白场景开始'}</strong><p>{objects.length?'在对象树中点击眼睛图标，重新显示物体。':'展开「组合模型」设置尺寸，或从「添加道具」选择基础形状。'}</p></div>}
    </div>
    <p className="web-scene-navigation">{output?`${output.aspectRatio} · ${sceneOutputSize(output).width} × ${sceneOutputSize(output).height} · `:'跟随视口 · '}拖动环绕 · 滚轮缩放 · 点击选择</p>
   </div>
   <SceneInspector versions={versionPanel?active=>versionPanel(dirty||groupPending||disabled||recording||simulating||reviewing,active):undefined} history={reviewHistory} properties={<fieldset className="web-scene-properties" disabled={disabled||simulating||recording}><legend>场景与物体属性</legend>
    {bridge&&projectId&&<AssetAgentPanel key={projectId+node.id} bridge={bridge} projectId={projectId} objects={objects} selected={selected} disabled={disabled||simulating||recording||reviewing||reviewActive||groupPending} onApply={update}/>}
    <BlenderSceneSettings plan={currentPlan()} selected={selected} disabled={disabled||simulating||recording||reviewing||reviewActive||groupPending} onChange={next=>{remember();setDraftBase(next);setObjects(next.objects);setDirty(true);setError('')}}/>
    <SceneGroups key={`groups:${projectId}:${node.id}`} objects={objects} selected={selected} disabled={disabled||simulating||recording||reviewing||reviewActive} motions={draftBase.objectMotions} events={events} onApply={update}/>
    <SceneAssembly key={`assembly:${projectId}:${node.id}`} objects={objects} selected={selected} motions={draftBase.objectMotions} disabled={disabled||simulating||recording||reviewing||reviewActive}
      onApply={(next,index)=>{update(next);setSelected(index);setError('')}} />
    {object&&<ScenePrecision key={`precision:${projectId}:${node.id}`} objects={objects} selected={selected} motions={draftBase.objectMotions} disabled={disabled||simulating||recording||reviewing||reviewActive} onApply={next=>{update(next);setError('')}} />}
    <label>添加道具<select aria-label="添加场景物体" disabled={objects.length>=32} value="" onChange={e=>{if(!e.target.value||objects.length>=32)return;const item=webModelingPlanSchema.parse({version:1,objects:[{name:`${labels[e.target.value as keyof typeof labels]} ${objects.length+1}`,shape:e.target.value}]}).objects[0];update([...objects,item]);setSelected(objects.length)}}><option value="">选择基础形状…</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>天空颜色<input aria-label="场景天空颜色" type="color" value={background} onChange={e=>{setBackground(e.target.value);markEdited()}}/></label>
    <fieldset className="web-scene-output"><legend>画幅与输出</legend>
     <label>画幅<select aria-label="场景输出画幅" value={output?.aspectRatio??'viewport'} onChange={e=>{setOutput(e.target.value==='viewport'?undefined:{aspectRatio:e.target.value as SceneOutput['aspectRatio'],resolution:output?.resolution??'720p'});markEdited();setError('')}}>
      <option value="16:9">横屏 16:9</option><option value="9:16">竖屏 9:16</option><option value="1:1">方形 1:1</option><option value="viewport">跟随视口（旧版）</option>
     </select></label>
     {output&&<label>清晰度<select aria-label="场景输出清晰度" value={output.resolution} onChange={e=>{setOutput({...output,resolution:e.target.value as SceneOutput['resolution']});markEdited();setError('')}}><option value="720p">720p</option><option value="1080p">1080p</option></select></label>}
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
     onDuration={seconds=>{setDuration(seconds);markEdited()}}
     onEasing={easing=>{const rig=currentViewRig();changeCameraRig({...rig,cameras:rig.cameras.map(item=>item.id===rig.activeCameraId&&item.motion?{...item,motion:{...item.motion,easing}}:item)})}} onAddWaypoint={()=>{try{const rig=currentViewRig(),next=addCameraWaypoint(rig),oldPoints=activeCameraMotion(rig)?.waypoints??[],points=activeCameraMotion(next)?.waypoints??[];changeCameraRig(next,points.findIndex(point=>!oldPoints.some(old=>old.at===point.at)))}catch(error){setError(error instanceof Error?error.message:'无法添加关键帧')}}}
     onFollow={objectIndex=>changeCameraRig(setCameraFollowSubject(currentViewRig(),objectIndex===undefined?undefined:{index:objectIndex,position:objects[objectIndex].location}))}
     onRemoveWaypoint={index=>{const rig=currentViewRig();changeCameraRig(removeCameraWaypoint(rig,index),'start')}}
     onWaypointTime={(index,seconds)=>{const rig=currentViewRig();changeCameraRig(setCameraWaypointTime(rig,index,seconds/duration))}}/>
    {referencePanel}
    {object?<>
     <label>场景对象<select aria-label="选中场景物体" value={selected} onChange={e=>selectObject(Number(e.target.value))}>{objects.map((item,index)=><option key={index} value={index}>{item.name}</option>)}</select></label>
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
     <label>拖拽操作<select aria-label="物体拖拽模式" value={mode} onChange={e=>setTools({...tools,mode:e.target.value as typeof mode,clean:false})}><option value="translate">移动</option><option value="rotate">旋转</option><option value="scale">缩放</option></select></label>
     {(['location','rotation','scale']as const).map(key=><div className="web-scene-vector" key={key}><strong>{({location:'位置',rotation:'旋转（弧度）',scale:'尺寸'})[key]}</strong><div>{object[key].map((value,axis)=><label key={axis}>{'XYZ'[axis]}<input aria-label={`${key} ${'XYZ'[axis]}`} type="number" min={key==='scale'?.01:-20} max={key==='scale'?WEB_SCENE_MAX_SCALE:20} step={.1} value={value} onChange={e=>{const v=Number(e.target.value);if(!Number.isFinite(v))return;const next=[...object[key]];next[axis]=v;field(key,next)}}/></label>)}</div></div>)}
     <label>颜色<input type="color" value={object.color} onChange={e=>field('color',e.target.value)}/></label>
     <label>粗糙度<input type="range" min={0} max={1} step={.05} value={object.roughness} onChange={e=>field('roughness',Number(e.target.value))}/></label>
     <details className="web-scene-physics"><summary>物理属性</summary>
      <label>物理类型<select aria-label="物体物理类型" value={object.bodyType??'dynamic'} onChange={e=>field('bodyType',e.target.value)}><option value="dynamic">动态刚体（受重力影响）</option><option value="fixed">固定物体（场地／墙体）</option></select></label>
      <label>复合刚体分组<input aria-label="复合刚体分组" maxLength={60} value={pendingGroup?.index===selected?pendingGroup.value:object.bodyGroup??''} placeholder="留空为独立刚体"
       onChange={e=>{++draftGeneration.current;creativeAdoptionAllowed.current=false;const next={index:selected,value:e.target.value,object};groupDraftRef.current=next;setGroupDraft(next)}}
       onBlur={e=>{if(!(e.relatedTarget instanceof Element&&e.relatedTarget.closest('[data-scene-group-action]')))commitGroupDraft()}}
       onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();clearGroupDraft();setError('')}else if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();commitGroupDraft()}}}/>
      </label>
      <small>同组物体一起运动；组名在离开输入框、按 Enter、保存或切换物体时整次确认，Esc 取消；输入中不会改变成员。已有轨迹或冲量的组合须保留成员及物理类型，也不能加入新成员；普通材质属性仍可编辑。</small>
      <label>摩擦力<input aria-label="物体摩擦力" type="number" min={0} max={2} step={.05} value={object.friction??.6} onChange={e=>field('friction',Number(e.target.value))}/></label>
      <label>碰撞弹性<input aria-label="物体碰撞弹性" type="number" min={0} max={1} step={.05} value={object.restitution??.25} onChange={e=>field('restitution',Number(e.target.value))}/></label>
     </details>
     <button type="button" className="web-scene-delete" onClick={deleteObject}>删除选中物体</button>
     </fieldset>
    </>:<p className="web-scene-properties-empty">添加物体后，这里显示位置、尺寸、材质与物理属性。</p>}
   </fieldset>}/>
  </div>
  <footer className="web-scene-footer"><div><button type="button" disabled={incomingSaveConflict||savePending||disabled||simulating||recording||(!dirty&&!groupPending)} data-scene-group-action="save" onClick={()=>saveScene()}>保存场景计划（不执行）</button><button type="button" disabled={disabled||recording||(!incomingSaveConflict&&!dirty&&!groupPending&&!history.undo&&!history.redo)} data-scene-group-action="cancel" onClick={discardChanges}>放弃未保存调整</button></div>
   <div className="web-scene-footer-status">{incomingSaveConflict&&<><p role="alert">其他页面的场景已确认落库，当前草稿与撤销/重做已保留；为防覆盖已暂停保存。可先下载草稿副本，再明确放弃未保存调整以载入已确认版本。</p><button type="button" data-scene-group-action="download" onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({projectId,nodeId:node.id,baseRevision:historySource.current.revision,plan:currentPlan(),pendingGroup:pendingGroup?{index:pendingGroup.index,object:pendingGroup.object,value:pendingGroup.value}:undefined},null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='scene-draft.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}>下载当前场景草稿副本</button></>}{saveError&&<p role="alert">{saveError}</p>}{saveNotice&&!groupPending&&<small>{saveNotice}</small>}{error?<p role="alert">{error}</p>:<small>{previewNotice|| (dirty?'场景有未保存调整，可先预演；导出前请保存。':'先保存场景与机位，再导出 MP4。')}</small>}
    <details className="web-scene-help"><summary>预演与导出说明</summary><div><p>球体与苹果采用包围球，其他道具采用包围盒碰撞。重力、地面与时长沿用当前草案。隐藏物体不出现在画面与导出中，但仍参与碰撞；锁定仅防止编辑，不会冻结物理运动。镜头预演使用当前草案的对象、机位和关键帧，停止后返回编辑视角；导出使用已保存的场景计划。固定画幅按所选分辨率导出，预览完整显示输出区域；跟随视口模式使用当前视口尺寸。导出时请保持页面可见。</p><small>支持多机位、连续曲线运镜、主体跟随、基础几何与刚体预演；照片重建、角色骨骼与表情编辑尚未接入。</small></div></details>
   </div>
  </footer>
 </section>
}
