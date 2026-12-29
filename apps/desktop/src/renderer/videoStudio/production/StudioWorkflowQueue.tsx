import { useEffect, useState } from 'react';
import type { CanvasWorkflowRun, WorkflowQueueCommand } from '@jarvis/runtime/videoStudio/browser';
import './studioWorkflowQueue.css';

type Queue = NonNullable<CanvasWorkflowRun['queue']>;
export type QueueControl = (command: WorkflowQueueCommand) => Promise<void>;
const phases = {
  waiting: '等待依赖', ready: '就绪', submitting: '提交中', remote: '远端执行', polling: '查询等待',
  cooldown: '冷却', unresolved: '未决', done: '完成', failed: '失败'
};
const states = { closed: '正常', open: '熔断', 'half-open': '探测恢复' };
const priorities = Array.from({ length: 11 }, (_, index) => index - 5);

export function QueueSlots({ slots, queryLabel }: { slots: Queue['slots']; queryLabel: string }) {
  const resources = [
    ['提交', slots.submitting, slots.maxSubmitting], ['远端', slots.remote, slots.maxRemote],
    [queryLabel, slots.polling, slots.maxPolling]
  ] as const;
  return <div role="group" aria-label="并发占用">
    <div className="queue-slots">{resources.map(([name, used, max]) =>
      <div key={name} className={used >= max ? 'queue-full' : undefined}>
        {name} {used}/{max}{used >= max && ' 已满'}
        <meter aria-label={`${name}槽占用`} value={used} max={max} />
      </div>)}</div>
    <small>远端槽含预留和未决任务。</small>
  </div>;
}

export function rateLabel(rate: number) {
  return rate === 0 ? '不限' : `${rate} 次/分钟`;
}

