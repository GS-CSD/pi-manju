import {isUnsettledJob,needsRemoteCheck} from '@jarvis/runtime/videoStudio/browser';
import {OriginalVideoButton} from './agents/OriginalVideoButton';
import {videoTask,VideoProgressBar} from './canvas/VideoGenerationProgress';
import { useEffect, useMemo, useState } from "react";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import type { CanvasWorkflowRun, VideoProject } from "@jarvis/runtime/videoStudio/browser";

export function safeLogText(value: string): string {
  return value.replace(/<[^>]*>/g, " ").replace(/\bsk-[A-Za-z0-9_-]+/gi, "[密钥已隐藏]").replace(/Bearer\s+\S+/gi, "Bearer [已隐藏]").replace(/((?:api[_-]?key|token|secret|authorization)\s*[=:]\s*)[^\s&,;]+/gi, "$1[已隐藏]").slice(0, 2000);
}
const status: Record<string, string> = { submitting: "提交中", queued: "排队", running: "执行中", retrying: "重试中", paused: "待核对", succeeded: "成功", failed: "失败", cancelled: "已取消" };
const PAGE_SIZE = 20;
export function StudioExecutionLogs({ project, bridge, run, localError, onClose, embedded = false, scoped=false }: {
  project: VideoProject; bridge?: VideoStudioBridge; run?: CanvasWorkflowRun; localError: string; onClose(): void; embedded?: boolean; scoped?:boolean;
}) {
  const [all, setAll] = useState(false), [jobs, setJobs] = useState<VideoStudioJob[]>([]), [error, setError] = useState("");
  const [loadedScope, setLoadedScope] = useState(""), [refresh, setRefresh] = useState(0), [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("all"), [query, setQuery] = useState(""), [page, setPage] = useState(0);
  const scope = all ? "all-projects" : `project:${project.id}`;
  useEffect(() => {
    let disposed = false, busy = false;
    const load = async () => {
      if (busy || disposed) return;
      busy = true; setLoading(true);
      try {
        if (!bridge?.listJobs) throw Error("当前服务未提供日志接口，请更新并重启后端。");
        const result = await bridge.listJobs(all ? undefined : project.id);
        if (!disposed) {
          setJobs(result.filter(job => all || job.projectId === project.id).slice().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 100));
          setLoadedScope(scope); setError("");
        }
      } catch (cause) { if (!disposed) setError(scoped?'无法读取本项目日志。':safeLogText(cause instanceof Error ? cause.message : String(cause))); }
      finally { busy = false; if (!disposed) setLoading(false); }
    };
    setError(""); void load();
    const timer = scoped?undefined:setInterval(() => { if (!document.hidden) void load(); }, 3000);
    const unsubscribe = run && bridge?.onWorkflowChanged?.(run.id, () => void load());
    return () => { disposed = true; clearInterval(timer); unsubscribe?.(); };
  }, [project.id, bridge, all, refresh, run?.id, scope, scoped]);
  useEffect(() => { setPage(0); }, [scope, filter, query]);
  const filtered = useMemo(() => (loadedScope === scope ? jobs : []).filter(job => {
    const title = job.projectId === project.id ? project.graph.nodes.find(node => node.id === job.nodeId)?.title ?? job.nodeId : job.nodeId;
    return (filter === "all" || (filter === "pending" ? isUnsettledJob(job) : job.status === filter && !needsRemoteCheck(job)))
      && (!query.trim() || `${safeLogText(title)} ${safeLogText(job.id)} ${safeLogText(job.modelId ?? "")} ${scoped?'':safeLogText(job.error?.message ?? "")}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  }), [jobs, loadedScope, scope, filter, query, project.graph.nodes, scoped]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const content = <section className="studio-execution-content" aria-label="执行日志内容">
    <header><strong>执行日志</strong>{!embedded && <button autoFocus aria-label="关闭执行日志" type="button" onClick={onClose}>关闭</button>}</header>
    {scoped?<p>本项目最近 100 条记录 · 按需刷新。核对只查询原视频，不重新提交。</p>:<p>后端任务最新快照 · 最近100项 · 当前页20项 · 每3秒刷新（页面隐藏时暂停）。只读查询，不会重新提交模型。</p>}
    <div className="history-controls">{!scoped&&<label><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} />查看全部项目</label>}
      <input aria-label="搜索执行记录" placeholder={scoped?'节点、模型或任务 ID':'节点、模型、任务 ID 或错误'} value={query} onChange={event => setQuery(event.target.value)} />
      <select aria-label="筛选执行记录" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">全部状态</option><option value="pending">运行 / 待核对</option><option value="failed">失败</option><option value="succeeded">成功</option><option value="cancelled">已取消</option></select>
      <button type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>刷新日志</button>
    </div>
    {error && <p role="alert">{error}{loadedScope === scope ? " 已保留上次读取结果。" : ""}</p>}
    {localError && <article className="studio-history-entry"><strong>当前页面错误（未必已创建后端任务）</strong><p>{safeLogText(localError)}</p></article>}
    {run?.error && <p role="alert">流程错误：{safeLogText(run.error)}</p>}
    {loading && <p role="status">{loadedScope === scope ? "正在更新任务记录…" : "正在读取后端日志…"}</p>}
    {loadedScope === scope && !filtered.length && <p>{jobs.length ? "没有匹配的执行记录，请调整搜索或状态筛选。" : scoped?'本项目暂无任务记录。':"暂无任务记录。导入画布不会执行模型；若任务尚未提交，后端没有生成日志。也可切换“全部项目”查看其他项目。"}</p>}
    {visible.map(job => {
      const title=project.id === job.projectId ? project.graph.nodes.find(node => node.id === job.nodeId)?.title ?? job.nodeId : job.nodeId;
      const video=videoTask(job);
      return <article key={job.id} className="studio-history-entry">
      <strong>{title}{!video && ' · '+(needsRemoteCheck(job)?'查询中断，待核对':status[job.status] ?? job.status)}</strong>
      {video && <VideoProgressBar title={title} task={video}/>}
      <small>{safeLogText(job.connectionId)} / {safeLogText(job.modelId ?? "未记录模型")} · {job.capabilityId}{all ? ` · 项目 ${job.projectId}` : ""}</small>
      <small>开始 {new Date(job.createdAt).toLocaleString()} · 更新 {new Date(job.updatedAt).toLocaleString()}</small>
      <small>请求尝试（含查询） {job.attempts} · 重试 {job.retryCount} · 输出 {job.outputs.length} 项{!video && typeof job.progress === "number" ? ` · 进度 ${Math.round(job.progress * 100)}%` : ""}</small>
      {!all&&project.id===job.projectId&&job.capabilityId==='video.generate'&&isUnsettledJob(job)&&
        (job.remoteTaskId?<OriginalVideoButton bridge={bridge} query={{projectId:project.id,nodeId:job.nodeId,jobId:job.id}}/>:
          <small>无远端回执，请勿重复提交。</small>)}
      {scoped?<small>本地任务 {safeLogText(job.id)}</small>:<>
      {job.diagnostics && <small>响应诊断：HTTP {job.diagnostics.httpStatus ?? "未知"} · {job.diagnostics.elapsedMs ?? 0} ms · 结束原因 {safeLogText(job.diagnostics.finishReason ?? "未返回")} · Tokens {job.diagnostics.totalTokens ?? "未知"}{job.diagnostics.failureKind ? ` · ${safeLogText(job.diagnostics.failureKind)}` : ""}</small>}
      {job.textCheckpoint && <details><summary>文本生成 · {job.textCheckpoint.rounds}/4 轮 · {job.textCheckpoint.complete ? "已完成" : "未完成片段（不传给下游）"}</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{safeLogText(job.textCheckpoint.text)}</pre></details>}
      {job.error && <p role="alert">{safeLogText(job.error.code)}：{safeLogText(job.error.message)}</p>}
      <details><summary>请求与 Agent 交互</summary><p>任务 {job.id}<br />项目 {job.projectId}<br />操作 {safeLogText(job.operationId)}<br />输入字段：{job.requestSummary.bodyFields.map(safeLogText).join("、") || "无"}</p>
        <p>不展示请求密钥、原始请求正文或带签名的素材链接。</p><ol>{job.agentRun?.events.map((event, index) => <li key={index}>{safeLogText(event.agentId)} · {safeLogText(event.phase)}{event.fromAgentId ? ` ← ${safeLogText(event.fromAgentId)}` : ""}{event.portId ? ` · 端口 ${safeLogText(event.portId)}` : ""}</li>)}</ol>
        {!job.agentRun?.events.length && <p>此任务没有保存 Agent 交互事件。</p>}
      </details></>}
    </article>;})}
    {filtered.length > 0 && <nav aria-label="执行记录分页"><button type="button" disabled={!safePage} onClick={() => setPage(safePage - 1)}>上一页</button><span> 第 {safePage + 1} / {pages} 页 · {filtered.length} 条 </span><button type="button" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}>下一页</button></nav>}
    <p>展示任务最新快照与已保存的 Agent 事件，不是完整逐次请求流水；记录保存在本机，不是云日志。</p>
  </section>;
  return embedded ? content : <div className="studio-add-backdrop" onClick={onClose}><section className="studio-asset-picker" role="dialog" aria-modal="true" aria-label="执行日志" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") onClose(); }}>{content}</section></div>;
}
