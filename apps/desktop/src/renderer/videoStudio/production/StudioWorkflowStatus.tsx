import {videoTask,VideoProgressBar} from '../canvas/VideoGenerationProgress';
import {useRef, useState} from "react";
import { StudioWorkflowQueue, type QueueControl } from './StudioWorkflowQueue';
import { workflowCapacity, workflowRateLimited, workflowWaits, canvasWorkflowActiveNodeIds, type CanvasWorkflowConnection, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";

import { StudioWorkflowPerformance, type PerformanceProps } from './StudioWorkflowPerformance';

export function StudioWorkflowStatus({ run, busy, connection, canStop, onStop, onClose, onControl, performance }: {
  performance?: PerformanceProps;
  onControl?: QueueControl;
  run?: CanvasWorkflowRun; busy: boolean; connection: CanvasWorkflowConnection; canStop: boolean;
  onStop(): void; onClose(): void;
}): JSX.Element {
  const [expandedRun, setExpandedRun] = useState<string>();
  const toggle = useRef<HTMLButtonElement>(null);
  const identity = JSON.stringify([run?.projectId, run?.baseRevision, run?.id, busy && !run]);
  const expanded = expandedRun === identity;
  const queue = run?.queue;
  const nodes = new Map(run?.project.graph.nodes.map(node => [node.id, node]));
  const activeIds = run ? canvasWorkflowActiveNodeIds(run) : [];
  const completed=new Set(run?.completedNodeIds), active=new Set(activeIds);
  const pendingIds = run?.plan.executeNodeIds.filter(id => !completed.has(id) && !active.has(id) && !Object.hasOwn(run.jobs,id)) ?? [];
  const waits=busy && !queue && run?.scheduling ? workflowWaits(run.project,run.plan.executeNodeIds) : undefined;
  const readyCount=pendingIds.filter(id=>[...waits?.get(id)??[]].every(parent=>completed.has(parent))).length;
  const slots = expanded && !queue && run?.scheduling ? workflowCapacity([run], run.scheduling) : undefined;
  function waitingReason(id: string) {
    const parents = [...waits?.get(id) ?? []].filter(parent => !completed.has(parent));
    if (parents.length) {
      const names = parents.slice(0, 2).map(parent => nodes.get(parent)?.title || parent).join("、");
      return "等待上游 " + names + (parents.length > 2 ? " 等 " + parents.length + " 个节点" : "");
    }
    return slots?.blockedBy(run!.projectId, nodes.get(id)?.providerBinding?.connectionId)
      ?? (activeIds.length >= run!.scheduling!.maxPerWorkflow ? "本流程并发已满" : "等待调度空位");
  }
  const count = queue?.nodes.filter(node => node.phase !== 'done' && node.phase !== 'failed').length ?? pendingIds.length;
  const [showPerformance, setShowPerformance] = useState(false);
  const performanceToggle = useRef<HTMLButtonElement>(null);
  function closePerformance() {
    setShowPerformance(false);
    performanceToggle.current?.focus();
  }
  const entry = <><button ref={toggle} type="button" aria-expanded={expanded} onClick={() => { setShowPerformance(false); setExpandedRun(expanded ? undefined : identity); }}>
    {expanded ? '收起队列' : '查看队列'}{run && ` · ${count}`}
  </button>
    {performance && <button type="button" ref={performanceToggle} aria-expanded={showPerformance} onClick={() => {
      setExpandedRun(undefined);
      setShowPerformance(!showPerformance);
    }}>{showPerformance ? '关闭性能' : '性能'}</button>}
  </>;
  if (showPerformance && performance) return <section className="studio-workflow-status" aria-label="工作流性能" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); closePerformance(); }
  }}>
    {entry}
    <StudioWorkflowPerformance key={performance.projectId} {...performance} locate={id => { closePerformance(); performance.locate(id); }} />
    {busy && <button type="button" onClick={onStop} disabled={!canStop || run?.status === 'stopping'}>停止当前画布后续调度</button>}
  </section>;
  function escape(event: React.KeyboardEvent) {
    if (expanded && event.key === 'Escape') {
      event.stopPropagation();
      setExpandedRun(undefined);
      toggle.current?.focus();
    }
  }
  if (!run && !busy) return <div className="studio-workflow-status queue-idle" onKeyDown={escape}>
    {entry}
    {expanded && <div role="region" aria-label="工作流队列">当前没有工作流。启动多节点流程后，可在这里查看进度、调整优先级和连接速率。单独提交的任务请在节点详情中查看。</div>}
  </div>;
  return <section className="studio-workflow-status" aria-label="Agent 流程状态" onKeyDown={escape}>
    {entry}
    {busy && <small role="status" aria-label="流程连接状态">{({ live: "实时同步", connecting: "连接实时通道…", reconnecting: "正在重连 · 轮询兜底", polling: "轮询同步" } as const)[connection]}</small>}
    <strong>{run ? ({ queued: "等待执行", running: "流程执行中", stopping: "停止后续调度中", stopped: "后续调度已停止", succeeded: "流程完成", failed: "流程失败", paused: "流程已暂停" } as const)[run.status] : "恢复流程状态…"}</strong>
    {run && <span>{run.completedNodeIds.length} / {run.plan.executeNodeIds.length} 个 Agent 完成 · {activeIds.length} 个活动任务</span>}
    {run?.status === "succeeded" && run.project.graph.nodes.some(node => node.capabilityId === "timeline.compose") && <small>生成任务已完成；打开剪辑节点编排素材并导出成片。</small>}
    {run?.scheduling && <small>并发上限：本流程 {run.scheduling.maxPerWorkflow} · 每连接 {run.scheduling.maxPerConnection} · 服务共 {run.scheduling.maxActiveNodes}</small>}
    {busy && !queue && run?.scheduling && <small>就绪等待 {readyCount} · 依赖等待 {pendingIds.length - readyCount}</small>}
    {!!activeIds.length && <ul className="studio-workflow-agents" aria-label="活动 Agent 列表">{activeIds.map(id => {
      const job = Object.hasOwn(run!.jobs, id) ? run!.jobs[id] : undefined;
      const title = nodes.get(id)?.title ?? id;
      const status = job ? ({ submitting: "提交中", queued: "平台排队", running: "生成中", retrying: "等待重试", paused: "结果待核对", succeeded: "完成", failed: "失败", cancelled: "已取消" } as const)[job.status] : busy ? "准备提交" : "提交结果未知";
      const retry = busy && run?.status === "running" && job?.status === "retrying" && job.nextPollAt
        ? Date.parse(job.nextPollAt) : NaN;
      const video=busy && job ? videoTask(job) : undefined;
      return <li key={id}><span>{title}{!video && ' · '+status}</span>
        {video && <VideoProgressBar title={title} task={video}/>}
        {job && Number.isFinite(retry) && <small>{workflowRateLimited(job) ? "连接限流 · " : ""}第 {job.retryCount} 次重试 · 最早 {new Date(retry).toLocaleTimeString("zh-CN", {hour12:false})}</small>}
        {!video && typeof job?.progress === "number" && <label className="studio-workflow-progress">平台进度 <progress aria-label={activeIds.length === 1 ? "当前 Agent 进度" : `Agent ${id} 进度`} max={1} value={job.progress} /> {Math.round(job.progress * 100)}%</label>}
      </li>;
    })}</ul>}
    {expanded && run && queue && <StudioWorkflowQueue key={identity} run={run} queue={queue} onControl={onControl} pendingIds={pendingIds} />}
    {expanded && !queue && (!busy || !run?.scheduling || run.status === 'stopping' || !pendingIds.length) &&
      <small>{!run ? '正在同步流程队列…' : '暂无可用的调度队列快照。'}</small>}
    {!busy && !!activeIds.length && <small>后续调度已停止，但平台任务可能仍在运行。请在对应节点详情查询原任务，不要直接重跑。</small>}
    {run?.error && <small role="alert">{run.error}</small>}
    {busy ? <button type="button" onClick={onStop} disabled={!canStop || run?.status === "stopping"}>停止后续调度</button>
      : <button type="button" aria-label="关闭流程状态" onClick={onClose}>关闭</button>}
    {expanded && !queue && busy && run?.scheduling && run.status !== "stopping" && pendingIds.length > 0 &&
      <ul className="studio-workflow-agents" aria-label="等待队列">{pendingIds.map(id =>
        <li key={id}><span>{nodes.get(id)?.title || id}</span><small>{waitingReason(id)}</small></li>
      )}</ul>}
  </section>;
}
