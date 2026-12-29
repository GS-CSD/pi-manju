import { QueueSlots, rateLabel } from './StudioWorkflowQueue';
import { useEffect, useState } from 'react';
import type { WorkflowPerformance } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';

export type PerformanceProps = {
  bridge?: Pick<VideoStudioBridge, 'getWorkflowPerformance'>;
  projectId: string;
  projects?: readonly { id: string; title: string; nodes: readonly { id: string }[] }[];
  nodes: readonly { id: string }[];
  locate(id: string): void;
};

const phases = {
  waiting: '等待依赖', ready: '就绪', submitting: '提交中', remote: '远端执行', polling: '查询等待',
  cooldown: '冷却', unresolved: '未决', done: '完成', failed: '失败'
};

// Never echo provider messages, node titles or arbitrary identifiers in diagnostics.
function reasonLabel(reason: string) {
  if (/^(连接并发已满|流程并发已满|提交槽已满|服务并发已满|Codex 生图并发已满|等待同一 LibTV 画布|等待自适应窗口|等待 \d+ 个上游结果|本次未派发)$/.test(reason)) return reason;
  if (/429|限流|rate.limit/i.test(reason)) return '429 / 限流';
  if (/熔断|cooldown|冷却/i.test(reason)) return '连接冷却或熔断';
  if (/上游|依赖|dependency/i.test(reason)) return '等待上游依赖';
  if (/暂停|paused/i.test(reason)) return '流程暂停';
  if (/并发|容量|占满|已满|空位|capacity/i.test(reason)) return '等待并发空位';
  if (/超时|timeout/i.test(reason)) return '执行超时';
  if (/重试|retry/i.test(reason)) return '等待重试';
  if (/未决|核对|未知|unresolved/i.test(reason)) return '提交结果待核对';
  if (/取消|cancel/i.test(reason)) return '任务已取消';
  if (/失败|failed/i.test(reason)) return '任务失败';
  return '请在节点详情中核对状态';
}

function latency({ n, p50, p95 }: WorkflowPerformance['queueMs']) {
  const ms = (value?: number) => value == null ? '—' : `${Math.round(value)} ms`;
  return `样本 ${n} · ${n ? `P50 ${ms(p50)} · P95 ${ms(p95)}` : '无样本'}`;
}

