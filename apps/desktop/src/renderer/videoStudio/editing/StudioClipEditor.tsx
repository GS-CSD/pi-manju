import { useState } from "react";
import { DEFAULT_VISUAL_TRANSFORM, visualTransformSchema } from "@jarvis/runtime/videoStudio/browser";
import type { ProjectOperation, TimelineClip, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { editTimelineClip, splitTimelineClip } from "./timelineEdits";
import { StudioDissolveEditor } from "./StudioDissolveEditor";
import { StudioMotionEditor } from "./StudioMotionEditor";

export function StudioClipEditor({ project, clip, time, disabled, commit }: {
  project: VideoProject; clip: TimelineClip; time: number; disabled: boolean;
  commit(operations: ProjectOperation[]): void;
}): JSX.Element {
  const trackLocked = Boolean(project.timeline.tracks.find(track => track.id === clip.trackId)?.locked);
  disabled = disabled || trackLocked;
  const [start, setStart] = useState(String(clip.startSeconds));
  const [sourceIn, setSourceIn] = useState(String(clip.sourceInSeconds));
  const [sourceOut, setSourceOut] = useState(String(clip.sourceOutSeconds));
  const [volume, setVolume] = useState(String(clip.volume ?? 1));
  const [fadeIn, setFadeIn] = useState(String(clip.fadeInSeconds ?? 0));
  const [fadeOut, setFadeOut] = useState(String(clip.fadeOutSeconds ?? 0));
  const [visualFadeIn, setVisualFadeIn] = useState(String(clip.visualFadeInSeconds ?? 0));
  const [visualFadeOut, setVisualFadeOut] = useState(String(clip.visualFadeOutSeconds ?? 0));
  const [caption, setCaption] = useState(clip.captionText ?? "");
  const transform = clip.visualTransform ?? DEFAULT_VISUAL_TRANSFORM;
  const [visual, setVisual] = useState({ x: String(transform.offsetX * 100), y: String(transform.offsetY * 100),
    scale: String(transform.scale * 100), rotation: String(transform.rotationDegrees ?? 0), left: String(transform.crop.left * 100), top: String(transform.crop.top * 100),
    right: String(transform.crop.right * 100), bottom: String(transform.crop.bottom * 100) });
  const [error, setError] = useState("");
  const run = (action: () => ProjectOperation[]) => {
    if (disabled) return;
    try { commit(action()); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const asset = project.assetIndex[clip.assetId];
  const hasAudio = asset?.kind === "audio" || asset?.kind === "video";
  const hasVisual = asset?.kind === "image" || asset?.kind === "video";
  const connectedDissolve = Boolean(clip.dissolveTo || project.timeline.clips.some(item => item.dissolveTo?.nextClipId === clip.id));
  const isCaption = project.timeline.tracks.some(track => track.id === clip.trackId && track.kind === "caption");
  return <form aria-label="片段编辑" className="studio-clip-editor" onSubmit={event => {
    event.preventDefault();
    run(() => {
      if ([start, sourceIn, sourceOut].some(value => !value.trim())) throw new Error("请填写全部时间字段。");
      if (hasAudio && [volume, fadeIn, fadeOut].some(value => !value.trim())) throw new Error("请填写全部声音参数。");
      if (isCaption && !caption.trim()) throw new Error("字幕文字不能为空。");
      const operations = editTimelineClip(clip, Number(start), Number(sourceIn), Number(sourceOut), hasAudio ? { volume: Number(volume), fadeInSeconds: Number(fadeIn), fadeOutSeconds: Number(fadeOut) } : undefined);
      if (hasVisual) {
        const incoming = Number(visualFadeIn), outgoing = Number(visualFadeOut);
        if (![visualFadeIn, visualFadeOut].every(value => value.trim()) || ![incoming, outgoing].every(Number.isFinite)
          || incoming < 0 || outgoing < 0 || incoming + outgoing > Number(sourceOut) - Number(sourceIn) + 1e-9) {
          throw new Error("画面淡入淡出需为非负秒数，合计不能超过片段时长。");
        }
        operations.push({ type: "setClipVisualFades", clipId: clip.id, fadeInSeconds: incoming, fadeOutSeconds: outgoing });
        if (Object.values(visual).some(value => !value.trim())) throw new Error("请填写全部画面参数。");
        const parsed = visualTransformSchema.safeParse({ offsetX: Number(visual.x) / 100, offsetY: Number(visual.y) / 100,
          ...(Number(visual.rotation) !== 0 ? { rotationDegrees: Number(visual.rotation) } : {}),
          scale: Number(visual.scale) / 100, crop: { left: Number(visual.left) / 100, top: Number(visual.top) / 100,
            right: Number(visual.right) / 100, bottom: Number(visual.bottom) / 100 } });
        if (!parsed.success) throw new Error("画面参数无效：偏移 -100～100%，缩放 10～400%，旋转 -180～180°，相对两边裁剪合计不超过 95%。");
        const next = parsed.data;
        const isDefault = next.offsetX === 0 && next.offsetY === 0 && next.scale === 1 && !next.rotationDegrees && Object.values(next.crop).every(value => value === 0);
        operations.push({ type: "setClipTransform", clipId: clip.id, transform: isDefault ? undefined : next });
      }
      return isCaption ? [...operations, { type: "setCaption" as const, clipId: clip.id, captionText: caption }] : operations;
    });
  }}>
    <strong title={asset?.name ?? clip.id}>编辑：{asset?.name ?? clip.id}</strong>
    <fieldset disabled={disabled}>
      {isCaption && <label className="studio-caption-input">字幕文字<textarea aria-label="字幕文字" required maxLength={10000} rows={3} value={caption} onChange={event => setCaption(event.target.value)} /></label>}
      <label>时间线起点（秒）<input aria-label="片段起点" type="number" min="0" step="any" required value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>素材入点（秒）<input aria-label="素材入点" type="number" min="0" step="any" required value={sourceIn} onChange={event => setSourceIn(event.target.value)} /></label>
      <label>素材出点（秒）<input aria-label="素材出点" type="number" min="0" step="any" required value={sourceOut} onChange={event => setSourceOut(event.target.value)} /></label>
      {hasAudio && <>
        <label>音量（0–1）<input aria-label="片段音量" type="number" min="0" max="1" step="any" required value={volume} onChange={event => setVolume(event.target.value)} /></label>
        <label>淡入（秒）<input aria-label="声音淡入" type="number" min="0" step="any" required value={fadeIn} onChange={event => setFadeIn(event.target.value)} /></label>
        <label>淡出（秒）<input aria-label="声音淡出" type="number" min="0" step="any" required value={fadeOut} onChange={event => setFadeOut(event.target.value)} /></label>
      </>}
      {hasVisual && <details className="studio-visual-controls studio-visual-fades">
        <summary>画面淡入淡出{clip.visualFadeInSeconds || clip.visualFadeOutSeconds ? " · 已调整" : ""}</summary>
        <small>仅改变画面透明度，露出下层画面或黑底；不改变声音。0 秒关闭，点击应用后生效。</small>
        <label>淡入（秒）<input aria-label="画面淡入" type="number" min="0" step="any" required value={visualFadeIn} onChange={event => setVisualFadeIn(event.target.value)} /></label>
        <label>淡出（秒）<input aria-label="画面淡出" type="number" min="0" step="any" required value={visualFadeOut} onChange={event => setVisualFadeOut(event.target.value)} /></label>
      </details>}
      {hasVisual && <details className="studio-visual-controls">
        <summary>画面变换{clip.visualTransform ? " · 已调整" : ""}</summary>
        {clip.visualMotion && <small>镜头运动已启用：这里编辑起点，裁剪全程保持不变；画面手柄暂不可用。</small>}
        <small>先裁剪、适配和缩放，再围绕画面自身中心旋转；正角度顺时针，不自动重新适配，超出成片边界会裁掉。偏移正值向右／下。点击应用后生效。</small>
        <label>旋转（°）<input aria-label="画面旋转" type="number" required min="-180" max="180" step="any" value={visual.rotation}
          onChange={event => setVisual(current => ({ ...current, rotation: event.target.value }))} /></label>
        {([ ["x", "水平偏移", -100, 100], ["y", "垂直偏移", -100, 100], ["scale", "画面缩放", 10, 400],
          ["left", "裁剪左侧", 0, 95], ["right", "裁剪右侧", 0, 95], ["top", "裁剪顶部", 0, 95], ["bottom", "裁剪底部", 0, 95] ] as const).map(([key, label, min, max]) =>
          <label key={key}>{label}（%）<input aria-label={label} type="number" required min={min} max={max} step="any" value={visual[key]}
            onChange={event => setVisual(current => ({ ...current, [key]: event.target.value }))} /></label>)}
        <button type="button" onClick={() => setVisual({ x: "0", y: "0", scale: "100", rotation: "0", left: "0", right: "0", top: "0", bottom: "0" })}>重置画面参数（待应用）</button>
      </details>}
      <div className="studio-clip-actions">
        <button type="submit">应用调整</button>
        <button type="button" disabled={connectedDissolve} onClick={() => run(() => splitTimelineClip(clip, time, project.timeline.fps, `clip_${crypto.randomUUID()}`))}>在播放头分割</button>
        <button type="button" disabled={connectedDissolve} onClick={() => run(() => [{ type: "removeClip", clipId: clip.id }])}>删除片段</button>
      </div>
      {connectedDissolve && <small>请先移除叠化，再分割、删除或单独移动关联片段。</small>}
      {hasVisual && <StudioDissolveEditor project={project} clip={clip} disabled={disabled} commit={commit} />}
      {hasVisual && !clip.captionText && <StudioMotionEditor clip={clip} time={time} disabled={disabled} commit={commit} />}
    </fieldset>
    {disabled && <small>{trackLocked ? "轨道已锁定，请在轨道设置中解锁。" : "工作流运行中，暂时锁定剪辑。"}</small>}
    {(asset?.kind === "video" || asset?.kind === "audio") && asset.durationSeconds === undefined && <small>素材总时长未知，无法校验出点是否越界。</small>}
    <small>删除仅移除时间线片段，原素材保留。调整不会自动挪动其他片段。</small>
    {error && <span role="alert">{error}</span>}
  </form>;
}
