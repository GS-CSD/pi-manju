import type { AssetKind, TimelineClip, TimelineTrack } from "./model";

type ClipTiming = Pick<TimelineClip, "startSeconds" | "sourceInSeconds" | "sourceOutSeconds">;
export const timelineClipEnd = (clip: ClipTiming): number => clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds;

export function isDissolveOverlap(left: ClipTiming & Pick<TimelineClip, "dissolveTo">, right: ClipTiming & Pick<TimelineClip, "id">): boolean {
  return left.dissolveTo?.nextClipId === right.id
    && Math.abs(timelineClipEnd(left) - right.startSeconds - left.dissolveTo.durationSeconds) < 1e-7;
}

export function linkedDissolveTail(clips: TimelineClip[], firstId: string): TimelineClip[] {
  const result: TimelineClip[] = [], visited = new Set<string>();
  let id: string | undefined = firstId;
  while (id) {
    if (visited.has(id)) throw new Error("叠化关联存在循环。");
    visited.add(id);
    const clip = clips.find(clip => clip.id === id); if (!clip) throw new Error("叠化关联片段不存在。");
    result.push(clip); id = clip.dissolveTo?.nextClipId;
  }
  return result;
}

export function dissolveLaneIndex(clips: TimelineClip[], clipId: string): number {
  const visited = new Set<string>(); let id = clipId, depth = 0;
  while (!visited.has(id)) {
    visited.add(id); const previous = clips.find(clip => clip.dissolveTo?.nextClipId === id);
    if (!previous) break;
    depth++; id = previous.id;
  }
  return depth % 2;
}

// Chains are allowed, but each overlap is an isolated two-clip interval.
export function validateTimelineDissolves(tracks: TimelineTrack[], clips: TimelineClip[],
  kinds: Record<string, { kind: AssetKind }>, fps: number): string[] {
  const errors: string[] = [];
  const byId = new Map(clips.map(clip => [clip.id, clip]));
  for (const left of clips.filter(clip => clip.dissolveTo)) {
    const link = left.dissolveTo!;
    const right = byId.get(link.nextClipId);
    const track = tracks.find(track => track.id === left.trackId);
    const ordered = clips.filter(clip => clip.trackId === left.trackId).sort((a, b) => a.startSeconds - b.startSeconds || a.id.localeCompare(b.id));
    if (!right || right.id === left.id || !track?.exclusive || track.kind !== "video" || right.trackId !== left.trackId
      || ordered[ordered.findIndex(clip => clip.id === left.id) + 1]?.id !== right.id
      || !["image", "video"].includes(kinds[left.assetId]?.kind) || !["image", "video"].includes(kinds[right.assetId]?.kind)) {
      errors.push(`叠化 ${left.id} 需要同一独占画面轨道中相邻的图片或视频片段。`); continue;
    }
    if (clips.filter(clip => clip.dissolveTo?.nextClipId === left.id).length > 1 || clips.filter(clip => clip.dissolveTo?.nextClipId === right.id).length > 1) {
      errors.push(`叠化 ${left.id} 不支持分支合流。`);
    }
    const incoming = clips.find(clip => clip.dissolveTo?.nextClipId === left.id)?.dissolveTo?.durationSeconds ?? 0;
    if (incoming + link.durationSeconds > left.sourceOutSeconds - left.sourceInSeconds - 1 / fps + 1e-9) {
      errors.push(`叠化 ${left.id} 的前后转场之间至少保留一帧独立画面，不支持三片段重叠。`);
    }
    if (!Number.isFinite(link.durationSeconds) || link.durationSeconds < 1 / fps - 1e-9
      || link.durationSeconds > Math.min(left.sourceOutSeconds - left.sourceInSeconds, right.sourceOutSeconds - right.sourceInSeconds) - 1 / fps + 1e-9) {
      errors.push(`叠化 ${left.id} 时长无效：叠化至少一帧，两个片段在重叠区外都需至少保留一帧。`);
    }
    if (!isDissolveOverlap(left, right)) errors.push(`叠化 ${left.id} 的重叠区间已改变，请先移除叠化再移动或裁剪。`);
    if ([left, right].some(clip => clip.transition && clip.transition.type !== "cut" && clip.transition.durationSeconds > 0)) {
      errors.push(`叠化 ${left.id} 不能与旧版转场混用。`);
    }
    if ([left, right].some(clip => clip.captionText)) errors.push(`叠化 ${left.id} 的字幕请放到独立字幕轨道，不支持混合文字画面片段。`);
  }
  return errors;
}

export function activeTimelineDissolves(clips: TimelineClip[], time: number): { left: TimelineClip; right: TimelineClip; progress: number }[] {
  const byId = new Map(clips.map(clip => [clip.id, clip]));
  return clips.flatMap(left => {
    const right = left.dissolveTo && byId.get(left.dissolveTo.nextClipId);
    if (!right || time < right.startSeconds || time >= timelineClipEnd(left)) return [];
    return [{ left, right, progress: Math.max(0, Math.min(1, (time - right.startSeconds) / left.dissolveTo!.durationSeconds)) }];
  });
}
