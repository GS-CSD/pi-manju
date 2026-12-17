import { clipSchema, timelineTrackSchema, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { TimelineSnapshot } from "./timelineTracks";
import {isBrowserProjectDeleted} from '../projects/projectDeletionMarker';
export type TimelineEditHistory = { projectId: string; revision: string; clips: TimelineSnapshot[]; redo: TimelineSnapshot[] };
const prefix = "jarvis.videoStudio.timelineHistory.v2:";
export function loadTimelineHistory(project: Pick<VideoProject, "id" | "headRevision" | "timeline">): TimelineEditHistory {
  const empty = { projectId: project.id, revision: project.headRevision, clips: [], redo: [] };
  try {
    const current = localStorage.getItem(prefix + project.id);
    const raw = current ?? localStorage.getItem("jarvis.videoStudio.timelineHistory.v1:" + project.id);
    if (!raw || raw.length > 2 * 1024 * 1024) return empty;
    const value = JSON.parse(raw) as TimelineEditHistory;
    if (value.projectId !== project.id || value.revision !== project.headRevision || !Array.isArray(value.clips) || !Array.isArray(value.redo)
      || value.clips.length + value.redo.length > 20) return empty;
    if (current === null) {
      // Old history only captured clips: retain the tracks it previously retained.
      value.clips = value.clips.map(clips => ({ tracks: structuredClone(project.timeline.tracks), clips: clips as unknown as TimelineSnapshot["clips"] }));
      value.redo = value.redo.map(clips => ({ tracks: structuredClone(project.timeline.tracks), clips: clips as unknown as TimelineSnapshot["clips"] }));
    }
    for (const snapshot of [...value.clips, ...value.redo]) {
      if (!snapshot || !Array.isArray(snapshot.clips) || snapshot.clips.length > 5000
        || !Array.isArray(snapshot.tracks) || snapshot.tracks.length > 5000) return empty;
      for (const clip of snapshot.clips) clipSchema.parse(clip);
      for (const track of snapshot.tracks) timelineTrackSchema.parse(track);
    }
    return value;
  } catch { return empty; }
}
export function saveTimelineHistory(history: TimelineEditHistory): void {
  if (isBrowserProjectDeleted(history.projectId)) throw new Error('项目已删除，未保存剪辑历史。');
  const raw = JSON.stringify(history); if (raw.length > 2 * 1024 * 1024) throw new Error("剪辑历史超过 2 MB，本轮历史仅保留在内存中。");
  localStorage.setItem(prefix + history.projectId, raw);
}
