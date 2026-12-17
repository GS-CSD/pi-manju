import type { ProjectOperation, StudioTimeline } from "@jarvis/runtime/videoStudio/browser";
export { timelineTrackAudible } from "@jarvis/runtime/videoStudio/browser";

export type TimelineSnapshot = Pick<StudioTimeline, "tracks" | "clips">;
export function restoreTimelineSnapshot(current: TimelineSnapshot, previous: TimelineSnapshot): ProjectOperation[] {
  // Undo is an explicit edit: unlock before restoring, then reapply snapshot locks.
  return [
    ...current.tracks.filter(track => track.locked).map(track => ({ type: "setTrackState" as const, trackId: track.id, state: { locked: false } })),
    ...current.tracks.map(track => ({ type: "removeTrack" as const, trackId: track.id })),
    ...previous.tracks.map(track => ({ type: "addTrack" as const, track: { ...structuredClone(track), ...(track.locked ? { locked: false } : {}) } })),
    ...previous.clips.map(clip => ({ type: "addClip" as const, clip: structuredClone(clip) })),
    ...previous.tracks.filter(track => track.locked).map(track => ({ type: "setTrackState" as const, trackId: track.id, state: { locked: true } }))
  ];
}
