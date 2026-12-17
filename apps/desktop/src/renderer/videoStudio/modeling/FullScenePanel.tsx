import {sceneFailureMessage} from './sceneFailure';
import {ScenePlayer,ScenePreviewContext} from './ScenePlayer';
import {Film,Image as Picture,LoaderCircle} from 'lucide-react';
import { useContext,useEffect, useRef, useState } from 'react';
import { fullBlenderSceneSchema, sceneReviewContextKey, sceneReviewPlanKey, type StudioNode, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { FullSceneJob, FullSceneReviewInput, FullSceneReviewResult } from '../../../canvas/scene/fullSceneTypes';
import './fullScenePanel.css';

export type FullScenePanelProps = {
  project: VideoProject; node: StudioNode; bridge?: VideoStudioBridge; disabled?: boolean;
  reviewModel?: { engine: FullSceneReviewInput['engine']; provider: string; id: string; name: string; thinkingLevel?: FullSceneReviewInput['thinkingLevel'] };
  flush?(): Promise<boolean>;
  onReviewResult?(result: FullSceneReviewResult): void;
  onBusyChange?(busy: boolean): void;
};
type Operation = { generation: number; scope: string; kind: 'start' | 'render' | 'review'; job?: FullSceneJob; polls: number };
const POLL_LIMIT = 600;

export function FullScenePanel({ project, node, bridge, disabled = false, reviewModel, flush, onReviewResult, onBusyChange }: FullScenePanelProps) {
  const preview=useContext(ScenePreviewContext);
  const [slot,setSlot]=useState(1);
  const [failedMovie,setFailedMovie]=useState('');
  const parsed = fullBlenderSceneSchema.safeParse(node.params.modelingPlan);
  const plan = parsed.success ? parsed.data : undefined;
  let scope = '';
  try {
    const source = project.graph.nodes.find(item => item.id === node.id);
    if (plan && source && sceneReviewPlanKey(source.params.modelingPlan) === sceneReviewPlanKey(plan)) scope = sceneReviewContextKey(project, node.id);
  } catch { /* Invalid or detached node: fail closed. */ }
  const modelKey = JSON.stringify(reviewModel);
  const [executionConsent, setExecutionConsent] = useState(false);
  const [imageConsent, setImageConsent] = useState(false);
  const [record, setRecord] = useState<{ scope: string; job: FullSceneJob }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef<Operation>();
  const generation = useRef(0);
  const live = useRef({ scope, bridge, modelKey, onReviewResult, onBusyChange });
  live.current = { scope, bridge, modelKey, onReviewResult, onBusyChange };
  const job = record?.scope === scope && record.job.contextKey === scope ? record.job : undefined;

  function cancelOwned(op: Operation | undefined) {
    if (op?.job && (op.job.status === 'running' || op.kind === 'review')) {
      void bridge?.cancelFullScene?.({ projectId: op.job.projectId, nodeId: op.job.nodeId, runId: op.job.id }).catch(() => {});
    }
  }
  useEffect(() => {
    setExecutionConsent(false); setImageConsent(false); setRecord(undefined); setError(''); setBusy(false);
    return () => {
      ++generation.current;
      const op = operation.current; operation.current = undefined;
      cancelOwned(op);
    };
  }, [scope, bridge]);
  useEffect(() => {
    setImageConsent(false);
    const op = operation.current;
    if (op?.kind === 'review') {
      ++generation.current; operation.current = undefined; cancelOwned(op); setBusy(false);
    }
  }, [modelKey]);
  useEffect(() => { live.current.onBusyChange?.(busy); }, [busy]);
  useEffect(() => () => { live.current.onBusyChange?.(false); }, []);

  function current(op: Operation) {
    return operation.current === op && op.generation === generation.current && live.current.scope === op.scope && live.current.bridge === bridge;
  }
  function matches(value: FullSceneJob, expectedHash?: string) {
    return value.projectId === project.id && value.nodeId === node.id && value.baseRevision === project.headRevision
      && value.contextKey === scope && (!expectedHash || value.planHash === expectedHash);
  }
  function finish(op: Operation) {
    if (!current(op)) return;
    operation.current = undefined; setBusy(false);
  }
  // Recover only this context's latest persisted run; never supersede a local operation.
  useEffect(() => {
    if (!scope || !bridge?.getFullScene) return;
    let gone = false;
    const savedGeneration = generation.current;
    // Render records belong to source/context, not the model selected for a future review.
    const valid = () => !gone && generation.current === savedGeneration && !operation.current
      && live.current.scope === scope && live.current.bridge === bridge;
    const lookup = async () => {
      const target={projectId:project.id,nodeId:node.id};
      try { return await bridge.getFullScene!(target); }
      catch (failure) {
        // Newly applied source may mount before the normal database autosave.
        if (failure instanceof Error && failure.message==='FULL_SCENE_STALE_CONTEXT' && flush && valid() && await flush() && valid()) return bridge.getFullScene!(target);
        throw failure;
      }
    };
    void lookup().then(value => {
      if (!valid() || !value || !matches(value)) return;
      if (value.status === 'running') {
        operation.current = { generation: ++generation.current, scope, kind: 'render', job: value, polls: 0 };
        setBusy(true);
      }
      setRecord({ scope, job: value });
    }).catch(() => {
      if (valid()) setError('无法恢复当前场景记录，请检查原节点历史。');
    });
    return () => { gone = true; };
  }, [scope, bridge]);
  // Also bound wall time: an unresolved bridge call must not hold the panel busy forever.
  useEffect(() => {
    if (!busy) return;
    const op = operation.current;
    if (!op) return;
    const timer = setTimeout(() => {
      if (!current(op)) return;
      cancelOwned(op); finish(op);
      setRecord(undefined); setError('本次操作等待超时，已请求取消；请检查原节点记录。');
    }, 11 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [busy, scope, bridge]);
  // Each run has one bounded polling chain. Cleanup invalidates even an unresolved get.
  useEffect(() => {
    const op = operation.current;
    if (!op || op.kind !== 'render' || !job || job.status !== 'running' || !bridge?.getFullScene) return;
    const timer = setTimeout(() => {
      if (!current(op)) return;
      if (++op.polls > POLL_LIMIT) {
        cancelOwned(op); setError('等待渲染超时，已请求取消；请检查原节点记录。'); finish(op); return;
      }
      void bridge.getFullScene!({ projectId: project.id, nodeId: node.id, runId: job.id }).then(value => {
        if (!current(op)) return;
        if (!value || value.id !== job.id || !matches(value, job.planHash)) {
          cancelOwned(op); setError('场景版本已失效，请重新审阅后运行。'); setRecord(undefined); finish(op); return;
        }
        op.job = value; setRecord({ scope, job: value });
        if (value.status !== 'running') finish(op);
      }).catch(() => {
        if (!current(op)) return;
        cancelOwned(op); setError('无法读取渲染状态，已请求取消。'); finish(op);
      });
    }, 1000);
    return () => clearTimeout(timer);
  }, [record, scope, bridge]);

  async function start() {
    if (disabled || operation.current || !executionConsent || !plan || !scope || !bridge?.startFullScene || !bridge.getFullScene || !bridge.cancelFullScene) return;
    const op: Operation = { generation: ++generation.current, scope, kind: 'start', polls: 0 };
    operation.current = op; setBusy(true); setError(''); setRecord(undefined); setExecutionConsent(false); setImageConsent(false);
    try {
      if (flush) {
        let saved = false;
        try { saved = await flush(); } catch { /* Save failures must not reach execution. */ }
        if (!current(op)) return;
        if (!saved) { setError('当前场景尚未保存，无法执行。'); finish(op); return; }
      }
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sceneReviewPlanKey(plan)));
      const planHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      if (!current(op)) return;
      const value = await bridge.startFullScene({ projectId: project.id, nodeId: node.id, baseRevision: project.headRevision, planHash, confirmedExecution: true });
      // A start may resolve after navigation/cancel. Cancel only our still-running run, never finished assets.
      if (!current(op)) {
        if (value.status === 'running' && value.projectId === project.id && value.nodeId === node.id) {
          void bridge.cancelFullScene({ projectId: project.id, nodeId: node.id, runId: value.id }).catch(() => {});
        }
        return;
      }
      if (!matches(value, planHash)) {
        if (value.status === 'running' && value.projectId === project.id && value.nodeId === node.id) {
          void bridge.cancelFullScene({ projectId: project.id, nodeId: node.id, runId: value.id }).catch(() => {});
        }
        throw Error('stale');
      }
      op.job = value; op.kind = 'render'; setRecord({ scope, job: value });
      if (value.status !== 'running') finish(op);
    } catch {
      if (current(op)) { setError('完整场景执行未能启动，请检查隔离环境与当前节点版本。'); finish(op); }
    }
  }
  async function review() {
    if (disabled || operation.current || !job || job.status !== 'succeeded' || !job.files || !imageConsent || !reviewModel || !bridge?.reviewFullScene || !bridge.cancelFullScene) return;
    const selectedModel = modelKey;
    const op: Operation = { generation: ++generation.current, scope, kind: 'review', job, polls: 0 };
    operation.current = op; setBusy(true); setError(''); setImageConsent(false);
    try {
      const result = await bridge.reviewFullScene({ projectId: project.id, nodeId: node.id, runId: job.id, requestId: crypto.randomUUID(), engine: reviewModel.engine,
        model: { provider: reviewModel.provider, id: reviewModel.id }, thinkingLevel: reviewModel.thinkingLevel, confirmedImageInput: true });
      if (!current(op)) return;
      if (live.current.modelKey !== selectedModel || result.job.id !== job.id || !matches(result.job, job.planHash) || result.job.status !== 'succeeded' || result.job.review?.status !== 'completed') {
        setError('复核结果与当前版本不一致，未接入草案。'); finish(op); return;
      }
      op.job = result.job; setRecord({ scope, job: result.job }); finish(op);
      try { live.current.onReviewResult?.(result); }
      catch { if (live.current.scope === op.scope && live.current.modelKey === selectedModel) setError('复核建议未接入草案，请检查是否过期或包含场景以外的改动。'); }
    } catch (cause) {
      if (current(op)) {
        const timedOut=cause instanceof Error&&['FULL_SCENE_REVIEW_TIMEOUT','PI_TIMEOUT'].includes(cause.message);
        setError(timedOut?'实际渲染复核已超时并停止，未自动重试或更换模型。':'实际渲染复核未完成，请查看当前记录后再决定是否重试。');finish(op);
      }
    }
  }
  function cancel() {
    const op = operation.current;
    if (!op) return;
    ++generation.current; operation.current = undefined; cancelOwned(op); setBusy(false); setImageConsent(false);
    setError('已请求取消本次操作；未将迟到结果用于当前节点。');
    if (op.kind !== 'review') setRecord(undefined);
  }
  const succeeded = job?.status === 'succeeded' && job.files;
  const labels = { running: '正在执行与渲染', succeeded: '实际三帧渲染成功', failed: '执行或渲染失败', cancelled: '已取消' };
  const settings=job?.renderSettings;
  const frameNumbers=settings?.frames;
  const actualFps=settings?.fps ? settings.fps/(settings.fpsBase??1) : plan?.fps??24;
  const frames=frameNumbers ? frameNumbers.map(frame=>(frame-(settings?.frameStart??frameNumbers[0]))/actualFps)
    : plan ? [0, Math.floor((plan.durationSeconds * plan.fps - 1) / 2) / plan.fps, (plan.durationSeconds * plan.fps - 1) / plan.fps] : [];
  const renderEngine=settings?.engine==='CYCLES'?'Cycles':settings?.engine==='BLENDER_EEVEE_NEXT'||settings?.engine==='BLENDER_EEVEE'?'EEVEE':settings?.engine;
  const renderFailure=sceneFailureMessage(job?.error);
  const movie=preview?.movie??(job?.status==='succeeded'&&job.movie?.status==='succeeded'&&job.movie.runId===job.id&&
    job.movie.nodeId===node.id&&job.movie.projectId===project.id&&job.movie.video==='/api/jarvis/studio-media/'+project.id+'/'+job.id+'/scene.mp4'
    ?job.movie.video:undefined);
  const playable=movie!==failedMovie?movie:undefined;
  const showConsent=!succeeded&&!playable;
  const consent=<>
    <label className="full-scene-check"><input type="checkbox" checked={executionConsent} disabled={disabled || busy || !scope} onChange={event => setExecutionConsent(event.target.checked)}/>允许在本机隔离环境运行此场景并渲染三帧</label>
    <button type="button" className="scene-player-primary" disabled={disabled || busy || !scope || !executionConsent || !bridge?.startFullScene || !bridge.getFullScene || !bridge.cancelFullScene} onClick={() => void start()}>渲染预览</button>
  </>;
  const controls=<section className="full-scene-panel" aria-label="渲染与复核">
    {!plan && <p role="alert">当前节点没有有效的完整场景程序。</p>}
    {(!preview||!showConsent)&&consent}
    {job && <p role="status">{labels[job.status]} · run {job.id} · 版本 {job.baseRevision} · {job.updatedAt}</p>}
    {job?.status === 'failed' && <p role="alert">场景未成功渲染。{renderFailure}{job.diagnostic&&<span> 程序定位（仅辅助）：{job.diagnostic.stage==='build'?'建模':'渲染'}阶段 · {job.diagnostic.exception}{job.diagnostic.line?` · 源码第 ${job.diagnostic.line} 行`:''}。</span>}</p>}
    {succeeded && <>
      {settings && <><p>实际宿主渲染：{renderEngine}{settings.device?` ${settings.device}`:''} · {settings.samples===undefined?'引擎原始采样':`${settings.samples} 样本`} · {settings.width} × {settings.height}</p>{settings.inputBlendHash&&settings.original?.['render.engine']===settings.engine?<><p>沿用原工程渲染设置；没有自动更换引擎或降低采样。工程文件按原始字节交付。</p><details><summary>查看原工程渲染参数</summary><p>工程 SHA-256：{settings.inputBlendHash}</p><pre tabIndex={0}>{JSON.stringify(settings.original??{},null,2)}</pre></details></>:<p>旧版预演记录：未验证原始渲染设置保留，不能当作同条件对比。</p>}</>}
      {job.files!.cameraStart && job.files!.cameraMiddle && job.files!.cameraEnd && <BlenderFrameCompare
        key={job.id} files={job.files!} times={frames} numbers={frameNumbers}/>}
      <p>作者后期画面（beauty），不单独作为相机直出的证据。</p>
      <div className="full-scene-frames">{(['start', 'middle', 'end'] as const).map((key, index) => <figure key={key}>
        <img src={job.files![key]} alt={`实际渲染${['起始', '中间', '末尾'][index]}帧`} loading="lazy"/>
        <figcaption>宿主独立 Blender 渲染 · {frames[index]?.toFixed(3)} 秒{frameNumbers?` · 原工程第 ${frameNumbers[index]} 帧`:''} · {job.updatedAt}</figcaption>
      </figure>)}</div>
      {job.files!.cameraStart && job.files!.cameraMiddle && job.files!.cameraEnd && <details>
        <summary>相机直出证据（不含后期）</summary>
        <p>以下是宿主禁用作者后期后的相机直出；上方为作者后期画面，后期可能包含非相机内容。</p>
        <div className="full-scene-frames">{(['cameraStart', 'cameraMiddle', 'cameraEnd'] as const).map((key, index) => <figure key={key}>
          <img src={job.files![key]} alt={`相机直出${['起始', '中间', '末尾'][index]}帧（不含后期）`} loading="lazy"/>
          <figcaption>宿主 Blender 相机直出 · {frames[index]?.toFixed(3)} 秒 · {job.updatedAt}</figcaption>
        </figure>)}</div>
      </details>}
      <a href={job.files!.blend} download="scene.blend">下载 scene.blend 工程</a>
    </>}
    {(!preview||succeeded)&&<>
    <p>复核模型：{reviewModel ? `${reviewModel.name} · ${reviewModel.engine} · ${reviewModel.provider}/${reviewModel.id}` : '未选择。请先在原模型选择器选择支持图片输入的模型；不会自动切换模型。'}</p>
    <p>复核发送三张相机/后期对照合图：左侧为相机直出，右侧为作者后期。仅在下方单独确认后发送。</p>
    <label className="full-scene-check"><input type="checkbox" checked={imageConsent} disabled={disabled || busy || !succeeded || !reviewModel} onChange={event => setImageConsent(event.target.checked)}/>我确认所选模型支持图片输入，同意发送本次三张相机/后期对照合图</label>
    <button type="button" disabled={disabled || busy || !succeeded || !imageConsent || !reviewModel || !bridge?.reviewFullScene || !bridge.cancelFullScene} onClick={() => void review()}>复核实际渲染（三帧）</button>
    </>}
    {busy && !preview && <button type="button" onClick={cancel}>取消本次操作</button>}
    {job?.review && <div className="full-scene-review"><h4>本次持久复核 · {job.review.status}</h4><p>{job.review.createdAt} · {job.review.engine} · {job.review.model}</p>{job.review.errorCode&&<p>复核未完成 · 错误码：{job.review.errorCode}</p>}{job.review.status === 'completed' && <pre>{job.review.text}</pre>}</div>}
    {(!preview||succeeded)&&<p>复核仅返回意见或待审阅草案。</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
  if(!preview||!plan)return controls;
  const action=preview.agentAction;
  const keys=['start','middle','end'] as const;
  return <section className="blender-player" aria-label="完整 Blender 场景">
    <ScenePlayer duration={plan.durationSeconds} fps={actualFps} resolution={plan.output.resolution} aspectRatio={plan.output.aspectRatio}
      movie={playable} onMovieError={()=>setFailedMovie(movie??'')} kind={succeeded?'关键帧':'预览'}
      tools={<>
        {action&&<button type="button" disabled={action.disabled||busy} onClick={action.onClick}>{action.label}</button>}
        {controls}
      </>}
      primary={action&&<button type="button" className="scene-player-primary" disabled={action.disabled||busy} title={action.description}
        onClick={action.onClick}><Film size={15}/>{action.label.startsWith('查看')?action.label:'生成视频'}</button>}
      notice={busy?<><span role="status">{operation.current?.kind==='review'?'正在复核':'正在渲染预览…'}</span><button type="button" onClick={cancel}>取消本次操作</button></>:undefined}>
      {succeeded?<><img key={keys[slot]} src={succeeded[keys[slot]]} alt={['起始','中间','末尾'][slot]+'关键帧'}/>
        <div className="scene-frame-select" role="group" aria-label="已渲染关键帧">{keys.map((key,i)=>
          <button type="button" key={key} aria-pressed={slot===i} onClick={()=>setSlot(i)}>{['起始','中间','末尾'][i]}</button>)}</div></>:
        <div className="scene-player-empty">
          {busy?<LoaderCircle className="scene-loading" size={28}/>:<Picture size={30}/>}
          {!busy&&<>
            <strong>{job?.status==='failed'?'预览渲染失败':failedMovie?'视频暂时无法读取':'还没有渲染画面'}</strong>
            {(error||job?.status==='failed')&&<p role="alert">{error||renderFailure}</p>}
            {consent}
          </>}
        </div>}
    </ScenePlayer>
  </section>;

}


/** Pair raw and composited frames from one immutable render only. */
function BlenderFrameCompare({files,times,numbers}:{
  files:NonNullable<FullSceneJob['files']>; times:number[]; numbers?:number[];
}) {
  const [slot,setSlot]=useState(0);
  const [split,setSplit]=useState(50);
  const raw=[files.cameraStart,files.cameraMiddle,files.cameraEnd][slot];
  const beauty=[files.start,files.middle,files.end][slot];
  const [open,setOpen]=useState(false);
  return <details className="blender-compare" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>对比相机直出与后期</summary>
    {open && <>
      <div className="blender-compare-toolbar">
        {['起始','中间','末尾'].map((name,index)=><button type="button" aria-pressed={slot===index} key={name} onClick={()=>setSlot(index)}>{name}</button>)}
        <span>{numbers && `第 ${numbers[slot]} 帧 · `}{times[slot]?.toFixed(3)} 秒</span>
      </div>
      <div className="blender-compare-view" key={slot}>
        <img src={beauty} alt="当前帧后期画面"/>
        <img src={raw} alt="当前帧相机直出" style={{clipPath:`inset(0 ${100-split}% 0 0)`}}/>
        <i style={{left:split+'%'}}/>
      </div>
      <label>直出<input type="range" aria-label="直出画面占比" min={0} max={100} value={split} onChange={event=>setSplit(Number(event.target.value))}/>后期</label>
    </>}
  </details>;
}
