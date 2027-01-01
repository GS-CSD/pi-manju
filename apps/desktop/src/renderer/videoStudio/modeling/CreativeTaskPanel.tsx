import {modelCameraReworkProblem} from '../../../canvas/scene/modelCameraRework';
import {sceneReviewCanonical}from '@jarvis/runtime/videoStudio/browser';
import './creativeTaskPanel.css';
import {Maximize2,Download,Clapperboard} from 'lucide-react';
import {creativeObjectLabel,creativeRoleLabels} from './creativeReviewLabels';
import {CreativeImageLightbox} from './CreativeImageLightbox';
import {CreativeFrameComparison} from './CreativeFrameComparison';
import {creativeCameraInputProblem} from './creativeCameraInput';
import {useEffect,useLayoutEffect,useState,useRef} from 'react';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import type {CreativeStart,CreativeTask} from '../../../canvas/execution/creativeTaskAdapter';
import {blenderProductionArtifactUrl} from './BlenderProductionPanel';
export type CreativeRoute=Pick<CreativeStart,'engine'|'model'|'thinkingLevel'>;
export function CreativeTaskPanel({bridge,projectId,nodeId,baseRevision,route,disabled,flush,adopt,canAdopt,captureAdoptionGuard,onBusy,request:initial}:{
 adopt?:(projectId:string,expectedRevision:string,desiredRevision:string,canAdopt?:()=>boolean)=>Promise<unknown>;canAdopt?:()=>boolean;captureAdoptionGuard?:()=>()=>boolean;onBusy?:(busy:boolean)=>void;flush?:()=>Promise<unknown>;bridge:VideoStudioBridge;projectId:string;nodeId:string;baseRevision:string;route?:CreativeRoute;disabled:boolean;request:string
}){
 const [expanded,setExpanded]=useState(false);
 const configuration=useRef<HTMLDetailsElement>(null);
 const panel=useRef<HTMLDetailsElement>(null);
 const savedRevision=useRef(baseRevision);savedRevision.current=baseRevision;
 const adoptionScope=useRef({disabled,canAdopt,captureAdoptionGuard});adoptionScope.current={disabled,canAdopt,captureAdoptionGuard};
 const adoptionBlocked=useRef(false);
 const [maxModelCalls,setMaxModelCalls]=useState<number|null>(null);
 const [adoptAttempt,setAdoptAttempt]=useState(0);
 const imageEpoch=useRef(0);
 const [image,setImage]=useState<{key:string;url:string;digest:string;ready:boolean}>();
 const [imageError,setImageError]=useState('');

 const [request,setRequest]=useState(initial),[authorized,setAuthorized]=useState(false),[preview,setPreview]=useState(false);
 const [visualAuthorized,setVisualAuthorized]=useState(false);const visualApproval=useRef('');
 const previewApproval=useRef('');
 const [task,setTask]=useState<CreativeTask>(),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const [readError,setReadError]=useState(''),[adoptError,setAdoptError]=useState('');
 const [choice,setChoice]=useState<{taskId:string;role:'character'|'environment'|'props'|'lighting'|'motion'}>(),[feedback,setFeedback]=useState('');
 const roles=[...new Set([...(task?.dossier.direction?.roles??[]),...(task?.dossier.failedRoles??[]),...(task?.dossier.branches.map(b=>b.role)??[])])];
 const preferred=roles.find(r=>task?.dossier.failedRoles?.includes(r))??roles.find(r=>!task?.dossier.branches.some(b=>b.role===r))??roles[0];
 const role=choice&&choice.taskId===task?.id&&roles.includes(choice.role)?choice.role:preferred;
 const [reviewed,setReviewed]=useState(''),[reviewRevision,setReviewRevision]=useState('');
 const [reviewPending,setReviewPending]=useState(false),[proofMissing,setProofMissing]=useState(false);
 const reviewInFlight=useRef(false);
 const reviewEpoch=useRef(0);
 const reviewScope=useRef({projectId,nodeId,baseRevision,disabled});reviewScope.current={projectId,nodeId,baseRevision,disabled};
 const [assetProvider,setAssetProvider]=useState<'polyhaven'|'ambientcg'>('polyhaven');
 const [hdriRequest,setHdriRequest]=useState('');
 const [offlineModels,setOfflineModels]=useState(false);
 const [assetEnabled,setAssetEnabled]=useState(false),[assetOnline,setAssetOnline]=useState(false);
 const [localJson,setLocalJson]=useState('');
 const [objects,setObjects]=useState(''),[colorOnly,setColorOnly]=useState(false);
 useEffect(()=>{
  let disposed=false,timer:ReturnType<typeof setTimeout>;
  // Capture before the task read, and retain the veto across automatic polls.
  const unchanged=adoptionScope.current.captureAdoptionGuard?.()??(()=>true);
  async function read(){
   let value:CreativeTask|undefined;
   try{value=await bridge.getCreativeTask?.({projectId,nodeId});}
   catch{if(!disposed)setReadError('创作任务读取失败。');return;}
   if(disposed)return;
   if(!unchanged())adoptionBlocked.current=true;
   setTask(value);setReadError('');setAdoptError('');
   // A terminal no-write task (for example an unauthorized archived request)
   // has no host project revision to adopt. Use the live editor revision.
   if(value&&value.status!=='running'&&!value.settling&&value.currentRevision!==value.baseRevision
     &&value.currentRevision!==savedRevision.current&&adopt){
    // The database owns the final synchronous check immediately before changing
    // its CAS token and project. A clean project alone cannot see scene drafts.
    const expected=savedRevision.current;
    const allowed=()=>!disposed&&!adoptionBlocked.current&&unchanged()&&savedRevision.current===expected&&!adoptionScope.current.disabled&&adoptionScope.current.canAdopt?.()!==false;
    try{
     if(!allowed())throw Error('LOCAL_SCENE_DRAFT');
     let desired=value.currentRevision;
      // A navigation-only save may advance the head after this task. The DB
      // still enforces clean-editor/CAS checks; require the exact assembly node.
      if(value.dossier.assemblyEditKey&&bridge.getStoredProject){
       const record=await bridge.getStoredProject(projectId);
       if(!allowed())throw Error('LOCAL_SCENE_DRAFT');
       if(record?.project.headRevision===expected){
        const node=record.project.graph.nodes.find(n=>n.id===nodeId);
        if(node){const{creativeReview,creativeReviewHistory,...params}=node.params;
         const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(sceneReviewCanonical({params,inputs:node.inputs,providerBinding:node.providerBinding})));
         const digest=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
         if(!allowed())throw Error('LOCAL_SCENE_DRAFT');
         if(digest===value.dossier.assemblyEditKey)desired=expected;
        }
       }
      }
      await adopt(projectId,expected,desired,allowed);
    }
    catch(cause){if(!disposed){
     if(!unchanged())adoptionBlocked.current=true;
     const conflict=!allowed()||(cause instanceof Error&&/LOCAL_SCENE_DRAFT|本地有未保存编辑|后台项目版本不符/.test(cause.message));
     setAdoptError('创作任务已读取，但采用后台保存版本失败。'+(conflict?'场景草稿或项目版本存在冲突。':'')+'本地编辑已保留，现有撤销/重做记录未清除。可继续编辑；若要采用后台版本，请先点击「放弃未保存调整」，再点击「重新核对并采用后台版本」。');
    }}
   }
   if(disposed)return;
   if(value?.status==='running'||value?.settling)timer=setTimeout(read,1500);
  }
  void read();return()=>{disposed=true;clearTimeout(timer)};
 },[bridge,projectId,nodeId,pending,adoptAttempt]);
 const [frameChoice,setFrameChoice]=useState<{taskId:string;frame:number}>();
 const frame=task?.dossier.sample?.frames?.find(f=>frameChoice?.taskId===task.id&&f.frame===frameChoice.frame)??task?.dossier.sample?.frames?.[0];
 const framePng=frame?.png??task?.dossier.sample?.png;
 const sampleKey=framePng?JSON.stringify([projectId,nodeId,baseRevision,task?.id,task?.dossier.sample?.id,framePng,frame?.frame,frame?.pngDigest,frame?.cameraKey]):'';
 const liveSampleKey=useRef(sampleKey);liveSampleKey.current=sampleKey;
 const approvalScope=JSON.stringify([projectId,nodeId,baseRevision,task?.id,frame?.frame,request,feedback,role,objects,colorOnly,offlineModels,localJson,assetEnabled,assetOnline,assetProvider,hdriRequest,route,maxModelCalls,disabled]);
 useLayoutEffect(()=>{setAuthorized(false);setPreview(false);previewApproval.current='';setVisualAuthorized(false);visualApproval.current='';},[approvalScope]);
 const submissionEpoch=useRef(0);
 const submissionScope=JSON.stringify([projectId,nodeId,baseRevision,task?.id,frame?.frame,request,feedback,role,objects,colorOnly,offlineModels,localJson,assetEnabled,assetOnline,assetProvider,hdriRequest,route,maxModelCalls]);
 // Monotonic invalidation: returning to a previous revision or enabled state
 // cannot revive an authorization captured before an asynchronous save/read.
 useLayoutEffect(()=>{++submissionEpoch.current;return()=>{++submissionEpoch.current;};},[bridge,submissionScope,disabled]);
 const liveSubmissionScope=useRef(submissionScope);liveSubmissionScope.current=submissionScope;
 const unavailable=Boolean(frame&&task?.dossier.pixelCheckFailures?.some(f=>f.frame===frame.frame));
 // Invalidate preflight work synchronously at commit/unmount. A new component
 // owns different refs and cannot invalidate an old instance by rerendering it.
 useLayoutEffect(()=>{
  ++reviewEpoch.current;reviewInFlight.current=false;setReviewPending(false);
  return()=>{++reviewEpoch.current;};
 },[bridge,projectId,nodeId,sampleKey]);
 useEffect(()=>{
  setReviewed('');setReviewRevision('');setProofMissing(false);
  const generation=++imageEpoch.current,controller=new AbortController();let objectUrl:string|undefined;
  setImage(undefined);setImageError('');
  const source=blenderProductionArtifactUrl(framePng);
  if(!sampleKey||!source)return;
  void(async()=>{
   try{
    const response=await fetch(source,{signal:controller.signal,cache:'no-store'});
    if(!response.ok)throw Error('image');
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength>64*1024*1024)throw Error('image');
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    const digest=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    if(frame?.pngDigest&&frame.pngDigest!==digest)throw Error('image changed');
    objectUrl=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
    const decoded=new Image();decoded.src=objectUrl;await decoded.decode();
    if(!decoded.naturalWidth||!decoded.naturalHeight)throw Error('image');
    if(generation!==imageEpoch.current||controller.signal.aborted)return;
    setImage({key:sampleKey,url:objectUrl,digest,ready:false});
   }catch(cause){if(generation===imageEpoch.current&&!controller.signal.aborted)setImageError(cause instanceof Error&&cause.message==='image changed'?'小样图片已被替换，摘要与原产物证明不符；不能认可、送审或返工。':'小样未能加载和解码，不能记录已查看。');}
  })();
  return()=>{++imageEpoch.current;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl)};
 },[sampleKey]);
 useEffect(()=>{setExpanded(false);},[sampleKey]);
 useEffect(()=>{if(task?.dossier.sample?.status==='succeeded'&&panel.current)panel.current.open=true;},[task?.id,task?.dossier.sample?.status]);
 const imageReady=Boolean(image?.ready&&image.key===sampleKey);
 const busy=pending||task?.status==='running'||Boolean(task?.settling);
 useEffect(()=>{onBusy?.(busy);return()=>onBusy?.(false)},[busy,onBusy]);
 async function start(rework=false,local=false){
  const submission=submissionScope,epoch=submissionEpoch.current;
  const approvedModel=authorized;
  const approvedPreview=preview&&previewApproval.current===approvalScope,approvedVisualReview=visualAuthorized&&visualApproval.current===approvalScope;setAuthorized(false);setPreview(false);previewApproval.current='';setVisualAuthorized(false);visualApproval.current='';
  if(disabled||busy){setError('当前场景不可提交，请重新核对版本与授权。');return;}
  if(approvedVisualReview&&!route){setError('请先在原 Agent 入口选择支持图片输入的模型。');return;}
  if(rework&&unavailable){setError('当前帧检查不可用，不能用于审片或返工。请核对原产物或重新生成小样。');return;}
  if(rework&&!role){setError('请选择本任务的返工分支。');return;}
  const assetRework=Boolean(rework&&task?.dossier.branches.length===1&&task.dossier.branches[0].source==='asset');
  if((offlineModels||assetRework)&&(local||approvedModel)){setError('本地现成模型模式不同时调用模型或人工计划。');return;}
  if(assetRework){const plan=task?.dossier.branches[0].plan;if(plan){const problem=modelCameraReworkProblem(plan);if(problem){setError(problem);return;}}}
  if(assetRework&&(colorOnly||role!=='props'||!imageReady)){setError('现成模型目前仅支持已看图后的道具分支静态镜头返工。');return;}
  if(offlineModels&&!assetEnabled){setError('请明确启用素材 Agent。');return;}
  if(!route&&approvedModel&&!local){setError('请先在原 Agent 入口选择模型。');return;}
  let localPlan:CreativeStart['localPlan'];
  if(local){
   try{localPlan=JSON.parse(localJson)}catch{setError('离线分支数据不是有效 JSON，请检查格式后重试。');return;}
   const problem=creativeCameraInputProblem(localPlan);
   if(problem){setError(problem);return;}
  }
  adoptionBlocked.current=false; // An explicit new task owns a new read lifecycle.
  setError('');setPending(true);
  try{const flushed=await flush?.();if(flushed===false||submissionEpoch.current!==epoch||liveSubmissionScope.current!==submission)throw Error('STALE');const expectedRevision=reviewRevision||baseRevision;const saved=await bridge.getStoredProject?.(projectId);if(submissionEpoch.current!==epoch||liveSubmissionScope.current!==submission||saved&&(saved.project.id!==projectId||saved.project.headRevision!==expectedRevision))throw Error('STALE');
   setTask(await bridge.startCreativeTask?.({projectId,nodeId,baseRevision:expectedRevision,...(route??{engine:'pi' as const,model:{provider:'unconfigured',id:'unconfigured'}}),
    ...(!rework&&hdriRequest.trim()?{hdriRequest:hdriRequest.trim()}:{}),...((offlineModels||assetRework)?{offlineModels:true}:{}),assetPolicy:{enabled:assetEnabled,online:assetOnline,...(assetProvider==='ambientcg'?{provider:'ambientcg' as const}:{}),resolution:'2k'},
    request:rework&&task?task.dossier.request:request,authorizedModel:local?false:approvedModel,parallelRoles:true,approvedPreview,approvedVisualReview,
    ...(local?{localPlan}:{}),
    policy:{maxToolCalls:24,maxModelCalls,noProgressLimit:3,maxRepairs:2,maxDurationMs:600000},
    ...(rework&&task?{previousTaskId:task.id,feedback:{role:role!,note:feedback,objectNames:objects.split(',').map(x=>x.trim()).filter(Boolean),frames:imageReady&&frame?[frame.frame]:[],mode:colorOnly?'color':'branch'}}:{})}));
  }catch(cause){const code=cause instanceof Error?cause.message:'';setError(code.includes('MODEL_CAMERA_REWORK_RANGE')?'镜头调整幅度仅支持5%～30%，当前计划与旧小样未改变。':code.includes('PREVIEW_EVIDENCE_CHANGED')?'小样图片已被替换或产物证明不符，不能审片或返工。请核对原产物。':code.includes('BASE_PLAN_CHANGED')?'父任务与当前计划不一致，请选择新的基础任务。当前编辑已保留。':'任务未开始或版本已变化。请保留编辑，核对项目保存状态及原任务。');}finally{setPending(false);}
 }
 async function review(accepted:boolean){
  if(!task||!bridge.reviewCreativeTask||disabled||unavailable||!imageReady||!image)return;
  if(reviewInFlight.current||proofMissing)return;
  reviewInFlight.current=true;
  const scope=reviewScope.current,key=sampleKey,generation=reviewEpoch.current;
  const valid=()=>reviewEpoch.current===generation&&liveSampleKey.current===key;
  setReviewPending(true);setError('');
  try{
   // Reopening may advance the saved revision without changing the sample. Read
   // once on explicit review; never save edits here or retry a rejected review.
   const saved=await bridge.getStoredProject?.(projectId);
   const live=reviewScope.current;
   if(!valid())return;
   if(!saved||saved.project.id!==projectId||live.disabled||live.projectId!==scope.projectId||live.nodeId!==scope.nodeId
     ||live.baseRevision!==scope.baseRevision||liveSampleKey.current!==key)throw Error('STALE');
   const result=await bridge.reviewCreativeTask({projectId,nodeId,taskId:task.id,baseRevision:saved.project.headRevision,
    seenImage:true,imageDigest:image.digest,accepted,note:feedback||'人工查看当前小样',objectNames:objects.split(',').map(x=>x.trim()).filter(Boolean),frames:frame?[frame.frame]:[]});
   if(!valid()||reviewScope.current.projectId!==scope.projectId||reviewScope.current.nodeId!==scope.nodeId||liveSampleKey.current!==key)return;
   setReviewRevision(result.baseRevision);setReviewed(frame?`已记录人工${accepted?'认可':'否决'}第 ${frame.frame} 帧（仅此帧），保留本版`:(accepted?'已记录人工认可小样':'已记录人工否决，保留本版'));
  }catch(cause){if(valid()){
   const missing=cause instanceof Error&&cause.message.includes('PREVIEW_PROOF_REQUIRED');setProofMissing(missing);
   setError(missing?'旧小样缺少产物证明，请重新预览后再审片。原工程仍可下载。':'审片记录未保存，请核对当前已保存版本、小样和未保存编辑。');
  }}finally{if(valid()){reviewInFlight.current=false;setReviewPending(false);}}
 }
 return <details ref={panel} className="creative-task-panel"><summary>创作 Agent · 分支制作与小样审阅</summary>
 <details ref={configuration} className="creative-create" open={!task?.dossier.sample}><summary>创作需求与授权</summary>
 <p>保留原始需求，按导演规划、角色、环境、道具、灯光与动作分支制作。支持声明式网格，当前不保证人物高模或审美质量。角色会话最多并行2路，几何线程另计。未授权时不调用模型。</p>
 <label>原始创作需求<textarea value={request} disabled={busy||disabled} onChange={e=>setRequest(e.target.value)} style={{width:'100%',boxSizing:'border-box'}}/></label>
 <label><input type="checkbox" checked={offlineModels} disabled={busy||disabled} onChange={e=>setOfflineModels(e.target.checked)}/>本地逐对象检索 CC0，缺项则本机建模（可追加；不调用大模型）</label>
  {offlineModels&&<p>逐件检索和核验真实网格、UV与材质；无适配缓存时，可用可信曲线工具补建成人、花瓶、碗、台灯。来源逐件标明，支持保留既有对象再追加；其他缺项会停止并提示。按包围盒安排间距，识别明确悬浮与旋转。有限本地词法，不是任意故事推理；程序人物不是扫描高模、骨骼蒙皮或审美保证。</p>}
  <label><input type="checkbox" checked={authorized} disabled={busy||disabled} onChange={e=>setAuthorized(e.target.checked)}/>批准所选模型规划与分支制作，可能产生费用</label>
 <p>默认不限模型轮数；连续3轮没有工具活动会停止等待，仍受工具、返工和时间限制。可随时停止任务；小样和审片批准继续独立。</p>
 <label><input type="checkbox" aria-label="限制模型轮次" checked={maxModelCalls!==null} disabled={busy||disabled} onChange={e=>{setMaxModelCalls(e.target.checked?25:null);setAuthorized(false);setPreview(false);setVisualAuthorized(false);previewApproval.current='';visualApproval.current='';}}/>限制模型轮次（默认不限轮；工具和时间限制独立）</label>
 {maxModelCalls!==null&&<label>模型轮次上限<input aria-label="模型轮次上限" type="number" min="1" value={maxModelCalls} disabled={busy||disabled} onChange={e=>{const n=Number(e.target.value);if(Number.isSafeInteger(n)&&n>=1){setMaxModelCalls(n);setAuthorized(false);setPreview(false);setVisualAuthorized(false);previewApproval.current='';visualApproval.current='';}}}/></label>}
 <p>批准本机小样后，将从同一工程生成首／中／尾最多三张真实帧；不自动正式出片。每次审片仅记录当前显示并核验的帧。</p>
 <label><input type="checkbox" checked={preview} disabled={busy||disabled} onChange={e=>{previewApproval.current=e.target.checked?approvalScope:'';setPreview(e.target.checked)}}/>批准本机 Blender 小样，不含正式出片</label>
 <label><input type="checkbox" checked={visualAuthorized} disabled={busy||disabled||!route} onChange={e=>{visualApproval.current=e.target.checked?approvalScope:'';setVisualAuthorized(e.target.checked)}}/>仅本次：批准将原始需求与最多三张真实 Blender 帧发送给当前所选模型审片，可能产生费用（不自动改动或认可）</label>
 <label><input type="checkbox" checked={assetEnabled} disabled={busy||disabled} onChange={e=>setAssetEnabled(e.target.checked)}/>素材 Agent 自动匹配并绑定免费 CC0（优先缓存）</label>
 <label>自动材质来源<select aria-label="自动材质来源" value={assetProvider} disabled={busy||disabled} onChange={e=>setAssetProvider(e.target.value as 'polyhaven'|'ambientcg')}><option value="polyhaven">Poly Haven</option><option value="ambientcg">ambientCG（2K非金属三通道）</option></select></label>
 <label>HDRI 环境需求（可选）<input aria-label="HDRI 环境需求" maxLength={100} value={hdriRequest} disabled={busy||disabled} onChange={e=>setHdriRequest(e.target.value)}/></label>
  <p>留空不获取环境图；可写“摄影棚”“森林”“日落”等通用环境词。仅在素材授权范围内获取 CC0 1K HDRI，绑定世界光照并打包进工程；Three 视口不代表 HDRI 实渲效果。</p>
  <label><input type="checkbox" checked={assetOnline} disabled={busy||disabled||!assetEnabled} onChange={e=>setAssetOnline(e.target.checked)}/>允许素材 Agent 联网（仅使用公开目录及通用物体／材质词；不上传原文或工程）</label>
 <button type="button" disabled={busy||disabled||!request.trim()} onClick={()=>void start()}>保存需求并开始创作任务</button>
 <details><summary>离线声明式分支制作（人工输入）</summary>
 <p>输入 direction 与 branches JSON。分支来源用 manual。geometry 支持 lathe 旋转体、tube 变截面曲线、loft 水平截面放样；radii 定义各截面双半径，smoothSteps 细化连续轮廓，relief 用有界数值塑造局部起伏。不接受脚本或题材模板。最多两个本地工作线程共享预算，成功分支在局部失败时保留。此入口不把自然语言转换为模型。</p>
 <textarea aria-label="人工分支数据" value={localJson} onChange={e=>setLocalJson(e.target.value)} style={{width:'100%',boxSizing:'border-box'}}/>
 <button type="button" disabled={busy||disabled||!localJson.trim()} onClick={()=>void start(Boolean(task?.dossier.direction&&feedback.trim()),true)}>执行离线分支制作</button>
 </details>
 </details>
 {!route&&<p>尚未选择模型。不会使用示例替代创作。</p>}
 {error&&<p role="alert">{error}</p>}
 {readError&&<p role="alert">{readError}</p>}
 {adoptError&&<p role="alert">{adoptError}</p>}
 {adoptError&&<button type="button" disabled={busy||disabled||canAdopt?.()===false} onClick={()=>{adoptionBlocked.current=false;setAdoptAttempt(n=>n+1)}}>重新核对并采用后台版本</button>}
 {task&&<div className="creative-review-task" aria-live="polite">{task.dossier.sample?.status!=='succeeded'&&<section><p>{task.status} · 模型请求 {task.modelCalls} · 工具 {task.toolCalls}</p>
 <p>{task.message??task.error}</p><p>来源 · 用户原文 · {task.dossier.branches.some(b=>b.source==='model')?'含模型分支':task.dossier.branches.some(b=>b.source==='asset')?'逐对象素材 / 本机补建 · 本地词法（无模型调用）':'人工声明式分支'} · {task.dossier.sample?'本机小样 '+task.dossier.sample.status:'尚未渲染'}。{task.settling?'正在收尾，等待执行进程退出。':task.dossier.sample?.status==='succeeded'?'画面仍待人工审阅。':task.dossier.sample?.status==='cancelled'?'小样已取消，未发布产物，不可审片。':task.dossier.sample?.status==='failed'?'小样失败，未发布产物，不可审片。':'尚无可审阅的小样。'}</p>
</section>}
 {task.error==='NODE_AGENT_TASK_MODEL_ASSET_NO_MATCH'&&<p role="alert">未找到合规匹配模型。请改用明确的通用物体名称，检查是否已允许素材联网，或在离线时先确认缓存；未用基础几何替代，也未渲染。</p>}
 {task.error==='NODE_AGENT_TASK_LOCAL_MODEL_SIZE_BUDGET'&&<p role="alert">本次制作超过可安全存档的网格容量。请拆成较小任务或减少部件；已有计划未被替换，未渲染。</p>}
 {['NODE_AGENT_TASK_LOCAL_MODEL_UNSUPPORTED','NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY'].includes(task.error??'')&&<p role="alert">有对象尚不能由本地工具确认或补齐。请查看逐件缺项事件，并分别写明通用对象、数量和动作；未组装或渲染不完整场景。已有场景保持不变。</p>}
 {task.error==='NODE_AGENT_TASK_MODEL_MOTION_INTENT_AMBIGUOUS'&&<p role="alert">本地摆场发现动作矛盾，或无法确定肯定、否定与时间范围。请分别写明是否接地、是否悬浮、是否旋转；若是改口请明确“改为”。未检索、下载、提交场景计划或启动生产。此入口不是语言模型规划。</p>}
 {task.error==='NODE_AGENT_TASK_MODEL_CAMERA_REWORK_STATIC_REQUIRED'&&<p role="alert">当前本地镜头返工仅支持单机位静态计划。本场景含多机位或动作，请回场景编辑器调整并另行批准小样；原计划和旧图已保留。</p>}
 {task.error==='NODE_AGENT_TASK_MODEL_CAMERA_REWORK_RANGE'&&<p role="alert">镜头调整幅度仅支持5%～30%，当前计划与旧小样未改变。</p>}
 {task.error==='NODE_AGENT_TASK_PREVIEW_EVIDENCE_CHANGED'&&<p role="alert">小样图片已被替换或产物证明不符，不能审片或返工。请核对原产物。</p>}
 {task.error==='NODE_AGENT_TASK_MODEL_CAMERA_REWORK_INSTRUCTION_UNSUPPORTED'&&<p role="alert">此入口只支持完整的镜头拉近或拉远5%～30%指令，未修改计划。</p>}
 {task.error==='NODE_AGENT_TASK_CAMERA_CONFLICT_ACTIVE_CAMERA_ID'&&<p role="alert">机位组装冲突：activeCameraId 不在合并后的 cameras 中。请明确提交匹配的机位列表、活动机位和姿态；原项目已保留。</p>}
 {task.error==='NODE_AGENT_TASK_CAMERA_CONFLICT_CAMERA'&&<p role="alert">机位组装冲突：camera 姿态与活动机位不一致。请核对 motion 与 environment 的继承字段；原项目已保留。</p>}
 {task.dossier.visualReviewUnavailable&&<p role="alert">视觉模型审片未完成或原帧证据已失效；未取得可用结论，不自动重试、不认可或改动。</p>}
 {Boolean(task.dossier.pixelCheckFailures?.length)&&<section aria-label="帧检查不可用"><strong>渲染状态与帧检查分别记录</strong>{task.dossier.pixelCheckFailures?.map(f=><p role="alert" key={f.frame}>第 {f.frame} 帧检查不可用：图片或产物证明未通过当前核验。渲染任务状态仍为 {task.dossier.sample?.status}，不代表该帧可审阅、认可或送审；其他正常帧单独保留。</p>)}</section>}
 {Object.entries(task.dossier.roleErrors??{}).filter(([,code])=>code==='CONTEXT_BUDGET').map(([r])=><p role="alert" key={r}>{r}：上下文超过本地长度上限，本次角色未启动。请精简此分支或拆分任务，原成果已保留。</p>)}
 {task.error==='NODE_AGENT_TASK_CONTEXT_BUDGET'&&<p role="alert">需求和上下文超过本地长度上限，导演未启动。请精简需求或拆分任务。</p>}
 {Boolean(task.dossier.failedRoles?.length)&&<p>未完成分支：{task.dossier.failedRoles.join('、')}。保留上版内容，不作为本次制作成功。</p>}
 {task.dossier.assetEvents?.filter(e=>['missing','blocked','failed'].includes(e.phase)).map((e,i)=><p role="alert" key={i}>{e.message}</p>)}
 <div className="creative-review-layout"><section className="creative-review-preview" aria-label="小样预览"><header><Clapperboard size={18}/><strong>小样审阅</strong><span>本机 Blender · {frame?`第 ${frame.frame} 帧`:'当前画面'}</span></header>
 {task.dossier.sample?.frames&&<details className="creative-frame-jump"><summary>跳转帧</summary><label>审阅实际帧<select aria-label="审阅实际帧" value={frame?.frame} onChange={e=>setFrameChoice({taskId:task.id,frame:Number(e.target.value)})}>{task.dossier.sample.frames.map(f=><option key={f.frame} value={f.frame}>第 {f.frame} 帧</option>)}</select></label></details>}
 {task.dossier.sample?.frames&&<nav className="creative-frame-strip" aria-label="实渲帧切换">{task.dossier.sample.frames.map(f=><button type="button" key={f.frame} aria-pressed={frame?.frame===f.frame} onClick={()=>setFrameChoice({taskId:task.id,frame:f.frame})}>第 {f.frame} 帧</button>)}</nav>}
 {frame&&<p>当前为 Blender 实渲第 {frame.frame} 帧。认可仅记录当前显示并校验的帧；其他帧尚未审阅。人工判断与客观投影检查分别记录。</p>}
 {frame&&task.dossier.parent&&<CreativeFrameComparison bridge={bridge} projectId={projectId} nodeId={nodeId} parentId={task.dossier.parent} frame={frame}/>}
 <div className="creative-preview-stage">{image&&image.key===sampleKey&&<img key={sampleKey} alt="Blender 小样，待人工审阅" className="creative-main-image" src={image.url}
  onLoad={event=>{if(liveSampleKey.current===sampleKey&&image.key===sampleKey&&event.currentTarget.naturalWidth>0)setImage(value=>value?.key===sampleKey?{...value,ready:true}:value)}}
  onError={()=>{if(liveSampleKey.current!==sampleKey)return;setImage(value=>value?.key===sampleKey?undefined:value);setImageError('小样解码失败，不能记录已查看。')}}/>}
 </div>
 <button type="button" className="creative-zoom" disabled={!imageReady} onClick={()=>setExpanded(true)}><Maximize2 size={15}/>放大查看</button>
 {expanded&&imageReady&&image&&<CreativeImageLightbox src={image.url} frame={frame?.frame} onClose={()=>setExpanded(false)} onError={()=>{setExpanded(false);setImageError('小样解码失败，不能记录已查看。');setImage(undefined)}}/>}
 {imageError&&<p role="alert">{imageError}</p>}
 {task.dossier.sample?.blend&&<a className="creative-download" download href={blenderProductionArtifactUrl(task.dossier.sample.blend)}><Download size={15}/>保存可编辑工程</a>}
</section><aside className="creative-review-rail" aria-label="审片与返工"><header><strong>人工审片</strong><small>只记录当前显示并校验的帧</small></header> {task.dossier.sample?.status==='succeeded'&&<>
  <p>审片需要可核实的产物证明。旧版小样缺证明时需重新预览，仍可下载原工程。</p>
 <button type="button" disabled={busy||reviewPending||proofMissing||disabled||unavailable||!imageReady} onClick={()=>void review(true)}>我已看图，认可此小样</button>
 <button type="button" disabled={busy||reviewPending||proofMissing||disabled||unavailable||!imageReady||!feedback.trim()} onClick={()=>void review(false)}>我已看图，记录画面不合格</button>
 <p>{reviewed}</p>
 </>}

 <details className="creative-rework"><summary>标记问题与局部返工</summary>
 <p className="creative-task-id">任务版本 {task.id}{task.dossier.parent&&' · 保留上一版 '+task.dossier.parent}</p>
 <button type="button" onClick={()=>{if(configuration.current){configuration.current.open=true;configuration.current.scrollIntoView?.({block:'start'});}}}>设置本次返工授权</button><p>返工授权仅限本次提交。未批准小样时只保存计划，不自动渲染。</p>
 <label>需返工的分支<select value={role} onChange={e=>setChoice({taskId:task.id,role:e.target.value as NonNullable<typeof role>})}>{roles.map(r=><option key={r} value={r}>{creativeRoleLabels[r]??r}</option>)}</select></label>
 <label>选择实际对象<select aria-label="选择审片对象" value="" onChange={e=>{if(e.target.value)setObjects(e.target.value)}}><option value="">选择对象后标注问题</option>{[...new Set(task.dossier.branches.flatMap(b=>b.plan.objects.filter(o=>!o.hidden).map(o=>o.name)))].map(name=><option key={name} value={name}>{creativeObjectLabel(name)}</option>)}</select></label>
 <label>返工对象名称（逗号分隔）<input value={objects} onChange={e=>setObjects(e.target.value)}/></label>
 <label><input type="checkbox" checked={colorOnly} onChange={e=>setColorOnly(e.target.checked)}/>仅改指定对象颜色，其余保持</label>
 {task.dossier.branches.length===1&&task.dossier.branches[0].source==='asset'&&<p>现成模型本地返工仅识别完整指令“镜头拉近20%”或“镜头拉远20%”（5～30%），先记录当前帧人工否决，再主动批准新小样。只改静态镜头，不重选模型或改材质；不支持的表达会停止，不假称 AI 理解。</p>}
 <label>画面不合格，具体问题<textarea value={feedback} onChange={e=>setFeedback(e.target.value)} style={{width:'100%',boxSizing:'border-box'}}/></label>
 <button type="button" disabled={busy||disabled||unavailable||!feedback.trim()||!roles.length} onClick={()=>void start(true)}>保留本版并局部返工</button>
 <p>小样审阅后再回原生产面板主动批准正式渲染。本任务不自动出片。保存版本冲突时会保留本地编辑，请重开项目核对。</p>
 </details></aside></div>
 <details className="creative-process"><summary>制作记录、素材来源与检查</summary>
 {task.dossier.sample?.status==='succeeded'&&<section><p>{task.status} · 模型请求 {task.modelCalls} · 工具 {task.toolCalls}</p>
 <p>{task.message??task.error}</p><p>来源 · 用户原文 · {task.dossier.branches.some(b=>b.source==='model')?'含模型分支':task.dossier.branches.some(b=>b.source==='asset')?'逐对象素材 / 本机补建 · 本地词法（无模型调用）':'人工声明式分支'} · {task.dossier.sample?'本机小样 '+task.dossier.sample.status:'尚未渲染'}。{task.settling?'正在收尾，等待执行进程退出。':task.dossier.sample?.status==='succeeded'?'画面仍待人工审阅。':task.dossier.sample?.status==='cancelled'?'小样已取消，未发布产物，不可审片。':task.dossier.sample?.status==='failed'?'小样失败，未发布产物，不可审片。':'尚无可审阅的小样。'}</p>
</section>}
 <p>本地工作单元 {task.dossier.workUnits} · 返工轮次 {task.dossier.reworkRound} · {task.dossier.visualReview?'含所选模型真实帧审片建议，仍需人工判断。':'审片方式为人工看图，未取得本任务视觉模型结论。'}</p>
 {task.dossier.visualReview&&<section aria-label="所选模型真实帧审片"><strong>所选模型审片建议 · 非人工认可</strong><p>{task.dossier.visualReview.route.provider} / {task.dossier.visualReview.route.modelId} · {task.dossier.visualReview.summary}</p><ul>{task.dossier.visualReview.issues.map((issue,i)=><li key={i}>第 {issue.frame} 帧 · {issue.objectName??'对象未确定'} · {issue.severity} · {issue.observation}；建议：{issue.suggestion}</li>)}</ul></section>}

 {Boolean(task.dossier.pixelChecks?.length)&&<section aria-label="真实帧像素检查"><strong>本地真实帧像素检查 · 非 AI 审美</strong><p>只检查已校验 PNG 的实际像素，不识别角色或故事，不自动认可或返工。</p><ul>{task.dossier.pixelChecks?.map(report=><li key={report.frame}>第 {report.frame} 帧 · 平均亮度 {report.meanLuma.toFixed(3)} · {report.issues.length?report.issues.map(issue=>issue.message).join('；'):'未触发有限像素告警，不代表画质通过'}</li>)}</ul></section>}

 {task.dossier.frameChecks&&<div><p>几何投影检查 · {task.dossier.frameChecks.frames.join('、')} 帧。未检查遮挡，未作视觉或审美判断。</p>
 <ul aria-label="几何投影问题">{task.dossier.frameChecks.issues.map((issue,i)=><li key={i}>{issue.objectName} · 帧 {issue.frame} · {issue.code==='outside_camera'?'镜头外':'可能被画框裁切'}</li>)}</ul></div>}
 {task.dossier.roleSessions?.length>0&&<ul aria-label="角色模型会话">{task.dossier.roleSessions.map((r,i)=><li key={i}>{r.role} · {r.status} · 模型会话{r.requestId&&' '+r.requestId}</li>)}</ul>}



 {Boolean(task.dossier.assetEvents?.length)&&<section aria-label="素材 Agent 实际事件"><strong>素材 Agent · {task.dossier.assetEvents.some(e=>e.message.includes('ambientCG'))?'ambientCG / Poly Haven':'Powered by Poly Haven'}</strong><ul>{task.dossier.assetEvents?.map((e,i)=><li key={i}>{e.objectName} · {e.phase} · {e.message}{e.key&&' · '+e.key}</li>)}</ul></section>}
 <ul>{task.dossier.branches.map(b=><li key={b.role}>{b.role} · {b.source} · {b.plan.objects.length} 部件{b.rig&&' · 关节 '+b.rig.joints.length}</li>)}</ul>
 </details>
 {busy&&<button type="button" onClick={async()=>{try{setTask(await bridge.cancelCreativeTask?.({projectId,nodeId,taskId:task.id}))}catch{setError('取消未确认，请核对原任务。')}}}>停止创作任务</button>}
 </div>}
 </details>;
}