export function StudioWorkflowPerformance({ bridge, projectId: currentId, projects = [], nodes, locate }: PerformanceProps) {
  const [selectedId, setSelectedId] = useState(currentId);
  const other = selectedId !== currentId ? projects.find(item => item.id === selectedId) : undefined;
  const projectId = other?.id ?? currentId;
  const [minutes, setMinutes] = useState(5);
  const [connectionId, setConnectionId] = useState('');
  const [connections, setConnections] = useState<string[]>([]);
  const [report, setData] = useState<WorkflowPerformance | null>();
  const data = report && report.projectId !== projectId ? undefined : report;
  useEffect(() => {
    setData(undefined);
    if (!bridge?.getWorkflowPerformance) return;
    let disposed = false;
    let timer: number;
    async function refresh() {
      try {
        const result = await bridge?.getWorkflowPerformance?.({ projectId, minutes, ...(connectionId && { connectionId }) });
        if (disposed) return;
        if (!result || result.projectId !== projectId) { setData(null); return; }
        setConnections(previous => [...new Set([...(connectionId ? previous : []), ...result.connections, ...(result.shared ?? []).map(c => c.connectionId), ...result.live.connections.map(c => c.connectionId)])]);
        setData(result);
      } catch {
        if (!disposed) setData(null);
      } finally {
        if (!disposed) timer = window.setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [bridge, projectId, minutes, connectionId]);

  const connectionName = (id: string) => /^[\w.-]{1,48}$/.test(id) && !/^(sk-|bearer|token|api[_-]?key)/i.test(id)
    ? id : `连接 ${connections.indexOf(id) + 1}`;
  const live = data?.live;
  const slots = live?.slots;
  const resources = slots && [
    ['提交', slots.submitting, slots.maxSubmitting], ['远端', slots.remote, slots.maxRemote], ['轮询', slots.polling, slots.maxPolling]
  ] as const;
  const full = resources?.filter(([, used, max]) => used >= max).map(([name]) => name);
  const counts = new Map<string, number>();
  const blocked: { nodeId: string; reason: string; at?: number }[] = [];
  for (const node of live?.nodes ?? []) {
    counts.set(node.phase, (counts.get(node.phase) ?? 0) + 1);
    if (node.phase !== 'failed' && node.phase !== 'done' &&
      (node.reason || ['waiting', 'cooldown', 'unresolved'].includes(node.phase) || (node.phase === 'ready' && live?.paused))) {
      blocked.push({ nodeId: node.nodeId, reason: node.reason ? reasonLabel(node.reason) : node.phase === 'ready' ? '流程暂停' : phases[node.phase] });
    }
  }
  const positions = new Map((other?.nodes ?? nodes).map((node, i) => [node.id, i + 1]));
  function diagnostics(title: string, rows: typeof blocked) {
    return <>
      <div className="queue-line"><strong>{title}</strong>{rows.length || '暂无'}</div>
      {rows.length > 0 && <ul aria-label={title} tabIndex={0}>{rows.map(({ nodeId, reason, at }, index) =>
        <li className="queue-line" key={`${nodeId}:${at}:${index}`}>
          {!positions.has(nodeId) ? '节点已不在画布' : other ? <span>节点 {positions.get(nodeId)}</span> :
            <button type="button" onClick={() => locate(nodeId)}>定位节点 {positions.get(nodeId)}</button>}
          <div>{reason}</div>{at != null && <small>{new Date(at).toLocaleTimeString()}</small>}
        </li>)}</ul>}
    </>;
  }
  return <div className="workflow-queue">
    <strong>{other ? '其他项目' : '当前项目'} · 工作流性能</strong>
    <details><summary>统计口径 · 最近 {minutes} 分钟</summary>
      <small>历史样本仅统计本进程画布工作流，单节点和自主 Agent 不计入。宿主重启清空样本{data && `（本次自 ${new Date(data.startedAt).toLocaleString()} 起）`}。</small>
      <small>每分钟终态量 = 窗口内成功、失败和取消的任务总数 ÷ {minutes} 分钟。即使启动不足一个窗口，也按完整窗口计算。</small>
      <small>排队：依赖就绪到派发。执行：首次派发到终态。</small>
      <small>提交尝试含安全重提，不含原任务查询。</small>
      <small>耗时只计起止时间齐全的样本。P50 和 P95 取升序中达到 50% 和 95% 的首个样本。异常最多显示最近 50 条。</small>
      <small>可筛选最近加载的项目。资源条显示筛选范围内的占用和宿主上限，自适应并发与熔断属于本进程。每 5 秒刷新。</small>
      {data?.shared && <small>共享区显示同机同任务目录的即时合计，不受时间窗口影响。仅列所选项目已保存的连接（最多 128 个）。单节点与工作流共享提交速率和查询名额，查询总上限 4，同一任务串行。429 冷却同时限制提交和查询。速率和冷却跨重启保留。</small>}
    </details>
    <div className="queue-line queue-filters">
      {projects.some(item => item.id !== currentId) && <label>项目筛选<select value={projectId} onChange={e => {
        setSelectedId(e.target.value);
        setConnections([]);
        setConnectionId('');
        setData(undefined);
      }}>
        <option value={currentId}>当前项目</option>
        {projects.filter(item => item.id !== currentId).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>}
      <label>时间窗口<select value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
        {[1, 5, 15, 60].map(m => <option key={m} value={m}>{m} 分钟</option>)}
      </select></label>
      <label style={{ minWidth: 0 }}>连接筛选<select style={{ maxWidth: '100%' }} value={connectionId} onChange={e => setConnectionId(e.target.value)}>
        <option value="">全部连接</option>
        {connections.map(id => <option key={id} value={id}>{connectionName(id)}</option>)}
      </select></label>
    </div>
    {other && <small>正在查看其他项目。请从项目中心进入该项目后定位节点。队列操作仍属于当前画布。</small>}
    {!bridge?.getWorkflowPerformance ? <small>当前宿主不支持性能统计。</small> : data === null ? <small role="alert">读取性能失败，稍后自动重试。</small> : !data ? <small>正在读取性能…</small> : live && <>
      {data.shared && <>
        <div className="queue-line"><strong>本机共享 · 连接</strong><small>跨进程合计 · 每 5 秒刷新</small></div>
        {data.shared.length ? <ul aria-label="共享连接" tabIndex={0}>{data.shared.map(c =>
          <li className="queue-line" key={c.connectionId}>
            <b>{connectionName(c.connectionId)}</b>
            <span className={c.querying >= c.queryLimit ? 'queue-full' : undefined}>查询 {c.querying}/{c.queryLimit}</span>
            <span>等待查询 {c.waiting}</span>
            <span>提交 {rateLabel(c.perMinute)}</span>
            {c.retryAt != null && c.retryAt > data.now && <span className="queue-full">HTTP 429 · 冷却 {Math.ceil((c.retryAt - data.now) / 1000)} 秒</span>}
            {c.nextAt != null && c.nextAt > data.now && <span>提交限速 · {Math.ceil((c.nextAt - data.now) / 1000)} 秒后补充额度</span>}
          </li>)}</ul> : <small>所选范围没有已保存的可见连接。</small>}
        <div className="queue-line"><strong>本进程 · 画布工作流</strong><small>最近 {minutes} 分钟</small></div>
      </>}
      {data.truncated && <small>记录已截断，窗口统计可能不完整。</small>}
      <div className="queue-line"><b>终态任务 {data.success + data.failed + data.cancelled}</b> 成功 {data.success} · 失败 {data.failed} · 取消 {data.cancelled}
        <b>每分钟终态量 {data.perMinute.toFixed(2)}</b>
      </div>
      <div>提交尝试 {data.attempts} · 重试 {data.retries} · 429 限流 {data.rateLimited}</div>
      <div>排队耗时 · {latency(data.queueMs)}</div>
      <div>执行耗时 · {latency(data.executionMs)}</div>
      <div className="queue-line"><strong>实时状态{live.paused && ' · 已暂停'}</strong></div>
      <div className="queue-phases">
        {Object.entries(phases).map(([key, name]) => <span key={key} className={counts.has(key) ? 'queue-active' : undefined}>{name} {counts.get(key) ?? 0}</span>)}
      </div>
      <div className="queue-line"><strong>资源占用</strong>{full?.length ? <span className="queue-full">{full.join('、')}已满</span> : '所选范围 / 宿主上限'}</div>
      {slots && <QueueSlots slots={slots} queryLabel="轮询" />}
      {live.connections.length > 0 && <ul aria-label="瓶颈与冷却" tabIndex={0}>{live.connections.map(c => <li className="queue-line" key={c.connectionId}>
        <div>{connectionName(c.connectionId)}</div><span>并发 {c.busy}/{c.limit}{c.busy >= c.limit && ' 已满'} · 速率 {rateLabel(c.perMinute)}</span>
        <span>{({ closed: '正常', open: '熔断', 'half-open': '探测恢复' })[c.state]}
          {c.cooldownUntil != null && c.cooldownUntil > live.now && ` · 冷却剩余 ${Math.ceil((c.cooldownUntil - live.now) / 1000)} 秒`}</span>
      </li>)}</ul>}
      {diagnostics('当前阻塞原因', blocked)}
      {diagnostics('窗口内历史异常', data.issues.map(({ nodeId, reason, at }) => ({ nodeId, reason: reasonLabel(reason), at })))}
    </>}
  </div>;
}
