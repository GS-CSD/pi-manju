import { useEffect, useMemo, useRef, useState } from "react";
import type { DiscoveredModel, StudioAsset, StudioNode } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import { previewMediaUri } from "../previewMediaUri";
import { sampleVideoFrames } from "../sampleVideoFrames";
import { loadShotQualityPreference, saveShotQualityPreference, type ShotQualityPreference } from "../shotQualityPreferences";
import { browserProjectStorage } from "../projects/projectHistory";

export function ShotQualityAnalysisPanel({ projectId, node, videos, models, bridge, disabled }: {
  projectId: string;
  node: StudioNode; videos: StudioAsset[]; models: DiscoveredModel[]; bridge?: VideoStudioBridge; disabled: boolean;
}): JSX.Element {
  const [preference, setPreference] = useState<ShotQualityPreference>(() => loadShotQualityPreference(browserProjectStorage, projectId, node.id));
  const options = useMemo(() => models.filter(model => model.capabilities.some(cap => cap.id === "chat.completions" && cap.verified && cap.status !== "rejected")), [models]);
  const [modelKey, setModelKey] = useState(() => preference.connectionId && preference.modelId ? `${preference.connectionId}/${preference.modelId}` : "");
  const [confirmed, setConfirmed] = useState(false); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [assetId, setAssetId] = useState(preference.resultAssetId ?? videos[0]?.id ?? "");
  const videoRef = useRef<HTMLVideoElement>(null);
  const enabled = preference.enabled;
  const selected = options.find(model => `${model.connectionId}/${model.remoteId}` === modelKey);
  const asset = videos.find(item => item.id === assetId) ?? videos[0];
  const result = preference.result && preference.resultAssetId === asset?.id ? preference.result : undefined;
  const persist = (next: ShotQualityPreference) => { setPreference(next); saveShotQualityPreference(browserProjectStorage, projectId, node.id, next); };
  useEffect(() => {
    if (modelKey || preference.modelId) return;
    const preferred = options.find(model => /deepseek/i.test(`${model.remoteId} ${model.displayName}`) && /v4[._ -]?1|flash/i.test(`${model.remoteId} ${model.displayName}`));
    if (preferred) { const key = `${preferred.connectionId}/${preferred.remoteId}`; setModelKey(key); persist({ ...preference, connectionId: preferred.connectionId, modelId: preferred.remoteId }); }
  }, [modelKey, preference, options]);
  const toggle = (value: boolean) => {
    setError(""); setConfirmed(false); persist({ ...preference, enabled: value });
  };
  const seekTo = (seconds: number) => {
    const video = videoRef.current; if (!video) return;
    video.pause();
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) video.currentTime = seconds;
    else video.addEventListener("loadedmetadata", () => { video.currentTime = seconds; }, { once: true });
  };
  async function analyze() {
    if (!enabled || !selected || !asset || !bridge?.analyzeShot || !confirmed) return;
    setBusy(true); setError("");
    const controller = new AbortController();
    try {
      const frames = await sampleVideoFrames(previewMediaUri(asset.uri), asset.durationSeconds ?? Number(node.params.duration ?? 5), controller.signal);
      const response = await bridge.analyzeShot({ connectionId: selected.connectionId, modelId: selected.remoteId,
        shotPrompt: String(node.params.prompt ?? ""), continuity: JSON.stringify(node.params.continuity ?? {}),
        durationSeconds: asset.durationSeconds ?? Number(node.params.duration ?? 5), frames, confirmedImageInput: true });
      persist({ ...preference, enabled: true, connectionId: selected.connectionId, modelId: selected.remoteId,
        result: response, resultAssetId: asset.id, analyzedAt: new Date().toISOString() });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "镜头分析失败；视频素材未更改。"); }
    finally { setBusy(false); }
  }
  return <section className="studio-node-execution shot-quality-panel" aria-label="镜头画面分析">
    <strong>镜头画面分析</strong>
    <label className="shot-quality-toggle"><input type="checkbox" disabled={disabled || busy} checked={enabled} onChange={event => toggle(event.target.checked)} />启用按需分析</label>
    <small>关闭时不调用模型。开启后，仅在点击分析时从本地视频抽取 3 帧；不会自动重做或上传整段视频。</small>
    {enabled && <>
      <label>视觉分析模型<select aria-label="镜头分析模型" disabled={disabled || busy} value={modelKey} onChange={event => {
        setModelKey(event.target.value); setConfirmed(false); setError("");
        const model = options.find(item => `${item.connectionId}/${item.remoteId}` === event.target.value);
        if (model) persist({ ...preference, enabled: true, connectionId: model.connectionId, modelId: model.remoteId });
      }}><option value="">选择已验证聊天模型</option>{options.map(model => <option key={`${model.connectionId}/${model.remoteId}`} value={`${model.connectionId}/${model.remoteId}`}>{model.displayName} · {model.connectionId}</option>)}</select></label>
      {videos.length > 1 && <label>待检查视频<select aria-label="待检查视频" disabled={busy} value={asset?.id ?? ""} onChange={event => setAssetId(event.target.value)}>{videos.map(video => <option key={video.id} value={video.id}>{video.name}</option>)}</select></label>}
      <label className="shot-quality-toggle"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={disabled || busy} />我确认所选模型支持图片输入，并同意发送 3 张关键帧</label>
      <button type="button" disabled={disabled || busy || !selected || !asset || !confirmed || !bridge?.analyzeShot} onClick={() => void analyze()}>{busy ? "正在分析关键帧…" : "分析关键帧"}</button>
      {!videos.length && <small>该镜头还没有本地生成视频。</small>}
      {!!options.length && !bridge?.analyzeShot && <small>当前服务尚未提供镜头分析接口，请更新并重启本地服务。</small>}
    </>}
    {asset && (enabled || result) && <video ref={videoRef} key={asset.id} className="shot-quality-video" controls preload="metadata" playsInline src={previewMediaUri(asset.uri)} aria-label={`镜头分析预览：${asset.name}`} />}
    {result && <div className="shot-quality-result" aria-live="polite"><strong>分析结果</strong><p>{result.summary}</p>{preference.analyzedAt && <small>分析时间：{new Date(preference.analyzedAt).toLocaleString()}</small>}{result.issues.length ? <ol>{result.issues.map((issue, index) => <li key={`${issue.seconds}:${index}`}><button type="button" className="shot-quality-seek" disabled={!asset} onClick={() => seekTo(issue.seconds)}>定位 {issue.seconds.toFixed(1)}s · {issue.category} · {issue.severity === "high" ? "高" : issue.severity === "medium" ? "中" : "低"}</button><span>{issue.detail}</span><small>建议：{issue.suggestion}</small></li>)}</ol> : <p>抽样画面中未发现明确问题；这不代表整段视频已验收。</p>}{result.totalTokens !== undefined && <small>本次模型报告用量：{result.totalTokens} tokens；实际费用按服务商账单为准。</small>}</div>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
