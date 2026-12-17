import { validateStudioTimeline, type ProjectOperation, type TimelineClip, type VideoProject } from "@jarvis/runtime/videoStudio/browser";

export type TimelineGesture = "move" | "left" | "right";
export type TimelinePointerDraft = { clip: TimelineClip; operations: ProjectOperation[]; snapped?: number };

export function draftTimelinePointerEdit(project: VideoProject, clip: TimelineClip, mode: TimelineGesture,
  delta: number, trackId: string, playhead: number, snapSeconds: number): TimelinePointerDraft {
  if (![delta, playhead, snapSeconds].every(Number.isFinite)) throw new Error("无效的拖拽位置。");
  const origin = project.timeline.tracks.find(track => track.id === clip.trackId);
  const target = project.timeline.tracks.find(track => track.id === (mode === "move" ? trackId : clip.trackId));
  if (!origin || !target) throw new Error("请放到时间线轨道内。");
  if (origin.locked || target.locked) throw new Error("轨道已锁定，请先解锁。");
  const fps = project.timeline.fps;
  const length = clip.sourceOutSeconds - clip.sourceInSeconds;
  const edge = mode === "right" ? clip.startSeconds + length : clip.startSeconds;
  let position = Math.round((edge + delta) * fps) / fps;
  if (mode === "move") position = Math.max(0, position);
  let snapped: number | undefined;
  if (snapSeconds > 0) {
    const points = [0, playhead, ...project.timeline.clips.filter(item => item.id !== clip.id && item.trackId === target.id)
      .flatMap(item => [item.startSeconds, item.startSeconds + item.sourceOutSeconds - item.sourceInSeconds])];
    let closest = snapSeconds;
    for (const point of points) for (const offset of mode === "move" ? [0, length] : [0]) {
      const distance = Math.abs(point - (position + offset));
      if (distance < closest && point - offset >= 0) { closest = distance; snapped = point; delta = point - offset - edge; }
    }
    if (snapped !== undefined) position = edge + delta;
  }
  delta = position - edge;
  const next = { ...clip, trackId: target.id };
  const asset = project.assetIndex[clip.assetId];
  if (!asset) throw new Error("片段素材缺失。");
  const timed = asset.kind === "audio" || asset.kind === "video";
  if (mode === "move") next.startSeconds = position;
  else if (mode === "left") {
    next.startSeconds = position;
    if (timed) next.sourceInSeconds += delta;
    else next.sourceOutSeconds -= delta;
  } else next.sourceOutSeconds += delta;
  if (timed && asset.durationSeconds === undefined && next.sourceOutSeconds > clip.sourceOutSeconds) throw new Error("素材总时长未知，不能向右扩展；请先读取真实时长。");
  if (next.sourceOutSeconds - next.sourceInSeconds < 1 / fps - 1e-8) throw new Error("裁剪后至少保留一帧。");
  const result = validateStudioTimeline({ ...project, timeline: { ...project.timeline, clips: project.timeline.clips.map(item => item.id === clip.id ? next : item) } });
  if (!result.ok) throw new Error(`不能放置：轨道类型、重叠、素材范围或效果时长不符合要求。${result.errors.join(" ")}`);
  const operations: ProjectOperation[] = [];
  if (next.startSeconds !== clip.startSeconds || next.trackId !== clip.trackId) operations.push({ type: "moveClip", clipId: clip.id, trackId: next.trackId, startSeconds: next.startSeconds });
  if (next.sourceInSeconds !== clip.sourceInSeconds || next.sourceOutSeconds !== clip.sourceOutSeconds) operations.push({ type: "trimClip", clipId: clip.id, sourceInSeconds: next.sourceInSeconds, sourceOutSeconds: next.sourceOutSeconds });
  return { clip: next, operations, snapped };
}
