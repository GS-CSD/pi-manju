import type { AssetKind, StudioAsset, TimelineClip, TimelineTrack, TimelineTrackKind, VideoProject } from "./model";
import type { StudioValidationResult } from "./graph";
import { isDissolveOverlap, validateTimelineDissolves } from "./dissolve";

// Audio controls never hide visual content. Mute wins over multi-track solo.
export function timelineTrackAudible(tracks: TimelineTrack[], trackId: string): boolean {
  const track = tracks.find(item => item.id === trackId);
  return Boolean(track && track.kind !== "caption" && !track.muted
    && (!tracks.some(item => item.kind !== "caption" && item.solo) || track.solo));
}

const ALLOWED_ASSET_KINDS: Record<TimelineTrackKind, AssetKind[]> = {
  video: ["video", "image"],
  voice: ["audio"],
  caption: ["caption", "text"],
  music: ["audio"]
};

// Clip-local, linear visual opacity. Independent of sound envelopes and legacy transitions.
export function timelineVisualOpacity(clip: TimelineClip, time: number): number {
  const elapsed = time - clip.startSeconds;
  const remaining = clip.sourceOutSeconds - clip.sourceInSeconds - elapsed;
  if (elapsed < 0 || remaining <= 0) return 0;
  return Math.max(0, Math.min(1, clip.visualFadeInSeconds ? elapsed / clip.visualFadeInSeconds : 1,
    clip.visualFadeOutSeconds ? remaining / clip.visualFadeOutSeconds : 1));
}

function clipDuration(sourceInSeconds: number, sourceOutSeconds: number): number {
  return sourceOutSeconds - sourceInSeconds;
}

function clipEnd(startSeconds: number, sourceInSeconds: number, sourceOutSeconds: number): number {
  return startSeconds + clipDuration(sourceInSeconds, sourceOutSeconds);
}

function durationFor(asset: StudioAsset): number | undefined {
  if (asset.kind === "image" || asset.kind === "caption" || asset.kind === "text") return undefined;
  return asset.durationSeconds;
}

export function validateStudioTimeline(project: VideoProject): StudioValidationResult {
  const errors: string[] = [];
  const trackIds = new Set<string>();
  const clipIds = new Set<string>();
  const tracks = new Map(project.timeline.tracks.map(track => [track.id, track]));

  for (const track of project.timeline.tracks) {
    if (trackIds.has(track.id)) errors.push(`Duplicate timeline track id: ${track.id}.`);
    trackIds.add(track.id);
  }

  for (const clip of project.timeline.clips) {
    if (clipIds.has(clip.id)) errors.push(`Duplicate timeline clip id: ${clip.id}.`);
    clipIds.add(clip.id);
    const track = tracks.get(clip.trackId);
    const asset = project.assetIndex[clip.assetId];
    if (!track) errors.push(`Clip ${clip.id} references missing track ${clip.trackId}.`);
    if (!asset) {
      errors.push(`Clip ${clip.id} references missing asset ${clip.assetId}.`);
      continue;
    }
    if (clip.startSeconds < 0) {
      errors.push(`Clip ${clip.id} must not start before zero.`);
    }
    if (clip.visualMotion && (!["image", "video"].includes(asset.kind) || clip.captionText)) {
      errors.push(`Clip ${clip.id} visual motion requires an image or video without mixed caption text.`);
    }
    if (clip.visualTransform && !["image", "video"].includes(asset.kind)) {
      errors.push(`Clip ${clip.id} visual transform requires an image or video asset.`);
    }
    if ((clip.visualFadeInSeconds !== undefined || clip.visualFadeOutSeconds !== undefined) && !["image", "video"].includes(asset.kind)) {
      errors.push(`Clip ${clip.id} visual fades require an image or video asset.`);
    }
    if (clip.sourceInSeconds < 0) {
      errors.push(`Clip ${clip.id} sourceInSeconds must not be negative.`);
    }
    if (track && !ALLOWED_ASSET_KINDS[track.kind].includes(asset.kind)) {
      errors.push(`Clip ${clip.id} is incompatible with ${track.kind} track ${track.id}.`);
    }
    if (clip.sourceOutSeconds <= clip.sourceInSeconds) {
      errors.push(`Clip ${clip.id} must have sourceOutSeconds greater than sourceInSeconds.`);
    }
    const sourceDuration = durationFor(asset);
    if (sourceDuration !== undefined && clip.sourceOutSeconds > sourceDuration) {
      errors.push(`Clip ${clip.id} exceeds asset ${asset.id} duration.`);
    }
    const duration = clipDuration(clip.sourceInSeconds, clip.sourceOutSeconds);
    if ((clip.visualFadeInSeconds ?? 0) + (clip.visualFadeOutSeconds ?? 0) > duration + 1e-9) {
      errors.push(`Clip ${clip.id} visual fades exceed clip duration.`);
    }
    if (clip.transition && clip.transition.durationSeconds > duration) {
      errors.push(`Clip ${clip.id} transition exceeds clip duration.`);
    }
    if ((clip.fadeInSeconds ?? 0) + (clip.fadeOutSeconds ?? 0) > duration) {
      errors.push(`Clip ${clip.id} fades exceed clip duration.`);
    }
  }

  for (const track of project.timeline.tracks.filter(item => item.exclusive)) {
    const clips = project.timeline.clips
      .filter(clip => clip.trackId === track.id)
      .sort((left, right) => left.startSeconds - right.startSeconds || left.id.localeCompare(right.id));
    for (let index = 1; index < clips.length; index += 1) {
      const previous = clips[index - 1];
      const current = clips[index];
      if (current.startSeconds < clipEnd(previous.startSeconds, previous.sourceInSeconds, previous.sourceOutSeconds) && !isDissolveOverlap(previous, current)) {
        errors.push(`Exclusive track ${track.id} contains overlapping clips ${previous.id} and ${current.id}.`);
      }
    }
  }

  errors.push(...validateTimelineDissolves(project.timeline.tracks, project.timeline.clips, project.assetIndex, project.timeline.fps));
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}
