import { useEffect, useRef, useState } from "react";
import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { StudioChatPage } from "../../../projectDatabase";
import type { VideoStudioBridge } from "../../../videoStudioBridge";

export function StudioChatHistoryView({ project, projects, bridge }: { project: VideoProject; projects: VideoProject[]; bridge?: VideoStudioBridge }) {
  const [projectId, setProjectId] = useState(project.id);
  const [conversationId, setConversationId] = useState("");
  const [page, setPage] = useState<StudioChatPage>({ messages: [], hasMore: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const token = ++generation.current;
    setPage({ messages: [], hasMore: false }); setError("");
    if (!bridge?.loadStudioChat) return;
    setLoading(true);
    void bridge.loadStudioChat({ projectId, ...(conversationId && {conversationId}) }).then(result => { if (generation.current === token) setPage(result); }, () => { if (generation.current === token) setError("SQLite 聊天历史读取失败，原数据未修改。"); }).finally(() => { if (generation.current === token) setLoading(false); });
    return () => { ++generation.current; };
  }, [bridge, projectId, conversationId, reload]);
  async function older() {
    if (!bridge?.loadStudioChat || loading || !page.nextBefore) return;
    const token = generation.current;
    setLoading(true);
    try {
      const result = await bridge.loadStudioChat({ projectId, ...(conversationId && {conversationId}), before: page.nextBefore });
      if (generation.current === token) setPage(previous => ({ ...result, conversations:previous.conversations, messages: [...result.messages.filter(message => !previous.messages.some(existing => existing.id === message.id)), ...previous.messages] }));
    } catch { if (generation.current === token) setError("更早记录读取失败，请重试。"); }
    finally { if (generation.current === token) setLoading(false); }
  }
  return <section aria-label="数据库对话历史" className="history-chat-view">
    <div className="history-controls"><label>项目 <select aria-label="对话历史项目" value={projectId} onChange={event => {setProjectId(event.target.value);setConversationId("");}}>{projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      {page.conversations?.some(item=>item.id) && <label>对话 <select aria-label="查看项目对话" value={conversationId} disabled={loading} onChange={event=>setConversationId(event.target.value)}>
        <option value="">初始对话</option>
        {page.conversations.filter(item=>item.id).map(item=><option key={item.id} value={item.id}>{item.title || "新对话"}</option>)}
      </select></label>}
      <button type="button" disabled={loading} onClick={() => setReload(value => value + 1)}>刷新对话记录</button></div>
    <p className="history-hint">SQLite 保存的对话文本。恢复或查看记录不会自动执行工具、生成素材或重新应用旧方案。</p>
    {!bridge?.loadStudioChat && <p role="status">当前环境尚未连接数据库聊天历史。</p>}
    {error && <p className="history-error" role="alert">{error}</p>}
    {loading && <p role="status">正在读取聊天记录…</p>}
    {page.hasMore && <button type="button" disabled={loading} onClick={() => void older()}>加载更早的对话</button>}
    {!loading && bridge?.loadStudioChat && !page.messages.length && !error && <p className="history-hint">当前对话暂无记录。发送后自动保存，可在上方切换对话。</p>}
    {page.messages.map(message => <article key={message.id} className={`studio-chat-message ${message.role}`}><span>{message.role === "user" ? "你" : message.role === "assistant" ? "AI" : "系统"}</span><div><small>入库时间 · {new Date(message.createdAt).toLocaleString()}{message.id.startsWith("pi_import_") ? " · 旧 Pi 会话导入" : ""}</small><p>{message.text}</p></div></article>)}
  </section>;
}
