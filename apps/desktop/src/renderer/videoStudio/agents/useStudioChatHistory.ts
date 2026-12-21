import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import { isConversationId } from "../../../studioConversation";
import type { StudioChatMessage, StudioChatPage, StudioConversation } from "../../../projectDatabase";

const welcome = (pi: boolean): StudioChatMessage => ({ id: "studio_welcome", role: "assistant", text: pi ? "描述你想做的画面，或输入「查看节点」检查当前画布。修改方案会先交给你审阅。" : "告诉我成片目标、时长、比例和风格，我会先提交一套可审阅的画布方案。" });

/** SQLite append-only UI history. Restores text, never proposals, approvals or execution. */
export function useStudioChatHistory(bridge: VideoStudioBridge | undefined, projectId: string, projectReady: boolean) {
  const enabled = Boolean(bridge?.loadStudioChat && bridge.appendStudioChat);
  const preference = "jarvis.studio.activeChat." + projectId;
  function restoredId() {
    if (enabled) try {
      const value = localStorage.getItem(preference);
      if (isConversationId(value)) return value;
    } catch { /* Storage can be disabled. */ }
    return "";
  }
  const [active, setActive] = useState(() => ({ projectId, id: restoredId() }));
  const conversationId = active.projectId === projectId ? active.id : restoredId();
  useEffect(() => {
    if (active.projectId !== projectId) setActive({projectId, id: conversationId});
  }, [projectId, active.projectId, conversationId]);
  const scope = JSON.stringify([projectId, conversationId]);
  const memory = useRef(new Map<string, StudioChatMessage[]>());
  const [directory, setDirectory] = useState<{projectId: string; items: StudioConversation[]}>({projectId, items: []});
  const [state, setState] = useState({ scope, messages: [welcome(Boolean(bridge?.askPiStudioAgent))] as StudioChatMessage[] });
  const [page, setPage] = useState<StudioChatPage>({ messages: [], hasMore: false });
  const [loaded, setLoaded] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const saved = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const current = useRef(scope); current.current = scope;
  const generation = useRef(0);
  const [reload, setReload] = useState(0);
  const ready = !enabled || projectReady && loaded === scope;
  const messages = state.scope === scope ? state.messages : [welcome(Boolean(bridge?.askPiStudioAgent))];
  const setMessages: Dispatch<SetStateAction<StudioChatMessage[]>> = useCallback(update => {
    if (current.current !== scope) return;
    setState(previous => {
      const before = previous.scope === scope ? previous.messages : [welcome(Boolean(bridge?.askPiStudioAgent))];
      return { scope, messages: typeof update === "function" ? update(before) : update };
    });
  }, [scope, bridge]);

  useEffect(() => {
    if (!enabled || !projectReady) return;
    const token = ++generation.current;
    setLoaded(""); setError(""); setLoadingOlder(false); setSaving(false);
    saved.current = new Set(); pending.current = new Set();
    void bridge!.loadStudioChat!({ projectId, ...(conversationId && {conversationId}) }).then(result => {
      if (generation.current !== token || current.current !== scope) return;
      saved.current = new Set(result.messages.map(message => message.id));
      setDirectory({projectId, items: result.conversations ?? []});
      setState({ scope, messages: result.messages.length ? result.messages : [welcome(Boolean(bridge?.askPiStudioAgent))] });
      setPage(result); setLoaded(scope);
    }).catch(() => { if (generation.current === token && current.current === scope) setError("聊天历史读取失败，原记录未覆盖。请检查数据库后重试。"); });
    return () => { ++generation.current; };
  }, [bridge, enabled, projectId, projectReady, reload, scope, conversationId]);

  const persist = useCallback(() => {
    if (!enabled || !ready || state.scope !== scope) return queue.current;
    const batch = state.messages.filter(message => message.id !== "studio_welcome" && !saved.current.has(message.id) && !pending.current.has(message.id));
    if (!batch.length) return queue.current;
    const savedSet = saved.current, pendingSet = pending.current, token = generation.current;
    for (const message of batch) pendingSet.add(message.id);
    setSaving(true);
    const operation = queue.current.catch(() => undefined).then(async () => {
      const encoder = new TextEncoder();
      let chunk: StudioChatMessage[] = [];
      let bytes = 2; // JSON array brackets
      const commit = async () => {
        if (!chunk.length) return;
        await bridge!.appendStudioChat!({ projectId, ...(conversationId && {conversationId}), messages: chunk });
        for (const message of chunk) savedSet.add(message.id);
        chunk = []; bytes = 2;
      };
      for (const { id, role, text, localCommand } of batch) {
        // Persist only UI fields; loaded pagination metadata is not accepted by the backend.
        const message = { id, role, text, ...(localCommand ? { localCommand } : {}) };
        const size = encoder.encode(JSON.stringify(message)).length;
        if (chunk.length >= 100 || bytes + size + Number(chunk.length > 0) > 240 * 1024) await commit();
        bytes += size + Number(chunk.length > 0);
        chunk.push(message);
      }
      await commit();
    });
    queue.current = operation;
    void operation.then(() => {
      if (generation.current === token && current.current === scope) setError("");
    }, () => {
      if (generation.current === token && current.current === scope) setError("聊天记录未能保存，消息仍在当前页面。请导出备份后重试，勿刷新或切换项目。");
    }).finally(() => {
      for (const message of batch) pendingSet.delete(message.id);
      if (generation.current === token && current.current === scope) setSaving(pendingSet.size > 0);
    });
    return operation;
  }, [bridge, enabled, ready, state, projectId, scope, conversationId]);
  useEffect(() => { void persist().catch(() => undefined); }, [persist]);

  async function loadOlder() {
    if (!ready || !page.hasMore || !page.nextBefore || loadingOlder) return;
    const token = generation.current;
    setLoadingOlder(true);
    try {
      const result = await bridge!.loadStudioChat!({ projectId, ...(conversationId && {conversationId}), before: page.nextBefore });
      if (generation.current !== token || current.current !== scope) return;
      for (const message of result.messages) saved.current.add(message.id);
      setState(previous => {
        const seen = new Set(previous.messages.map(message => message.id));
        return {scope, messages: [...result.messages.filter(message => !seen.has(message.id)), ...previous.messages]};
      });
      setPage(result);
    } catch { if (generation.current === token) setError("更早的聊天记录读取失败，请重试。"); }
    finally { if (generation.current === token) setLoadingOlder(false); }
  }
  async function flush() { try { await persist(); return !enabled || ready; } catch { return false; } }
  function downloadBackup() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ projectId, conversationId, messages }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "studio-chat-backup.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const items = directory.projectId === projectId ? directory.items : [];
  const conversations = [...items];
  if (!items.some(item => !item.id)) conversations.push({id: "", title: "初始对话"});
  if (conversationId && !items.some(item => item.id === conversationId)) {
    const first = messages.find(m => m.role === "user");
    conversations.unshift({id: conversationId, title: first?.text.slice(0, 42) ?? "新对话"});
  }
  if (!enabled) {
    const first = messages.find(m => m.role === "user");
    const index = conversations.findIndex(item => item.id === conversationId);
    if (first && index >= 0) conversations[index] = {id:conversationId, title:first.text.slice(0,42)};
  }
  const canSwitch = ready && !error && !saving && !loadingOlder &&
    (!enabled || messages.every(m => m.id === "studio_welcome" || saved.current.has(m.id)));
  function switchConversation(id: string) {
    if (!canSwitch || id === conversationId || (id && !isConversationId(id))) return false;
    const next = JSON.stringify([projectId, id]);
    if (!enabled) {
      memory.current.set(scope, messages);
      setDirectory({projectId, items: conversations});
      setState({scope: next, messages: memory.current.get(next) ?? [welcome(Boolean(bridge?.askPiStudioAgent))]});
    } else {
      try { localStorage.setItem(preference, id); } catch { /* Database records are still accessible. */ }
      setPage({messages: [], hasMore: false});
    }
    ++generation.current;
    current.current = next;
    setActive({projectId, id});
    return true;
  }
  return { conversationId, conversations, canSwitch, switchConversation, messages, setMessages, enabled, ready, error, saving, hasMore: page.hasMore, loadingOlder, loadOlder, flush, downloadBackup,
    retry() { if (ready) void persist().catch(() => undefined); else setReload(value => value + 1); } };
}
