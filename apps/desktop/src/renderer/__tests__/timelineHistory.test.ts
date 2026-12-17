import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTimelineHistory, saveTimelineHistory } from "../videoStudio/editing/timelineHistory";
import type { StudioTimeline } from "@jarvis/runtime/videoStudio/browser";
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });
describe("persisted timeline undo/redo history", () => {
  const clip = { id: "c", assetId: "a", trackId: "v", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 3 };
  const timeline: StudioTimeline = { fps: 30, tracks: [{ id: "v", kind: "video", title: "画面", exclusive: true, muted: true, locked: true }], clips: [clip] };
  const project = { id: "p", headRevision: "r", timeline };
  it("restores track states and both directions only for the matching revision", () => {
    const history = { projectId: "p", revision: "r", clips: [timeline], redo: [{ tracks: [], clips: [] }] };
    saveTimelineHistory(history); expect(loadTimelineHistory(project)).toEqual(history);
    expect(loadTimelineHistory({ ...project, headRevision: "external" }).clips).toEqual([]);
    expect(loadTimelineHistory({ ...project, id: "other" }).redo).toEqual([]);
  });
  it("migrates legacy clip-only history, preserving its current-track behavior", () => {
    localStorage.setItem("jarvis.videoStudio.timelineHistory.v1:p", JSON.stringify({ projectId: "p", revision: "r", clips: [[clip]], redo: [[]] }));
    const result = loadTimelineHistory(project);
    expect(result.clips).toEqual([{ tracks: timeline.tracks, clips: [clip] }]);
    expect(result.redo).toEqual([{ tracks: timeline.tracks, clips: [] }]);
    saveTimelineHistory(result); expect(loadTimelineHistory(project)).toEqual(result);
  });
  it("discards malformed, oversized and invalid track histories", () => {
    for (const value of ["bad json", JSON.stringify({ projectId: "p", revision: "r", clips: [{ tracks: [{ ...timeline.tracks[0], locked: "yes" }], clips: [clip] }], redo: [] }),
      JSON.stringify({ projectId: "p", revision: "r", clips: Array(21).fill(timeline), redo: [] })]) {
      localStorage.setItem("jarvis.videoStudio.timelineHistory.v2:p", value); expect(loadTimelineHistory(project).clips).toEqual([]);
    }
  });
  it("reports write failure", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(() => saveTimelineHistory({ projectId: "p", revision: "r", clips: [], redo: [] })).toThrow("quota");
  });
});