function duration(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function ConnectionPolicy({ policy, disabled, apply }: {
  policy: Queue['connections'][number]; disabled: boolean; apply(rate: number, adaptive: boolean): void;
}) {
  const { connectionId, perMinute, adaptive } = policy;
  const [draft, setDraft] = useState(String(perMinute));
  const [auto, setAuto] = useState(adaptive);
  const rate = Number(draft);
  const valid = draft !== '' && Number.isInteger(rate) && rate >= 0 && rate <= 600;
  return <form onSubmit={event => {
    event.preventDefault();
    if (!disabled && valid) apply(rate, auto);
  }}>
    <label>每分钟 <input aria-label={`${connectionId} 每分钟速率`} type="number" required min={0} max={600}
      disabled={disabled} value={draft} aria-invalid={!valid} onChange={event => setDraft(event.target.value)} /></label>
    <label><input type="checkbox" aria-label={`${connectionId} 自适应`} checked={auto} disabled={disabled}
      onChange={event => setAuto(event.target.checked)} /> 自适应</label>
    <button type="submit" aria-label={`应用 ${connectionId} 连接策略`}
      disabled={disabled || !valid || (rate === perMinute && auto === adaptive)}>应用</button>
    {!valid && <small role="alert">请输入 0 到 600 的整数</small>}
  </form>;
}

export function StudioWorkflowQueue({ run, queue, onControl, pendingIds }: {
  run: CanvasWorkflowRun; queue: Queue; onControl?: QueueControl; pendingIds: string[];
}) {
  const { nodes, connections, slots, paused, etaMs } = queue;
  const { sequence, projectId, baseRevision } = run;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const [clock, setClock] = useState({ start: queue.now, elapsed: 0 });
  const ticking = nodes.some(node => node.dueAt != null && node.dueAt > queue.now) ||
    connections.some(item => item.cooldownUntil != null && item.cooldownUntil > queue.now);
  useEffect(() => {
    if (!ticking) return;
    const start = Date.now();
    const timer = window.setInterval(() => setClock({ start: queue.now, elapsed: Date.now() - start }), 1000);
    return () => window.clearInterval(timer);
  }, [queue.now, ticking]);
  const now = queue.now + (clock.start === queue.now ? clock.elapsed : 0);
  const names = new Map(run.project.graph.nodes.map(node => [node.id, node.title]));
  const pending = new Set(pendingIds);
  const available = !!onControl && Number.isSafeInteger(sequence) && sequence! >= 0;
  const editable = available && (run.status === 'running' || run.status === 'queued');
  const unresolved = nodes.filter(node => node.phase === 'unresolved').length;
  const version = { runId: run.id, projectId, baseRevision, sequence: sequence! };
  async function send(command: WorkflowQueueCommand) {
    if (sending || !onControl || !available || (!editable && command.type !== 'reconcile')) return;
    setSending(true);
    setError(false);
    try { await onControl(command); }
    catch { setError(true); }
    finally { setSending(false); }
  }
  return <section className="workflow-queue" aria-label="工作流队列" aria-busy={sending}>
    <div className="queue-line">
      <strong>{paused ? '已暂停派发' : '工作流队列'}</strong>
      {editable && <button type="button" className="queue-primary" disabled={sending}
        onClick={() => void send({ ...version, type: paused ? 'resume' : 'pause' })}>{paused ? '恢复派发' : '暂停派发'}</button>}
      {unresolved > 0 && <button type="button" disabled={!available || sending}
        onClick={() => void send({ ...version, type: 'reconcile' })}>核对未决（只读） · {unresolved}</button>}
      {etaMs != null && Number.isFinite(etaMs) && etaMs >= 0 && <div><b>预计剩余 {duration(etaMs)}</b><small>基于关键路径估算，非保证值。</small></div>}
    </div>
    {editable && <small>暂停只停止新派发，不撤回已派发的任务。</small>}
    {!available && <small>当前队列仅供查看，暂时无法操作。</small>}
    {sending && <div role="status">正在同步队列…</div>}
    {error && <div role="alert">操作未确认，请核对最新队列状态后再试。</div>}
    <div className="queue-line"><strong>资源占用</strong><b>就绪 {nodes.filter(node => node.phase === 'ready').length}</b></div>
    <QueueSlots slots={slots} queryLabel="查询" />
    {connections.length > 0 && <>
      <div className="queue-line"><strong>连接策略</strong>每分钟 1–600 次，0 不限</div>
      <small>同一任务目录共享提交速率，重启保留。自适应并发只在本进程生效。</small>
      <ul aria-label="连接策略列表" tabIndex={0}>
    {connections.map(policy => {
      const { connectionId, state, busy, limit, cooldownUntil } = policy;
      return <li className="queue-line" key={connectionId}>
        <div>{connectionId}<small>{states[state]} · 并发 {busy}/{limit} · 速率 {rateLabel(policy.perMinute)}
          {cooldownUntil != null && cooldownUntil > now && ` · 冷却剩余 ${duration(cooldownUntil - now)}`}</small></div>
        <ConnectionPolicy key={`${policy.perMinute}:${policy.adaptive}`} policy={policy} disabled={!editable || sending}
          apply={(perMinute, adaptive) => void send({ ...version, type: 'policy', connectionId, perMinute, adaptive })} />
      </li>;
    })}</ul></>}
    <div className="queue-line"><strong>任务 · {nodes.length}</strong>{editable && '优先级越高越先派发'}</div>
    <ul aria-label="任务队列" tabIndex={0}>{nodes.map(({ nodeId, phase, reason, dueAt, critical, priority }) => {
      const title = names.get(nodeId) || nodeId;
      const canPrioritize = editable && pending.has(nodeId) && ['waiting', 'ready', 'cooldown'].includes(phase);
      return <li key={nodeId} className="queue-line">
        <div>{title} {critical && <b>关键链</b>}
          <small>{phases[phase]}{reason && ` · ${reason}`}{dueAt != null && dueAt > now && ` · ${duration(dueAt - now)}后`}</small>
        </div>
        {canPrioritize ? <label>优先级 <select aria-label={`${title} 优先级`} disabled={sending} value={priority}
          onChange={event => void send({ ...version, type: 'priority', nodeId, priority: Number(event.target.value) })}>
          {priorities.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label> : `优先级 ${priority}`}
      </li>;
    })}</ul>
  </section>;
}
