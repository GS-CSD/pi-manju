import type { ProjectOperation, TimelineClip } from "@jarvis/runtime/videoStudio/browser";
import { timelineVisualTransformAt } from "@jarvis/runtime/videoStudio/browser";

export function editTimelineClip(clip: TimelineClip, start: number, sourceIn: number, sourceOut: number,
  audio?: { volume: number; fadeInSeconds: number; fadeOutSeconds: number }): ProjectOperation[] {
  if (![start, sourceIn, sourceOut].every(Number.isFinite) || start < 0 || sourceIn < 0 || sourceOut <= sourceIn) {
    throw new Error("请输入有效秒数：起点和入点不能为负数，出点必须大于入点。");
  }
  if (audio) {
    if (![audio.volume, audio.fadeInSeconds, audio.fadeOutSeconds].every(Number.isFinite) || audio.volume < 0 || audio.volume > 1
      || audio.fadeInSeconds < 0 || audio.fadeOutSeconds < 0 || audio.fadeInSeconds + audio.fadeOutSeconds > sourceOut - sourceIn) throw new Error("音量需为 0–1，淡入淡出不能为负数或超过片段时长。");
    return [{ type: "removeClip", clipId: clip.id }, { type: "addClip", clip: { ...clip, startSeconds: start, sourceInSeconds: sourceIn, sourceOutSeconds: sourceOut, ...audio } }];
  }
  return [
    { type: "moveClip", clipId: clip.id, trackId: clip.trackId, startSeconds: start },
    { type: "trimClip", clipId: clip.id, sourceInSeconds: sourceIn, sourceOutSeconds: sourceOut }
  ];
}

export function splitTimelineClip(clip: TimelineClip, time: number, fps: number, nextId: string): ProjectOperation[] {
  if (clip.dissolveTo) throw new Error("请先移除叠化，再分割片段。");
  const offset = Math.round((time - clip.startSeconds) * fps) / fps;
  const duration = clip.sourceOutSeconds - clip.sourceInSeconds;
  if (!Number.isFinite(offset) || offset < 1 / fps - 1e-8 || duration - offset < 1 / fps - 1e-8) {
    throw new Error("请把播放头移到片段内部，分割后两段都需要至少一帧。");
  }
  if ((clip.fadeInSeconds ?? 0) > offset || (clip.fadeOutSeconds ?? 0) > duration - offset
    || (clip.visualFadeInSeconds ?? 0) > offset || (clip.visualFadeOutSeconds ?? 0) > duration - offset
    || (clip.transition?.durationSeconds ?? 0) > duration - offset) {
    throw new Error("分割位置穿过淡入淡出或转场，请换一个位置，避免改变效果。");
  }
  const left = { ...clip, sourceOutSeconds: clip.sourceInSeconds + offset };
  const right = { ...clip, id: nextId, startSeconds: clip.startSeconds + (left.sourceOutSeconds - clip.sourceInSeconds), sourceInSeconds: left.sourceOutSeconds };
  if (clip.visualMotion) {
    const middle = timelineVisualTransformAt(clip, right.startSeconds)!;
    const progress = (right.startSeconds - clip.startSeconds) / duration;
    const frames = clip.visualMotion.keyframes ?? [];
    const leftFrames = frames.filter(frame => frame.at < progress).map(frame => ({ at: frame.at / progress, value: structuredClone(frame.value) }));
    const rightFrames = frames.filter(frame => frame.at > progress).map(frame => ({ at: (frame.at - progress) / (1 - progress), value: structuredClone(frame.value) }));
    left.visualMotion = { end: { offsetX: middle.offsetX, offsetY: middle.offsetY, scale: middle.scale, rotationDegrees: middle.rotationDegrees ?? 0 },
      ...(leftFrames.length ? { keyframes: leftFrames } : {}) };
    right.visualTransform = structuredClone(middle);
    right.visualMotion = { end: structuredClone(clip.visualMotion.end), ...(rightFrames.length ? { keyframes: rightFrames } : {}) };
  }
  delete left.fadeOutSeconds;
  delete left.visualFadeOutSeconds;
  delete left.transition;
  delete right.fadeInSeconds;
  delete right.visualFadeInSeconds;
  return [{ type: "removeClip", clipId: clip.id }, { type: "addClip", clip: left }, { type: "addClip", clip: right }];
}

export function restoreTimelineClips(current: TimelineClip[], previous: TimelineClip[]): ProjectOperation[] {
  return [...current.map(clip => ({ type: "removeClip" as const, clipId: clip.id })),
    ...previous.map(clip => ({ type: "addClip" as const, clip: structuredClone(clip) }))];
}
