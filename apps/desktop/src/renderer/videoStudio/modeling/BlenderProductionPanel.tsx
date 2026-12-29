import {readProductionTask} from './productionTaskReads';
import { useEffect, useRef, useState } from 'react';
import { webModelingPlanSchema, type BlenderProductionCommand, type BlenderProductionTask, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import './blenderProductionPanel.css';

type SavedTask = BlenderProductionTask & { plan?: WebModelingPlan };
type Record = { task: SavedTask; scope: string };
const storageKey = (projectId: string, nodeId: string) => `blender-production-task:${JSON.stringify([projectId, nodeId])}`;
function rememberTask(task: SavedTask) {
  try { localStorage.setItem(storageKey(task.projectId, task.nodeId), task.id); } catch { /* Storage is optional, never an approval credential. */ }
}
async function matchingPlanKey(plan: WebModelingPlan, key: string) {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(webModelingPlanSchema.parse(plan)));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') === key;
  } catch { return false; } // Cannot verify: keep downloads/draft restore, never enable video fill.
}
export interface BlenderProductionPanelProps {
  plan: WebModelingPlan;
  projectId: string;
  nodeId: string;
  baseRevision: string;
  disabled?: boolean;
  bridge: VideoStudioBridge;
  onVideo?(task: BlenderProductionTask): Promise<void>;
  onRestore?(plan: WebModelingPlan): void;
}
const labels = { build: '保存可编辑 Blender 工程', preview: 'Blender 快速预览', render: 'Blender 正式渲染 MP4' } as const;
const statuses = { queued: '排队中', running: '生产中', succeeded: '已完成', failed: '失败', cancelled: '已取消' };
const active = (task?: SavedTask) => task?.status === 'queued' || task?.status === 'running';

/** Only host-owned HTTP artifact endpoints on the current origin may enter the DOM. */
export function blenderProductionArtifactUrl(value?: string): string | undefined {
  if (!value || value.trim() !== value || /[\\\s]/.test(value)) return;
  try {
    const url = new URL(value, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== window.location.origin || url.username || url.password || url.hash) return;
    // Dedicated host route, not an arbitrary same-origin resource or a local path.
    if (!/^\/api\/jarvis\/blender-production\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*\/(?:project\.blend|preview\.png|preview-[0-9]{4}\.png|scene\.mp4)$/.test(url.pathname)) return;
    if (url.pathname.split('/').some(part => part === '.' || part === '..')) return;
    return url.href;
  } catch { return; }
}

