import { useEffect, useRef, useState } from "react";
import { shotContinuityForAsset, type ProjectOperation, type TimelineTrackKind, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { appendTimelineAsset, readTimelineMediaDuration } from "./timelineInsert";

export function StudioTimelineInsert({ project, disabled, commit, close, initialAssetId }: {
  project: VideoProject; disabled: boolean; initialAssetId?: string; commit(operations: ProjectOperation[]): void; close(): void;
}): JSX.Element {
  const assets = Object.values(project.assetIndex).filter(asset => ["image", "video", "audio"].includes(asset.kind) && asset.uri);
  const [assetId, setAssetId] = useState(assets.find(asset => asset.id === initialAssetId)?.id ?? assets[0]?.id ?? "");
  const [audioKind, setAudioKind] = useState<"voice" | "music">("voice");
  const [trackId, setTrackId] = useState("");
  const [imageDuration, setImageDuration] = useState("3");
  const [mediaInfo, setMediaInfo] = useState<{ id: string; uri: string; duration: number }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const submitted = useRef(false);
  const asset = project.assetIndex[assetId];
  const shot = asset ? shotContinuityForAsset(project, asset.id) : undefined;
  const mediaDuration = mediaInfo?.id === assetId && mediaInfo?.uri === asset?.uri ? mediaInfo.duration : undefined;
  const kind: TimelineTrackKind = asset?.kind === "audio" ? audioKind : "video";
  const tracks = project.timeline.tracks.filter(track => track.kind === kind && !track.locked);
  useEffect(() => { setTrackId(project.timeline.tracks.find(track => track.kind === kind && !track.locked)?.id ?? ""); }, [kind, project.timeline.tracks]);
  useEffect(() => {
    const controller = new AbortController();
    setMediaInfo(undefined); setError(""); setLoading(false);
    if (!asset || disabled || asset.kind === "image") return () => controller.abort();
    if (asset.kind !== "audio" && asset.kind !== "video") return () => controller.abort();
    if (asset.durationSeconds !== undefined && Number.isFinite(asset.durationSeconds) && asset.durationSeconds > 0) {
      setMediaInfo({ id: asset.id, uri: asset.uri, duration: asset.durationSeconds }); return () => controller.abort();
    }
    setLoading(true);
    void readTimelineMediaDuration(asset.uri, asset.kind, controller.signal).then(duration => {
      if (!controller.signal.aborted) setMediaInfo({ id: asset.id, uri: asset.uri, duration });
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [asset, disabled, attempt]);
  const duration = asset?.kind === "image" ? Number(imageDuration) : mediaDuration;
  const end = project.timeline.clips.filter(clip => clip.trackId === trackId).reduce((value, clip) => Math.max(value, clip.startSeconds + (clip.sourceOutSeconds - clip.sourceInSeconds)), 0);
  return <form role="dialog" aria-label="加入时间线" className="studio-timeline-insert" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }} onSubmit={event => {
    event.preventDefault(); if (disabled || loading || submitted.current) return;
    try {
      if (duration === undefined) throw new Error("读取到有效时长后才能添加。");
      commit(appendTimelineAsset(project, assetId, kind, trackId, duration, `clip_${crypto.randomUUID()}`, `track_${crypto.randomUUID()}`));
      submitted.current = true; close();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }}>
    <header><strong>加入时间线</strong><button autoFocus={!assets.length || disabled} aria-label="关闭素材编排" type="button" onClick={close}>×</button></header>
    {!assets.length ? <p>暂无可编排素材。先在素材库上传图片、视频或音频，或生成素材。</p> : <>
      <fieldset disabled={disabled}>
        <label>项目素材<select autoFocus={!disabled} aria-label="时间线素材" value={assetId} onChange={event => setAssetId(event.target.value)}>
          {assets.map(item => { const itemShot = shotContinuityForAsset(project, item.id); return <option key={item.id} value={item.id}>{itemShot ? `镜头 ${itemShot.sequence} · ` : ""}{item.name} · {item.kind}</option>; })}
        </select></label>
        {shot && <p className="studio-continuity-insert-summary" role="status">镜头 {shot.sequence} · {shot.relation === "continuation" ? "接续上一镜" : shot.relation === "match" ? "匹配剪辑" : "连续性已登记"}{shot.prevShotId ? ` · 上一镜 ${shot.prevShotId}` : ""}{shot.nextShotId ? ` · 下一镜 ${shot.nextShotId}` : ""}</p>}
        {asset?.kind === "audio" && <label>音频用途<select aria-label="音频用途" value={audioKind} onChange={event => setAudioKind(event.target.value as "voice" | "music")}><option value="voice">配音</option><option value="music">背景音乐</option></select></label>}
        <label>目标轨道<select aria-label="目标轨道" value={trackId} onChange={event => setTrackId(event.target.value)}>
          {tracks.map(track => <option key={track.id} value={track.id}>{track.title}</option>)}<option value="">新建{kind === "video" ? "画面" : kind === "voice" ? "配音" : "音乐"}轨道</option>
        </select></label>
        {asset?.kind === "image" ? <label>图片停留时长（秒）<input aria-label="图片停留时长" type="number" min="0.01" step="any" required value={imageDuration} onChange={event => setImageDuration(event.target.value)} /></label>
          : <p role="status">{loading ? "正在读取素材时长…" : mediaDuration ? `素材时长：${mediaDuration.toFixed(2)} 秒` : "尚未读取到有效时长"}</p>}
        <p>追加到所选轨道末尾：{end.toFixed(2)} 秒。不会覆盖或移动已有片段。</p>
        <button type="submit" disabled={loading || !duration || !Number.isFinite(duration) || duration <= 0}>确认加入</button>
      </fieldset>
      {disabled && <p>工作流运行中，暂时锁定编排。</p>}
    </>}
    {error && <div role="alert">{error}{asset?.kind !== "image" && !mediaDuration && <button type="button" disabled={disabled || loading} onClick={() => setAttempt(value => value + 1)}>重新读取</button>}</div>}
    <small>只编排已有素材，不调用生成模型。锁定轨道不可插入；撤销会还原轨道和片段，保留原素材。</small>
  </form>;
}
