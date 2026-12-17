import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { StudioChatMessage, StudioChatPage } from "../../../projectDatabase";

const welcome = (pi: boolean): StudioChatMessage => ({ id: "studio_welcome", role: "assistant", text: pi ? "描述你想做的画面，或输入「查看节点」检查当前画布。修改方案会先交给你审阅。" : "告诉我成片目标、时长、比例和风格，我会先提交一套可审阅的画布方案。" });

/** SQLite append-only UI history. Restores text, never proposals, approvals or execution. */
export function useStudioChatHistory(bridge: VideoStudioBridge | undefined, projectId: string, projectReady: boolean) {
  const enabled = Boolean(bridge?.loadStudioChat && bridge.appendStudioChat);
  const [state, setState] = useState({ projectId, messages: [welcome(Boolean(bridge?.askPiStudioAgent))] as StudioChatMessage[] });
  const [page, setPage] = useState<StudioChatPage>({ messages: [], hasMore: false });
  const [loaded, setLoaded] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const saved = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const current = useRef(projectId); current.current = projectId;
  const generation = useRef(0);
  const [reload, setReload] = useState(0);
  const ready = !enabled || projectReady && loaded === projectId;
  const messages = !enabled || state.projectId === projectId ? state.messages : [welcome(Boolean(bridge?.askPiStudioAgent))];
  const setMessages: Dispatch<SetStateAction<StudioChatMessage[]>> = useCallback(update => {
    if (enabled && current.current !== projectId) return;
    setState(previous => {
      const before = !enabled || previous.projectId === projectId ? previous.messages : [welcome(Boolean(bridge?.askPiStudioAgent))];
      return { projectId, messages: typeof update === "function" ? update(before) : update };
    });
  }, [enabled, projectId, bridge]);

  useEffect(() => {
    if (!enabled || !projectReady) return;
    const token = ++generation.current;
    setLoaded(""); setError(""); setLoadingOlder(false); setSaving(false);
    saved.current = new Set(); pending.current = new Set();
    void bridge!.loadStudioChat!({ projectId }).then(result => {
      if (generation.current !== token || current.current !== projectId) return;
      saved.current = new Set(result.messages.map(message => message.id));
      setState({ projectId, messages: result.messages.length ? result.messages : [welcome(Boolean(bridge?.askPiStudioAgent))] });
      setPage(result); setLoaded(projectId);
    }).catch(() => { if (generation.current === token && current.current === projectId) setError("聊天历史读取失败，原记录未覆盖。请检查数据库后重试。"); });
    return () => { ++generation.current; };
  }, [bridge, enabled, projectId, projectReady, reload]);

  const persist = useCallback(() => {
    if (!enabled || !ready || state.projectId !== projectId) return queue.current;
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
        await bridge!.appendStudioChat!({ projectId, messages: chunk });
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
      if (generation.current === token && current.current === projectId) setError("");
    }, () => {
      if (generation.current === token && current.current === projectId) setError("聊天记录未能保存，消息仍在当前页面。请导出备份后重试，勿刷新或切换项目。");
    }).finally(() => {
      for (const message of batch) pendingSet.delete(message.id);
      if (generation.current === token && current.current === projectId) setSaving(pendingSet.size > 0);
    });
    return operation;
  }, [bridge, enabled, ready, state, projectId]);
  useEffect(() => { void persist().catch(() => undefined); }, [persist]);

  async function loadOlder() {
    if (!ready || !page.hasMore || !page.nextBefore || loadingOlder) return;
    const token = generation.current;
    setLoadingOlder(true);
    try {
      const result = await bridge!.loadStudioChat!({ projectId, before: page.nextBefore });
      if (generation.current !== token || current.current !== projectId) return;
      for (const message of result.messages) saved.current.add(message.id);
      setState(previous => {
        const seen = new Set(previous.messages.map(message => message.id));
        return {projectId, messages: [...result.messages.filter(message => !seen.has(message.id)), ...previous.messages]};
      });
      setPage(result);
    } catch { if (generation.current === token) setError("更早的聊天记录读取失败，请重试。"); }
    finally { if (generation.current === token) setLoadingOlder(false); }
  }
  async function flush() { try { await persist(); return !enabled || ready; } catch { return false; } }
  function downloadBackup() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ projectId, messages }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = "studio-chat-backup.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { messages, setMessages, enabled, ready, error, saving, hasMore: page.hasMore, loadingOlder, loadOlder, flush, downloadBackup,
    retry() { if (ready) void persist().catch(() => undefined); else setReload(value => value + 1); } };
}
