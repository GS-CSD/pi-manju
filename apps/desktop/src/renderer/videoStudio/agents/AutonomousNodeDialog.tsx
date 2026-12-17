import { useEffect, useState } from "react";
import type { DiscoveredModel, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { AutonomousNodeRun, AutonomousNodePolicy } from "../../../agent/autonomous/autonomousNodeTypes";
import type { VideoStudioBridge } from "../../../videoStudioBridge";

const labels: Record<string, string> = { running: "运行中", succeeded: "评估通过", review_required: "待人工审阅", paused: "已暂停", stopped: "已停止", failed: "失败",
  planning: "独立规划", executing: "工具执行", evaluating: "结果评估", finished: "已结束" };
export function AutonomousNodeDialog({ project, nodeId, models, bridge, onClose, onApply, historicalOnly = false }: {
  project: VideoProject; nodeId: string; models: DiscoveredModel[]; bridge?: VideoStudioBridge;
  onClose(): void; onApply(run: AutonomousNodeRun, jobId: string): void; historicalOnly?: boolean;
}): JSX.Element {
  const node = project.graph.nodes.find(item => item.id === nodeId);
  const controllers = models.filter(model => model.capabilities.some(cap => cap.id === "chat.completions" && cap.verified && cap.status !== "rejected"));
  const tools = models.filter(model => model.connectionId === node?.providerBinding?.connectionId && model.capabilities.some(cap => cap.id === node.capabilityId && cap.verified && cap.status !== "rejected"));
  const [controller, setController] = useState(""); const [selected, setSelected] = useState<string[]>([]);
  const [goal, setGoal] = useState(typeof node?.params.prompt === "string" ? node.params.prompt : "");
  const [approved, setApproved] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [evaluateImages, setEvaluateImages] = useState(false);
  const [runs, setRuns] = useState<AutonomousNodeRun[]>([]); const [loaded, setLoaded] = useState(false);
  const [policy, setPolicy] = useState<AutonomousNodePolicy>({ maxRounds: 2, maxToolCalls: 2, maxTokens: 32768, maxDurationMs: 300000,
    maxCostMicros: 0, controllerCallCostMicros: 0, generationCostMicros: 0 });
  useEffect(() => {
    let disposed = false; let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        if (!bridge?.listAutonomousNodes) throw new Error("当前服务不支持自主 Agent，请在构建后重启后端。");
        const next = await bridge.listAutonomousNodes(project.id);
        if (!disposed) { setRuns(next); setLoaded(true); }
      } catch { if (!disposed) { setLoaded(false); setError("无法读取自主 Agent 状态。请确认后端已更新，不要重复提交。"); } }
      finally { if (!disposed) timer = setTimeout(() => void refresh(), 1500); }
    };
    void refresh(); return () => { disposed = true; clearTimeout(timer); };
  }, [bridge, project.id]);
  const outstanding = runs.some(run => run.status === "running" || run.pendingEffect || run.jobs.some(job => !["succeeded", "failed", "cancelled"].includes(job.status)));
  async function start() {
    const model = controllers.find(item => `${item.connectionId}/${item.remoteId}` === controller);
    if (historicalOnly || !node || !model || !bridge?.startAutonomousNode || !approved) return;
    setBusy(true); setError("");
    try {
      const snapshot = structuredClone(project); snapshot.graph.nodes.find(item => item.id === nodeId)!.approval = "approved";
      const run = await bridge.startAutonomousNode({ project: snapshot, nodeId, goal, controller: { connectionId: model.connectionId, modelId: model.remoteId },
        modelIds: selected, policy, approved: true, evaluateImages });
      setRuns(current => [...current.filter(item => item.id !== run.id), run]); setApproved(false);
    } catch { setLoaded(false); setError("启动未确认。请先刷新任务记录，不要重复提交；检查模型能力、Key、预算和已有任务。"); }
    finally { setBusy(false); }
  }
  return <div className="studio-dialog-backdrop"><section role="dialog" aria-modal="true" aria-label="节点自主 Agent" className="studio-autonomous-dialog" onKeyDown={event => {
    if (event.key === "Escape") onClose();
    if (event.key === "Tab") {
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}>
    <header><strong>节点自主 Agent · {node?.title}</strong><button autoFocus type="button" aria-label="关闭自主 Agent" onClick={onClose}>关闭</button></header>
    {historicalOnly && <p>旧任务仅供查询与停止。新任务请使用统一节点任务入口。</p>}
    <div hidden={historicalOnly} {...(historicalOnly ? { inert: '' } : {})}>
    <p>独立规划 → 批准的工具 → 结果评估 → 有限返工。默认只评估元数据；视频、音频和远程 URL 结果需人工审阅。</p>
    <label>节点目标<textarea aria-label="自主节点目标" maxLength={2000} value={goal} onChange={event => setGoal(event.target.value)} /></label>
    <label>规划与评估模型<select aria-label="自主控制模型" value={controller} onChange={event => setController(event.target.value)}><option value="">选择已验证的聊天模型</option>{controllers.map(model => <option key={`${model.connectionId}/${model.remoteId}`} value={`${model.connectionId}/${model.remoteId}`}>{model.displayName} · {model.connectionId}</option>)}</select></label>
    <fieldset><legend>批准可选生成工具（限节点当前连接与能力）</legend>{tools.map(model => <label key={model.remoteId}><input type="checkbox" checked={selected.includes(model.remoteId)} onChange={event => setSelected(current => event.target.checked ? [...current, model.remoteId] : current.filter(id => id !== model.remoteId))} />{model.displayName}</label>)}{!tools.length && <p>请先保存节点的模型绑定，并验证对应能力。</p>}</fieldset>
    <div className="studio-autonomous-limits">{([
      ["maxRounds", "最多规划轮次", 4], ["maxToolCalls", "最多生成次数", 4], ["maxTokens", "控制模型 Token 预留上限", 65536],
      ["maxDurationMs", "运行时限（毫秒）", 1800000], ["maxCostMicros", "总金额预留（微单位）", 1000000000],
      ["controllerCallCostMicros", "每次规划／评估预留（微单位）", 1000000000], ["generationCostMicros", "每次生成预留（微单位）", 1000000000]
    ] as const).map(([key, title, max]) => <label key={key}>{title}<input aria-label={title} type="number" min={1} max={max} step={1} value={policy[key]} onChange={event => setPolicy(current => ({ ...current, [key]: Number(event.target.value) }))} /></label>)}</div>
    <p>金额需按供应商报价手动填写，同一币种 1 单位 = 1,000,000 微单位。这是审批预留，不是实际账单或供应商硬限额。每次控制调用预留 8192 Token；用量未知不退回预留。未知任务不自动重做。</p>
    <label><input type="checkbox" checked={evaluateImages} onChange={event => setEvaluateImages(event.target.checked)} />我确认控制模型支持看图，并批准发送本次生成的本地图片进行质量评估与有限返工（最多 2 张，每张 4 MB）。</label>
    <label><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} />我批准以上工具、目标与预算，并允许将目标和输出元数据发送给所选控制模型。</label>
    <button type="button" disabled={!loaded || busy || outstanding || !approved || !controller || !selected.length || !goal.trim() || Object.values(policy).some(value => !Number.isInteger(value) || value <= 0)} onClick={() => void start()}>批准并启动自主 Agent</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <section aria-label="自主运行记录">{runs.slice().reverse().map(run => <article key={run.id}>
      <strong>{run.nodeId} · {labels[run.status]} · {labels[run.phase]}</strong>
      <p>规划 {run.ledger.rounds}/{run.policy.maxRounds} · 生成 {run.ledger.toolCalls}/{run.policy.maxToolCalls} · Token 预留 {run.ledger.reservedTokens}／报告 {run.ledger.reportedTokens} · 金额预留 {run.ledger.reservedCostMicros} 微单位</p>
      {run.message && <p>{run.message}</p>}
      <ol>{run.history.map((item, index) => <li key={index}>{labels[item.phase] ?? item.phase}：{item.summary}</li>)}</ol>
      {run.status === "running" && <button type="button" onClick={() => void bridge?.stopAutonomousNode?.(run.id).catch(() => setError("停止未确认，请继续查询原任务。"))}>停止后续调用</button>}
      {!historicalOnly && run.jobs.filter(job => job.status === "succeeded" && job.outputs.length).map(job => <button key={job.id} type="button" disabled={outstanding || run.revisionId !== project.headRevision || !run.generationInputs.some(item => item.jobId === job.id)} onClick={() => onApply(run, job.id)}>审阅后采用结果 · {job.id}</button>)}
    </article>)}</section>
  </section></div>;
}
