import { useState } from "react";
import { DEFAULT_VISUAL_TRANSFORM, timelineVisualTransformAt, visualMotionSchema, type ProjectOperation, type TimelineClip, type TimelineVisualMotion } from "@jarvis/runtime/videoStudio/browser";

type MotionDraft = { x: string; y: string; scale: string; rotation: string };
const toDraft = (value: Omit<TimelineVisualMotion["end"], "rotationDegrees"> & { rotationDegrees?: number }): MotionDraft => ({
  x: String(value.offsetX * 100), y: String(value.offsetY * 100), scale: String(value.scale * 100), rotation: String(value.rotationDegrees ?? 0)
});
const toValue = (value: MotionDraft): TimelineVisualMotion["end"] => ({ offsetX: Number(value.x) / 100,
  offsetY: Number(value.y) / 100, scale: Number(value.scale) / 100, rotationDegrees: Number(value.rotation) });
const fields = [["x", "水平偏移", "%"], ["y", "垂直偏移", "%"], ["scale", "画面缩放", "%"], ["rotation", "画面旋转", "°"]] as const;

export function StudioMotionEditor({ clip, time, disabled, commit }: {
  clip: TimelineClip; time: number; disabled: boolean; commit(operations: ProjectOperation[]): void;
}): JSX.Element {
  const start = clip.visualTransform ?? DEFAULT_VISUAL_TRANSFORM;
  const end = clip.visualMotion?.end ?? start;
  const duration = clip.sourceOutSeconds - clip.sourceInSeconds;
  const [draft, setDraft] = useState(() => toDraft(end));
  const [frames, setFrames] = useState(() => (clip.visualMotion?.keyframes ?? []).map(frame => ({ seconds: String(frame.at * duration), value: toDraft(frame.value) })));
  const [error, setError] = useState("");
  const addFrame = () => {
    if (disabled) return;
    const seconds = time - clip.startSeconds;
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds >= duration) { setError("请先把播放头移到片段内部，不能与起点或终点重合。"); return; }
    if (frames.length >= 16) { setError("最多支持 16 个中间关键帧。"); return; }
    if (frames.some(frame => Number(frame.seconds) === seconds)) { setError("播放头位置已有关键帧，请编辑已有帧或移动播放头。"); return; }
    const value = timelineVisualTransformAt(clip, time) ?? start;
    setFrames(current => [...current, { seconds: String(seconds), value: toDraft(value) }]);
    setError("");
  };
  const apply = (remove = false) => {
    if (disabled) return;
    try {
      if (remove) commit([{ type: "setClipMotion", clipId: clip.id }]);
      else {
        if (Object.values(draft).some(value => !value.trim()) || frames.some(frame => !frame.seconds.trim() || Object.values(frame.value).some(value => !value.trim()))) throw new Error("请填写全部关键帧时间和画面参数。");
        const keyframes = frames.map(frame => ({ at: Number(frame.seconds) / duration, value: toValue(frame.value) })).sort((a, b) => a.at - b.at);
        const result = visualMotionSchema.safeParse({ end: toValue(draft), ...(keyframes.length ? { keyframes } : {}) });
        if (!result.success) throw new Error(`关键帧参数无效：时间须在 0～${duration} 秒之间且不能重复；偏移 -100～100%，缩放 10～400%，旋转 -180～180°。`);
        commit([{ type: "setClipMotion", clipId: clip.id, motion: result.data }]);
      }
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return <details className="studio-motion-controls">
    <summary>镜头运动 · 关键帧{clip.visualMotion ? " · 已启用" : ""}</summary>
    <small>起点沿用已应用的画面变换：偏移 {Math.round(start.offsetX * 100)}% / {Math.round(start.offsetY * 100)}%，缩放 {Math.round(start.scale * 100)}%，旋转 {start.rotationDegrees ?? 0}°。</small>
    <small>相邻关键帧间线性运动，角度按数值插值；裁剪、声音不变。调整时长会等比例重排关键帧并改变速度。所有关键帧参数相同才会静止。</small>
    {fields.map(([key, label, unit]) =>
      <label key={key}>终点{label}（{unit}）<input aria-label={`终点${label}`} type="text" inputMode="decimal" disabled={disabled}
        value={draft[key]} onChange={event => setDraft(current => ({ ...current, [key]: event.target.value }))} /></label>)}
    <div className="studio-motion-keyframes">
      <small>中间关键帧 {frames.length}/16 · 时间从当前已应用片段起点计算，片长 {duration} 秒。新增帧采样已应用画面；编辑、添加、删除均需点击应用才生效。</small>
      <button type="button" disabled={disabled || frames.length >= 16} onClick={addFrame}>在播放头添加关键帧</button>
      {frames.map((frame, index) => <details className="studio-motion-keyframe" key={index} open>
        <summary>关键帧 {index + 1} · {frame.seconds} 秒</summary>
        <label>片段内时间（秒）<input aria-label={`关键帧 ${index + 1} 时间`} type="text" inputMode="decimal" disabled={disabled} value={frame.seconds}
          onChange={event => setFrames(current => current.map((item, i) => i === index ? { ...item, seconds: event.target.value } : item))} /></label>
        {fields.map(([key, label, unit]) => <label key={key}>{label}（{unit}）<input aria-label={`关键帧 ${index + 1} ${label}`} type="text" inputMode="decimal" disabled={disabled} value={frame.value[key]}
          onChange={event => setFrames(current => current.map((item, i) => i === index ? { ...item, value: { ...item.value, [key]: event.target.value } } : item))} /></label>)}
        <button type="button" disabled={disabled} onClick={() => { setFrames(current => current.filter((_, i) => i !== index)); setError(""); }}>删除关键帧 {index + 1}（待应用）</button>
      </details>)}
    </div>
    <small>以下按钮独立应用，会刷新其他尚未应用的编辑草稿；请先保存其他调整。</small>
    <div className="studio-clip-actions">
      <button type="button" disabled={disabled} onClick={() => apply()}>应用镜头运动</button>
      {clip.visualMotion && <button type="button" disabled={disabled} onClick={() => apply(true)}>移除镜头运动</button>}
    </div>
    {error && <span role="alert">{error}</span>}
  </details>;
}
