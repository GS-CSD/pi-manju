import { useEffect, useRef, useState } from 'react';
import { fullBlenderSceneSchema, sceneReviewPlanKey, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { FullSceneAutomationStart, FullSceneAutomationTask as SceneTask } from '../../../canvas/scene/fullSceneAutomationTypes';
import type { NodeAutomationStart, NodeAutomationTask } from '../../../canvas/execution/nodeAutomationTypes';
import { storyboardImages } from './storyboardImages';
import { nodeTaskError } from '../agents/nodeTaskLabels';
import { NODE_TASK_POLICY } from '../agents/nodeTaskDefaults';

// Legacy scene journals may omit kind; one controller owns either adapter.
type FullSceneAutomationTask = SceneTask & Partial<NodeAutomationTask>;

export type AutomationBridge = VideoStudioBridge;
export type AutomationModel = Pick<FullSceneAutomationStart, 'engine' | 'model' | 'thinkingLevel'>;
// Only for read-only admission/status checks. A start has unknown effects on
// timeout and must never be retried by this helper.
async function readAdmission<T>(read:()=>Promise<T>, signal:AbortSignal):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  let abort=()=>{};
  try {
    signal.throwIfAborted();
    const interrupted=new Promise<never>((_,reject)=>{
      abort=()=>reject(Error('已取消等待。'));
      signal.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>reject(Error('读取后台状态超时，未启动新任务。')),8000);
    });
    return await Promise.race([read(),interrupted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',abort);
  }
}

export function useFullSceneAutomation({ project, bridge, ready, flush, adopt, onBusy }: {
  project: VideoProject; bridge?: AutomationBridge; ready: boolean; flush(): Promise<boolean>;
  adopt(projectId: string, expected: string, desired: string): Promise<VideoProject>; onBusy(busy: boolean): void;
}) {
  const [task, setTask] = useState<FullSceneAutomationTask>();
  const [waitingForAgent,setWaitingForAgent]=useState(false);
  const [pending, setPending] = useState(false);
  const [resolvedOwnership, setResolvedOwnership] = useState<{projectId:string;bridge:AutomationBridge}>();
  const [error, setError] = useState('');
  const live = useRef({ project, bridge, ready, flush, adopt, onBusy }); live.current = { project, bridge, ready, flush, adopt, onBusy };
  const admission=useRef<AbortController>();
  const conflict = useRef(false), cancelledStart = useRef(false);
  const generation = useRef(0), operation = useRef(false), owned = useRef<FullSceneAutomationTask>(), revision = useRef(project.headRevision);
  // Protect the first render too: a child canvas may auto-fit before this
  // hook's effects resolve the Host owner. View changes are not source edits.
  const ownershipPending = Boolean(ready && (bridge?.getNodeAgentTask ?? bridge?.getFullSceneAutomation)
    && (resolvedOwnership?.projectId !== project.id || resolvedOwnership?.bridge !== bridge));
  const busy = ownershipPending || pending || task?.status === 'running' || Boolean(task?.settling);
  useEffect(() => { onBusy(busy); }, [busy, onBusy]);
  async function stopTask(value: FullSceneAutomationTask) {
    const cancel = bridge?.cancelNodeAgentTask ?? bridge?.cancelFullSceneAutomation;
    await cancel?.({ projectId: value.projectId, nodeId: value.nodeId, taskId: value.id });
  }
  async function receive(value: FullSceneAutomationTask, gen: number, stopOnConflict=true) {
    if (gen !== generation.current || value.projectId !== live.current.project.id || !live.current.project.graph.nodes.some(node => node.id === value.nodeId)
      || (owned.current && (owned.current.id !== value.id || owned.current.nodeId !== value.nodeId))) return;
    // Do not force the entire canvas to render on identical poll receipts.
    if (owned.current && JSON.stringify(owned.current)===JSON.stringify(value)) return;
    const historical = !owned.current && !operation.current && value.status !== 'running' && !value.settling;
    owned.current = value;
    // A restored finished record is history, not permission to revert newer local work.
    if (historical && value.currentRevision !== revision.current) { setTask(value); return; }
    if (!conflict.current && value.currentRevision !== revision.current) {
      try { await live.current.adopt(value.projectId, revision.current, value.currentRevision); }
      catch (cause) {
        if (gen !== generation.current) return;
        setError(cause instanceof Error ? cause.message : '无法安全同步，已保留本地内容。');
        conflict.current = true;
        setTask(value); if(stopOnConflict)await stopTask(value); return;
      }
      if (gen !== generation.current) return;
      revision.current = value.currentRevision;
    }
    setTask(value);
  }
  useEffect(() => {
    const gen = ++generation.current;
    owned.current = undefined; revision.current = project.headRevision; operation.current = false; conflict.current = false;
    setTask(undefined); setError(''); setPending(false); setWaitingForAgent(false); setResolvedOwnership(undefined);
    const get = bridge?.getNodeAgentTask ?? bridge?.getFullSceneAutomation;
    if (!ready || !get) return;
    setPending(true);
    let disposed = false, polling = false, nextIdleRead = 0, resolved = false;
    const poll = async () => {
      if (disposed || polling || operation.current) return;
      if (resolved && !owned.current && (document.hidden || Date.now() < nextIdleRead)) return;
      if (owned.current && owned.current.status !== 'running' && !owned.current.settling) return;
      polling = true;
      try {
        const current = owned.current;
        const value = await get({ projectId: project.id, ...(current ? { nodeId: current.nodeId, taskId: current.id } : {}) });
        if (!disposed && value && !operation.current) await receive(value, gen);
        if (!disposed && !resolved) {
          resolved = true; setPending(false);
          if (bridge) setResolvedOwnership({projectId:project.id,bridge});
        }
        nextIdleRead = Date.now() + 15000;
      } catch (cause) { if (!disposed) setError(cause instanceof Error ? cause.message : '任务状态读取失败，请核对后台任务。'); }
      finally { polling = false; }
    };
    void poll(); const timer = setInterval(() => void poll(), 1000);
    const resume = () => { if (!document.hidden) { nextIdleRead = 0; void poll(); } };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    return () => {
      disposed = true; ++generation.current; admission.current?.abort(); clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
    };
    // Source changes caused by safe host adoption are NOT task cancellation.
  }, [project.id, bridge, ready]);
  // Read-only admission checks may be repeated. The start request itself is
  // never replayed, even if its response was lost or a competing tab won.
  async function attachOwner(gen:number,signal:AbortSignal){
    const get=bridge?.getNodeAgentTask??bridge?.getFullSceneAutomation;
    if(!get)return false;
    const value=await readAdmission(()=>get({projectId:project.id}),signal);
    if(gen!==generation.current || cancelledStart.current)return false;
    if(!value || value.projectId!==project.id || !(value.status==='running'||value.settling) ||
       !live.current.project.graph.nodes.some(n=>n.id===value.nodeId))return false;
    revision.current=live.current.project.headRevision;
    conflict.current=false;
    owned.current=undefined;
    await receive(value,gen,false);
    return true;
  }
  async function start(nodeId: string, model: AutomationModel, policy: FullSceneAutomationStart['policy'], renderConstraints?: FullSceneAutomationStart['renderConstraints'], stillAuthorized = () => true) {
    if (operation.current || busy || !ready || !bridge?.startFullSceneAutomation) return;
    if (renderConstraints && (!['BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT', 'CYCLES'].includes(renderConstraints.engine)
      || !Number.isInteger(renderConstraints.samples) || renderConstraints.samples < 1 || renderConstraints.samples > 4096
      || (renderConstraints.device !== undefined && !['CPU', 'GPU'].includes(renderConstraints.device))
      || (renderConstraints.engine === 'CYCLES' && !renderConstraints.device))) {
      setError('请明确授权渲染引擎、有效采样数和 Cycles 设备，未启动任务。'); return;
    }
    const settings = renderConstraints ? { renderConstraints: { ...renderConstraints } } : { settingsMode: 'agent' as const };
    const gen = generation.current, initial = live.current.project;
    const node = initial.graph.nodes.find(item => item.id === nodeId);
    if (!node) return;
    const blank = node.capabilityId === 'model.generate' && node.params.modelingPlan === undefined;
    const parsed = fullBlenderSceneSchema.safeParse(node.params.modelingPlan);
    if (node.capabilityId !== 'model.generate' || (!blank && !parsed.success)) {
      setError('当前建模计划不受支持或已损坏，未按空白任务启动。'); return;
    }
    if (blank && renderConstraints) { setError('空白创作由 Agent 选择渲染计划，未启动任务。'); return; }
    // Blank creation authorizes the goal, bindings and inputs too, not only an absent plan.
    const scope = JSON.stringify(initial);
    const currentScope = () => JSON.stringify(live.current.project);
    const gate=new AbortController();
    admission.current=gate;
    operation.current = true; cancelledStart.current = false; setPending(true); setError('');
    try {
      let planHash: string | undefined;
      if (parsed.success) {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sceneReviewPlanKey(parsed.data)));
        planHash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
      }
      const valid = () => gen === generation.current && !cancelledStart.current;
      if (!valid() || !stillAuthorized() || currentScope() !== scope) return;
      if (bridge.getSceneStartState) {
        const deadline=Date.now()+300_000;
        while(valid()){
          const state=await readAdmission(()=>bridge.getSceneStartState!(),gate.signal);
          if(!valid())return;
          if(!stillAuthorized() || currentScope()!==scope)throw Error('项目或模型已改变，未启动自动任务，请重新授权。');
          if(Date.now()>=deadline)throw Error('等待已有请求结束已满 5 分钟，未启动创作，请确认状态后重新授权。');
          if(state==='ready')break;
          if(state==='task')throw Error('FULL_SCENE_AUTOMATION_BUSY');
          if(state==='render')throw Error('Blender 正在渲染或收尾，请等待当前渲染完成。本次未启动新任务。');
          if(state!=='agent')throw Error('无法确认后台状态，未启动自动任务。');
          setWaitingForAgent(true);
          await new Promise(resolve=>setTimeout(resolve,1000));
        }
        if(!valid())return;
        setWaitingForAgent(false);
      }
      const references=await storyboardImages(initial,nodeId,gate.signal);
      if(!valid() || !stillAuthorized() || currentScope()!==scope)return;
      if (!await live.current.flush()) throw new Error('项目保存失败，未启动自动任务。');
      if (gen !== generation.current || cancelledStart.current || !stillAuthorized() || currentScope() !== scope) throw new Error('项目或源码已改变，请重新授权。');
      revision.current = initial.headRevision; owned.current = undefined; conflict.current = false;
      const common = { projectId: initial.id, nodeId, baseRevision: initial.headRevision, ...model,
        ...(references && {storyboardImages:references}),
        policy: { ...policy }, ...(!renderConstraints && {publishToCanvas:true as const}), confirmedExecution: true as const, confirmedImageInput: true as const, confirmedAutoApply: true as const };
      const value = await bridge.startFullSceneAutomation(blank
        ? { ...common, creationMode: 'blank', settingsMode: 'agent' }
        : { ...common, planHash: planHash!, ...settings });
      if (value.projectId !== initial.id || value.nodeId !== nodeId || value.baseRevision !== initial.headRevision) throw new Error('任务回执范围不符。');
      if (cancelledStart.current && gen === generation.current) await stopTask(value);
      await receive(value, gen);
    } catch (cause) {
      if(gen!==generation.current || gate.signal.aborted)return;
      const message=cause instanceof Error?cause.message:'自动任务启动失败。';
      if(message==='FULL_SCENE_AUTOMATION_BUSY' && !cancelledStart.current){
        try { if(await attachOwner(gen,gate.signal))return; } catch { /* Keep the conflict visible. */ }
      }
      if(gen===generation.current && !gate.signal.aborted)setError(nodeTaskError(message));
    } finally {
      if(admission.current===gate)admission.current=undefined;
      if (gen === generation.current) { operation.current = false; setPending(false); setWaitingForAgent(false); }
    }
  }
  async function startNode(nodeId: string, model: AutomationModel, policy: NodeAutomationStart['policy'], maxGenerations: number, stillAuthorized = () => true) {
    if (operation.current || busy || !live.current.ready || !bridge?.startNodeAgentTask) return;
    if (!Number.isInteger(maxGenerations) || maxGenerations < 1 || maxGenerations > 4
      || !Number.isInteger(policy.maxRepairs) || policy.maxRepairs < 0 || policy.maxRepairs > 6
      || !Number.isInteger(policy.maxToolCalls) || policy.maxToolCalls < 1 || policy.maxToolCalls > 64
      || !Number.isInteger(policy.maxDurationMs) || policy.maxDurationMs < 60000 || policy.maxDurationMs > 3600000) {
      setError('请核对生成次数与任务预算，未启动任务。'); return;
    }
    const gen = generation.current, initial = live.current.project;
    if (!initial.graph.nodes.some(node => node.id === nodeId)) return;
    const scope = JSON.stringify(initial);
    operation.current = true; cancelledStart.current = false; setPending(true); setError('');
    try {
      if (!await live.current.flush()) throw new Error('项目保存失败，未启动任务。');
      if (gen !== generation.current || cancelledStart.current || !stillAuthorized() || JSON.stringify(live.current.project) !== scope) throw new Error('项目已改变，请核对当前内容后重新开始。');
      revision.current = initial.headRevision; owned.current = undefined; conflict.current = false;
      const value = await bridge.startNodeAgentTask({ projectId: initial.id, nodeId, baseRevision: initial.headRevision, ...model, policy: { ...policy }, maxGenerations,
        confirmedExecution: true, confirmedImageInput: true, confirmedAutoApply: true });
      if (value.projectId !== initial.id || value.nodeId !== nodeId || value.baseRevision !== initial.headRevision) throw new Error('任务回执范围不符。');
      if (cancelledStart.current && gen === generation.current) await stopTask(value);
      await receive(value, gen);
    } catch (cause) { if (gen === generation.current) setError(cause instanceof Error ? cause.message : '任务启动失败。'); }
    finally { if (gen === generation.current) { operation.current = false; setPending(false); } }
  }
  async function stop() {
    cancelledStart.current = true;
    admission.current?.abort();
    const value = owned.current;
    if (!value || waitingForAgent || operation.current) return;
    try { await stopTask(value); } catch { setError('停止失败，请重试；任务可能仍在运行。'); }
  }
  return { waitingForAgent, task: task?.projectId === project.id ? task : undefined, busy, error, start, startSceneAuto: (nodeId: string, model: AutomationModel, stillAuthorized = () => true) => start(nodeId, model, NODE_TASK_POLICY, undefined, stillAuthorized), startNode, stop, nodeAvailable: Boolean(ready && bridge?.startNodeAgentTask && bridge.getNodeAgentTask && bridge.cancelNodeAgentTask), available: Boolean(ready && bridge?.startFullSceneAutomation && bridge.getFullSceneAutomation && bridge.cancelFullSceneAutomation) };
}
export type FullSceneAutomationController = ReturnType<typeof useFullSceneAutomation>;
