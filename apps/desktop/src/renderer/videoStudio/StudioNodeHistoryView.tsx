import { useEffect, useRef, useState } from "react";
import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import type { NodeHistoryDetail, NodeHistoryPage } from "../../canvas/history/studioNodeHistory";
const labels = { baseline: "已保存基线", created: "新增节点", updated: "修改节点", deleted: "删除节点", execution: "执行状态证据" };
export function StudioNodeHistoryView({ project, projects, bridge }: { project: VideoProject; projects: VideoProject[]; bridge?: VideoStudioBridge }) {
  const [projectId, setProjectId] = useState(project.id), [nodeId, setNodeId] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<NodeHistoryPage>({ entries: [], hasMore: false });
  const [detail, setDetail] = useState<NodeHistoryDetail>();
  const [error, setError] = useState(""), [loading, setLoading] = useState(false), [reload, setReload] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const token = ++generation.current;
    setPage({ entries: [], hasMore: false }); setDetail(undefined); setError("");
    if (!bridge?.loadNodeHistory) return;
    setLoading(true);
    void bridge.loadNodeHistory({ projectId, ...(nodeId ? { nodeId } : {}) }).then(result => { if (generation.current === token) setPage(result); }, () => { if (generation.current === token) setError("节点数据库历史读取失败，原记录未覆盖。"); }).finally(() => { if (generation.current === token) setLoading(false); });
    return () => { ++generation.current; };
  }, [bridge, projectId, nodeId, reload]);
  async function more() {
    if (loading || !page.nextBefore || !bridge?.loadNodeHistory) return;
    const token = generation.current; setLoading(true);
    try {
      const result = await bridge.loadNodeHistory({ projectId, ...(nodeId ? { nodeId } : {}), before: page.nextBefore });
      if (generation.current === token) setPage(previous => ({ ...result, entries: [...previous.entries, ...result.entries.filter(entry => !previous.entries.some(old => old.sequence === entry.sequence))] }));
    } catch { if (generation.current === token) setError("更早节点历史读取失败，请重试。"); }
    finally { if (generation.current === token) setLoading(false); }
  }
  async function view(sequence: number) {
    const token = generation.current;
    try { const result = await bridge?.getNodeHistoryDetail?.({ projectId, sequence }); if (generation.current === token) setDetail(result); }
    catch { if (generation.current === token) setError("节点历史快照读取失败，请重试。"); }
  }
  return <section aria-label="数据库节点历史" className="history-node-view">
    <div className="history-controls"><label>项目 <select aria-label="节点历史项目" value={projectId} onChange={event => { setProjectId(event.target.value); setNodeId(""); setQuery(""); }}>{projects.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
      <form onSubmit={event => { event.preventDefault(); setNodeId(query.trim()); }}><input aria-label="节点历史节点 ID" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="全部节点，或输入节点 ID（含已删除）" /><button type="submit">筛选节点</button></form>
      <button type="button" disabled={loading} onClick={() => setReload(value => value + 1)}>刷新节点历史</button>
    </div>
    <p className="history-hint">SQLite 按项目保存节点变更、连接和执行状态证据；最早可验证的旧版本标为基线。仅查看，不恢复旧节点、授权或重新运行。列表按入库序号排列；既有任务补录不代表完整执行流水。</p>
    {!bridge?.loadNodeHistory && <p role="status">当前环境未接入数据库节点历史。</p>}
    {error && <p role="alert" className="history-error">{error}</p>}{loading && <p role="status">正在读取节点历史…</p>}
    {!loading && bridge?.loadNodeHistory && !page.entries.length && <p className="history-hint">没有匹配的节点历史。新项目的空画布不会继承旧项目记录。</p>}
    {detail && <section aria-label="节点历史快照"><button type="button" onClick={() => setDetail(undefined)}>关闭历史快照</button><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 300, overflow: "auto" }}>{JSON.stringify(detail.snapshot, null, 2).slice(0, 50_000)}</pre><small>最多显示 50,000 字符；快照只供核对，不会应用。</small></section>}
    {page.entries.map(entry => <article key={entry.sequence} className="history-node-entry"><strong>{entry.title} · {labels[entry.kind]}</strong><small>节点 {entry.nodeId} · {new Date(entry.createdAt).toLocaleString()}{entry.projectVersion ? ` · 项目版本 ${entry.projectVersion}` : ""}</small><p>{entry.changedFields.join("、")}{entry.status ? ` · ${entry.status}` : ""}{entry.jobId ? ` · 原任务 ${entry.jobId}` : ""}</p><button type="button" onClick={() => { setQuery(entry.nodeId); setNodeId(entry.nodeId); }}>只看此节点</button>{bridge?.getNodeHistoryDetail && <button type="button" onClick={() => void view(entry.sequence)}>查看历史快照</button>}</article>)}
    {page.hasMore && <button type="button" disabled={loading} onClick={() => void more()}>加载更早节点记录</button>}
  </section>;
}