export function BlenderProductionPanel({ plan, projectId, nodeId, baseRevision, disabled = false, bridge, onVideo, onRestore }: BlenderProductionPanelProps) {
  const api = bridge;
  const scope = JSON.stringify([projectId, nodeId, baseRevision, plan]);
  const [open, setOpen] = useState(true);
  const [approval, setApproval] = useState<string>();
  const [current, setCurrent] = useState<Record>();
  const [previous, setPrevious] = useState<Record[]>([]);
  const [busy, setBusy] = useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const refreshRequest=useRef<{generation:number;invalidated:boolean}>();
  const [recovering, setRecovering] = useState(false);
  const [error, setError] = useState('');
  const [pollPaused, setPollPaused] = useState(false);
  const epoch = useRef(0);
  const readEpoch = useRef(0);
  const lock = useRef(false);
  const live = useRef({ scope, bridge, open, disabled });
  live.current = { scope, bridge, open, disabled };
  useEffect(() => {
    ++epoch.current; lock.current = false;
    setApproval(undefined); setBusy(false);
    return () => { ++epoch.current; lock.current = false; };
  }, [scope, bridge, open, disabled]);
  const matches = (task: SavedTask, id?: string) => task.projectId === projectId && task.nodeId === nodeId && (!id || task.id === id);
  const belongs = (record: Record) => matches(record.task);
  const visible = current && belongs(current) ? current : undefined;
  const task = visible?.task;
  const isCurrent = visible?.scope === scope;
  const liveTaskId=useRef(task?.id);liveTaskId.current=task?.id;
  // Read-only progress is independent of the reversible editor's disabled state.
  // Operations and scope changes invalidate reads; typing does not strand a timer.
  useEffect(()=>{
    ++readEpoch.current;
    if(refreshRequest.current?.invalidated){
      refreshRequest.current=undefined;setRefreshing(false);setPollPaused(true);
      setError('本次刷新已中断；已停止轮询，请显式刷新。');
    }
    return()=>{++readEpoch.current;if(refreshRequest.current)refreshRequest.current.invalidated=true};
  },[scope,bridge,open]);
  useEffect(()=>{setError('');setPollPaused(false)},[bridge,projectId,nodeId]);
  useEffect(() => {
    let gone = false;
    setApproval(undefined);
    if (!open || !api.getBlenderProduction || visible) return;
    let id: string | null = null;
    try { id = localStorage.getItem(storageKey(projectId, nodeId)); } catch { /* Non-fatal. */ }
    if (!id || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id)) return;
    setRecovering(true);
    void (async () => {
      try {
        const restored = await readProductionTask(api, projectId, nodeId, id!);
        if (gone) return;
        if (!restored || !matches(restored, id!)) throw new Error('任务来源不匹配');
        // task ID is only a lookup hint. Rebind video fill only after verifying
        // the host planKey against the current normalized plan; never persist consent.
        const samePlan = await matchingPlanKey(plan, restored.planKey);
        if (gone) return;
        setError('');
        setCurrent({ task: restored, scope: samePlan && live.current.scope === scope ? scope : '' });
      } catch {
        if (!gone) setError('保存的 Blender 任务读取失败或归属不匹配；未恢复审批，请重新打开面板重试。');
      } finally { if (!gone) setRecovering(false); }
    })();
    return () => { gone = true; setRecovering(false); };
    // Recover by project/node only, not on plan edits or every task progress update.
  }, [projectId, nodeId, bridge, open]);
  useEffect(() => {
    if (!open || busy || refreshing || !task || !active(task) || pollPaused || !api.getBlenderProduction) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const id = task.id;
    const generation = readEpoch.current;
    const poll = async () => {
      try {
        const next = await readProductionTask(api, projectId, nodeId, id);
        if (gone || readEpoch.current !== generation) return;
        if (!next || !matches(next, id) || next.planKey !== task.planKey || next.action !== task.action) throw new Error('任务来源不匹配');
        setCurrent({ scope: visible!.scope, task: next });
        if (active(next)) timer = setTimeout(() => void poll(), 1000);
      } catch {
        if (!gone && readEpoch.current === generation) { setError('任务状态读取失败或来源不匹配；已停止轮询，请显式刷新。'); setPollPaused(true); }
      }
    };
    timer = setTimeout(() => void poll(), 1000);
    return () => { gone = true; if (timer) clearTimeout(timer); };
    // Task identity, not every progress update, owns the polling timer.
  }, [open, busy, refreshing, scope, bridge, task?.id, task?.status, isCurrent, pollPaused]);

  async function refresh(record=visible){
    if(!record||!belongs(record)||lock.current||refreshRequest.current||!api.getBlenderProduction)return;
    const selected=record,request={generation:++readEpoch.current,invalidated:false};
    ++epoch.current;refreshRequest.current=request;setRefreshing(true);setPollPaused(true);
    const same=()=>live.current.scope===scope&&live.current.bridge===api&&liveTaskId.current===selected.task.id;
    const valid=()=>!request.invalidated&&readEpoch.current===request.generation&&live.current.open&&same();
    try{
      const next=await readProductionTask(api,projectId,nodeId,selected.task.id,{fresh:true,valid});
      if(!valid())return;
      if(!next||!matches(next,selected.task.id)||next.planKey!==selected.task.planKey||next.action!==selected.task.action)throw Error('任务来源不匹配');
      setCurrent({...selected,task:next});setPollPaused(false);setError('');
    }catch{
      if(valid()){setError('任务状态读取失败或来源不匹配；已停止轮询，请显式刷新。');setPollPaused(true)}
    }finally{
      if(refreshRequest.current===request){
        refreshRequest.current=undefined;
        if(request.invalidated)return;
        setRefreshing(false);
        if(!valid()&&same()){setPollPaused(true);setError('本次刷新已中断；已停止轮询，请显式刷新。')}
      }
    }
  }

  async function start(action: BlenderProductionCommand['action']) {
    if (disabled || recovering || !open || approval !== scope || lock.current || active(task) || !api.startBlenderProduction) return;
    const generation = epoch.current;
    lock.current = true; setBusy(true); setApproval(undefined); setError(''); setPollPaused(false);
    if (visible) setPrevious(values => [visible, ...values]);
    setCurrent(undefined);
    try {
      const next = await api.startBlenderProduction({ projectId, nodeId, baseRevision, plan, action, approved: true });
      if (!matches(next) || next.action !== action) throw new Error('任务来源不匹配');
      rememberTask(next);
      if (epoch.current !== generation) return;
      setCurrent({ scope, task: next });
    } catch {
      if (epoch.current === generation) setError('Blender 生产启动失败；旧产物未变更。重试前请再次明确批准。');
    } finally {
      if (epoch.current === generation) { lock.current = false; setBusy(false); }
    }
  }
  async function operate(kind: 'cancel' | 'video' | 'restore', record = visible) {
    if (!record || !belongs(record) || lock.current || refreshing) return;
    const selected = record;
    const generation = ++epoch.current;
    ++readEpoch.current;
    lock.current = true; setBusy(true); setError('');
    try {
      if (kind === 'cancel' && api.cancelBlenderProduction) {
        const next = await api.cancelBlenderProduction({ projectId: selected.task.projectId, id: selected.task.id });
        if (!next || !matches(next, selected.task.id) || next.planKey !== selected.task.planKey || next.action !== selected.task.action) throw new Error('任务来源不匹配');
        if (epoch.current === generation) setCurrent({ ...selected, task: next });
      } else if (kind === 'video' && !disabled && isCurrent && selected.task.status === 'succeeded' && selected.task.action === 'render' && blenderProductionArtifactUrl(selected.task.artifacts?.video)) {
        await onVideo?.(selected.task);
      } else if (kind === 'restore' && !disabled && selected.task.status === 'succeeded' && selected.task.plan && blenderProductionArtifactUrl(selected.task.artifacts?.blend)) {
        onRestore?.(selected.task.plan);
        setApproval(undefined);
      }
    } catch {
      if (epoch.current === generation) setError(kind === 'video' ? '视频回填失败；真实产物仍保留，可显式重试回填。' : kind === 'cancel' ? '取消失败；任务可能仍在宿主执行，请刷新状态。' : '操作失败或任务来源不匹配；未替换草稿或产物。');
    } finally {
      if (epoch.current === generation) { lock.current = false; setBusy(false); }
    }
  }
  function outputs(record: Record, historical: boolean) {
    const { task: value } = record;
    const blend = blenderProductionArtifactUrl(value.artifacts?.blend);
    const png = blenderProductionArtifactUrl(value.artifacts?.png);
    const video = blenderProductionArtifactUrl(value.artifacts?.video);
    return <div className="blender-production-output" key={value.id}>
      <p>{historical ? '历史产物（不可视频回填，可重开原草稿）' : '本次任务'} · {labels[value.action]} · {statuses[value.status]}<small>任务 {value.id}</small></p>
      <nav aria-label={historical ? '历史产物下载' : '本次产物下载'}>
        {blend && <a href={blend} download>下载 .blend 工程</a>}
        {png && <a href={png} download>下载 PNG</a>}
        {video && <a href={video} download>下载 MP4</a>}
      </nav>
      {png && <img src={png} alt={historical ? '历史 Blender 真实预览' : 'Blender 真实预览'} loading="lazy" />}
      {value.status === 'succeeded' && <div className="blender-production-actions">
        {!historical && video && value.action === 'render' && onVideo && <button type="button" disabled={disabled || busy || refreshing} onClick={() => void operate('video')}>将本次真实 MP4 回填到视频节点</button>}
        {blend && onRestore && <button type="button" disabled={disabled || busy || refreshing || !value.plan} onClick={() => void operate('restore', record)}>重开工程草稿</button>}
        {blend && onRestore && !value.plan && <p>宿主尚未返回保存的 plan 草稿，请刷新任务。</p>}
      </div>}
    </div>;
  }
  return <section className="blender-production-panel" aria-label="本机 Blender 生产">
    <header><strong>本机 Blender 生产</strong><button type="button" onClick={() => {++epoch.current;++readEpoch.current;setOpen(value => !value)}}>{open ? '关闭生产面板' : '展开生产面板'}</button></header>
    {open && <>
      <p>由本机 Blender 保存可编辑工程、生成真实 PNG 或 MP4。不上传场景，不调用付费模型。</p>
      <p className="blender-production-note">样例是基础体组合，不是 AI 高模或骨骼角色。重开草稿只读取宿主保存的受信 plan，不是浏览器导入任意 .blend；实物工程由宿主新进程重开渲染。</p>
      {disabled && <p>请先保存当前修改并等待编辑操作完成，再批准生产或回填。</p>}
      {!api.startBlenderProduction && <p role="status">当前宿主尚未提供 Blender 生产接口。</p>}
      <label className="blender-production-approval"><input type="checkbox" checked={approval === scope} disabled={disabled || busy || refreshing || recovering || active(task) || !api.startBlenderProduction} onChange={event => setApproval(event.target.checked ? scope : undefined)} />批准本次本机 Blender 生产</label>
      <div className="blender-production-actions">{(Object.keys(labels) as BlenderProductionCommand['action'][]).map(action => <button type="button" key={action} disabled={disabled || busy || refreshing || recovering || approval !== scope || active(task) || !api.startBlenderProduction} onClick={() => void start(action)}>{labels[action]}</button>)}</div>
      {recovering && <p role="status">正在从宿主恢复保存的任务…</p>}
      {(busy||refreshing) && <p role="status">正在处理本次操作…</p>}
      {task && <div className="blender-production-status" aria-live="polite">
        <p>{statuses[task.status]} · {task.message}</p>
        <progress aria-label="Blender 生产进度" max={1} value={task.progress} />
        {task.error && <p role="alert">{task.error}</p>}
        {active(task) && <button type="button" disabled={busy || refreshing || !api.cancelBlenderProduction} onClick={() => void operate('cancel')}>取消本机 Blender 任务</button>}
        <button type="button" disabled={busy || refreshing || !api.getBlenderProduction} onClick={() => void refresh()}>刷新任务状态</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {visible && outputs(visible, !isCurrent)}
      {previous.filter(belongs).map(record => outputs(record, true))}
    </>}
  </section>;
}
