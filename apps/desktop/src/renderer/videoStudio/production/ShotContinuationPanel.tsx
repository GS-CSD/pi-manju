import { useCallback, useEffect, useRef, useState } from "react";
import type { DiscoveredModel, ProjectPatchProposal, StudioNode, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { ShotContinuationContext, ShotContinuationReply } from "../../../shotContinuation";
import { captureEndingFrame, type EndingFrame } from "../captureEndingFrame";
import { previewMediaUri } from "../previewMediaUri";

export function ShotContinuationPanel({ project, node, models, bridge, disabled, onReview }: {
  project: VideoProject; node: StudioNode; models: DiscoveredModel[]; bridge?: VideoStudioBridge; disabled: boolean;
  onReview(proposal: ProjectPatchProposal): void;
}) {
  const [sourceId, setSourceId] = useState(""); const [context, setContext] = useState<ShotContinuationContext>();
  const [snapshotRevision, setSnapshotRevision] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false); const [reply, setReply] = useState<ShotContinuationReply>(); const [frame, setFrame] = useState<EndingFrame>();
  const modelsForVision = models.filter(model => model.capabilities.some(cap => cap.id === "chat.completions" && cap.verified && cap.status !== "rejected"));
  const [modelKey, setModelKey] = useState(""); const [videoId, setVideoId] = useState("");
  const videos = node.outputAssetIds.map(id => project.assetIndex[id]).filter(asset => asset?.kind === "video");
  const video = videos.find(asset => asset.id === videoId) ?? videos[0];
  const model = modelsForVision.find(item => JSON.stringify([item.connectionId, item.remoteId]) === modelKey);
  const abort = useRef<AbortController>(); const busyRef = useRef(false); const alive = useRef(true); const revision = useRef(project.headRevision); revision.current = project.headRevision;
  const contextRun = useRef(0);
  const snapshot = useRef({ project, node, sourceId }); snapshot.current = { project, node, sourceId };
  useEffect(() => { alive.current = true; return () => { alive.current = false; contextRun.current++; abort.current?.abort(); }; }, []);
  const stale = Boolean(snapshotRevision && snapshotRevision !== project.headRevision);
  const ready = ["succeeded", "cached"].includes(node.status) && Boolean(video);
  const loadContext = useCallback(async () => {
    if (!bridge?.getShotContinuationContext || busyRef.current) return;
    const token = ++contextRun.current;
    const { project: currentProject, node: currentNode, sourceId: selectedSource } = snapshot.current;
    setReading(true); setError(""); setContext(undefined); setReply(undefined); setFrame(undefined);
    try {
      const next = await bridge.getShotContinuationContext({ project: currentProject, nodeId: currentNode.id, ...(selectedSource ? { scriptNodeId: selectedSource } : {}) });
      if (!alive.current || token !== contextRun.current || revision.current !== currentProject.headRevision) return;
      setContext(next); setSnapshotRevision(currentProject.headRevision);
    } catch (cause) { if (alive.current && token === contextRun.current) setError(cause instanceof Error ? cause.message : "无法定位原文与现有下一镜。"); }
    finally { if (alive.current && token === contextRun.current) setReading(false); }
  }, [bridge]);
  useEffect(() => {
    if (!ready || disabled || busy) { setReading(false); return; }
    void loadContext();
    return () => { contextRun.current++; };
  }, [project.id, project.headRevision, node.id, node.status, video?.id, sourceId, ready, disabled, loadContext]);
  useEffect(() => {
    if (modelKey) return;
    const preferred = modelsForVision.find(item => /deepseek/i.test(item.remoteId)) ?? modelsForVision[0];
    if (preferred) setModelKey(JSON.stringify([preferred.connectionId, preferred.remoteId]));
  }, [modelKey, models]);
  async function draft() {
    if (!context || !video || !model || reading || stale || disabled || busyRef.current || !bridge?.draftShotContinuation) return;
    busyRef.current = true; setBusy(true); setError(""); setReply(undefined); abort.current = new AbortController(); const at = project.headRevision;
    try {
      const image = await captureEndingFrame(previewMediaUri(video.uri), abort.current.signal);
      if (!alive.current || revision.current !== at) return; setFrame(image);
      const result = await bridge.draftShotContinuation({ project, nodeId: node.id, scriptNodeId: context.scriptNodeId, sourceHash: context.sourceHash,
        sourceAssetId: video.id, lineStart: context.nextLineStart, lineEnd: context.nextLineEnd, connectionId: model.connectionId, modelId: model.remoteId, confirmedImageInput: true, frame: image });
      if (alive.current && revision.current === at) setReply(result);
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "下一镜内容规划失败，未修改框架。"); }
    finally { busyRef.current = false; if (alive.current) { setBusy(false); if (revision.current !== at) void loadContext(); } }
  }
  return <section className="studio-node-execution shot-continuation-panel" aria-label="尾帧衔接下一镜">
    <strong>尾帧衔接下一镜</strong>
      <small>默认用本镜结束画面与原剧本衔接下一镜。保留现有节点与连线，仅更新未执行的下一镜和参考图草稿。</small>
      <label>原剧本<select aria-label="衔接原剧本" value={sourceId} disabled={busy || disabled} onChange={event => { setSourceId(event.target.value); setContext(undefined); setReply(undefined); }}><option value="">根据工作流来源识别</option>{project.graph.nodes.filter(item => ["script.write", "brief.input"].includes(item.capabilityId)).map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
      <button type="button" disabled={!ready || reading || busy || disabled || !bridge?.getShotContinuationContext} onClick={() => void loadContext()}>{reading ? "正在定位原文…" : "刷新原文定位"}</button>
      {!ready && <small>当前镜头生成完成后，会自动定位原文与已有下一镜。</small>}
      {!bridge?.getShotContinuationContext && <small>当前服务尚未提供镜头衔接接口，请更新服务。</small>}
      {context && <>
        <p>当前镜：{context.currentTitle} · 原文 {context.currentEvidence.lineStart}–{context.currentEvidence.lineEnd} 行</p>
        <p>下一镜：{context.nextTitle} · 原文 {context.nextLineStart}–{context.nextLineEnd} 行</p>
        <details><summary>核对原文与内容位置</summary><pre className="shot-continuation-source">{context.lines.map(line => `${line.line}  ${line.text}`).join("\n")}</pre></details>
        <label>分析与编剧模型<select aria-label="衔接分析模型" value={modelKey} disabled={busy || disabled} onChange={event => { setModelKey(event.target.value); setReply(undefined); }}><option value="">选择支持看图的模型</option>{modelsForVision.map(item => <option key={JSON.stringify([item.connectionId, item.remoteId])} value={JSON.stringify([item.connectionId, item.remoteId])}>{item.displayName} · {item.connectionId}</option>)}</select></label>
        {videos.length > 1 && <label>本镜视频<select aria-label="衔接来源视频" value={video?.id ?? ""} disabled={busy} onChange={event => { setVideoId(event.target.value); setReply(undefined); setFrame(undefined); }}>{videos.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>}
        <small>选用支持图片输入的模型。点击生成会发送一张结束采样帧与原文，可能产生模型费用。</small>
        <button type="button" disabled={reading || busy || disabled || stale || !model || !video || !bridge?.draftShotContinuation} onClick={() => void draft()}>{busy ? "正在分析并拟定下一镜…" : "生成下一镜内容草案"}</button>
      </>}
      {stale && <p role="alert">项目内容已变化，请重新定位原文；旧草案不能应用。</p>}
      {frame && <figure className="shot-continuation-frame"><img src={frame.dataUrl} alt="本镜结束处的实际采样画面"/><figcaption>{frame.seconds.toFixed(3)}s / {frame.durationSeconds.toFixed(3)}s · 结束采样帧</figcaption></figure>}
      {reply && <div className="shot-quality-result" aria-live="polite">
        <strong>画面与剧情对照 · {reply.draft.alignment === "consistent" ? "模型认为一致" : "需要人工核对"}</strong><p>{reply.draft.observedFrame}</p>
        <strong>下一镜脚本</strong><p>{reply.draft.script}</p><strong>原文对白</strong><p>{reply.draft.dialogue || "无对白"}</p>
        <details><summary>查看图片、视频提示词与衔接要求</summary><p>图片：{reply.draft.imagePrompt}</p><p>视频：{reply.draft.videoPrompt}</p><p>衔接：{reply.draft.continuityNotes}</p></details>
        {!!reply.draft.questions.length && <ul>{reply.draft.questions.map((question, index) => <li key={index}>{question}</li>)}</ul>}
        <button type="button" disabled={!ready || stale || busy || disabled || reply.proposal.baseRevision !== project.headRevision} onClick={() => onReview(reply.proposal)}>送入现有画布审阅（不生成素材）</button>
        {reply.totalTokens !== undefined && <small>本次模型报告 {reply.totalTokens} tokens</small>}
      </div>}
      {typeof node.params.shotScript === "string" && <details><summary>本镜已保存脚本</summary><p>{node.params.shotScript}</p></details>}
      {error && <p role="alert">{error}</p>}
  </section>;
}
