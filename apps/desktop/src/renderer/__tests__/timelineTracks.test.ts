import { describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject, parseVideoProject, type ProjectOperation, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { parseProjectOperation } from "../../../../../packages/runtime/src/videoStudio/projectOperationSchema";
import { restoreTimelineSnapshot, timelineTrackAudible } from "../videoStudio/editing/timelineTracks";
import { appendTimelineAsset } from "../videoStudio/editing/timelineInsert";
import { importSubtitleOperations } from "../videoStudio/editing/subtitles";
function fixture() {
  const p = createEmptyVideoProject({ id: "p", title: "Track QA", prompt: "Track QA", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" });
  p.timeline.tracks = [{ id: "v", title: "画面", kind: "video", exclusive: true }, { id: "a", title: "配音", kind: "voice", exclusive: true }, { id: "m", title: "音乐", kind: "music", exclusive: true }, { id: "s", title: "字幕", kind: "caption", exclusive: true }];
  p.assetIndex.image = { id: "image", kind: "image", name: "图", uri: "https://example.test/image.png", createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  p.timeline.clips = [{ id: "c", trackId: "v", assetId: "image", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2 }];
  return p;
}
const edit = (p: VideoProject, operations: ProjectOperation[]) => applyProjectPatch(p, { baseRevision: p.headRevision, operations }, new Map(), { now: p.createdAt, revisionId: p.headRevision + "n" }).project;
describe("track domain controls", () => {
  it("accepts legacy tracks and strict boolean states", () => {
    const p = fixture(); expect(parseVideoProject(p)).toEqual(p);
    expect(parseProjectOperation({ type: "setTrackState", trackId: "v", state: { muted: true, solo: false, locked: true } }).type).toBe("setTrackState");
    expect(() => parseProjectOperation({ type: "setTrackState", trackId: "v", state: { locked: "yes" } })).toThrow();
    expect(() => parseProjectOperation({ type: "setTrackState", trackId: "v", state: { kind: "music" } })).toThrow();
  });
  it("uses multi-solo audio selection with mute precedence and ignores caption solo", () => {
    const tracks = fixture().timeline.tracks;
    expect(tracks.map(t => timelineTrackAudible(tracks, t.id))).toEqual([true, true, true, false]);
    tracks[1].solo = true; tracks[2].solo = true; tracks[1].muted = true;
    expect(tracks.map(t => timelineTrackAudible(tracks, t.id))).toEqual([false, false, true, false]);
    tracks[1].solo = false; tracks[2].solo = false; tracks[3].solo = true;
    expect(timelineTrackAudible(tracks, "v")).toBe(true);
    expect(timelineTrackAudible(tracks, "missing")).toBe(false);
  });
  it.each<ProjectOperation>([
    { type: "addClip", clip: { id: "c2", trackId: "v", assetId: "image", startSeconds: 3, sourceInSeconds: 0, sourceOutSeconds: 2 } },
    { type: "removeClip", clipId: "c" }, { type: "moveClip", clipId: "c", trackId: "v", startSeconds: 3 },
    { type: "trimClip", clipId: "c", sourceInSeconds: 0, sourceOutSeconds: 1 },
    { type: "setCaption", clipId: "c", captionText: "x" }, { type: "setTransition", clipId: "c" },
    { type: "removeTrack", trackId: "v" }, { type: "reorderTracks", trackIds: ["a", "v", "m", "s"] }
  ])("rejects locked mutations atomically: $type", operation => {
    const p = fixture(); p.timeline.tracks[0].locked = true; const before = structuredClone(p);
    expect(() => edit(p, [operation])).toThrow("锁定"); expect(p).toEqual(before);
  });
  it("guards cross-track destination and insert helpers", () => {
    const p = fixture(); p.timeline.tracks.push({ id: "v2", title: "画面2", kind: "video", exclusive: true, locked: true });
    expect(() => edit(p, [{ type: "moveClip", clipId: "c", trackId: "v2", startSeconds: 0 }])).toThrow("锁定");
    expect(() => appendTimelineAsset(p, "image", "video", "v2", 2, "c2", "new")).toThrow("锁定");
    p.timeline.tracks[3].locked = true;
    expect(() => importSubtitleOperations(p, [{ start: 0, end: 1, text: "hi" }], "a", "subtitle", "s", "new")).toThrow("锁定");
  });
  it("validates exact reorder membership", () => {
    const p = fixture();
    for (const trackIds of [["v"], ["v", "v", "m", "s"], ["v", "a", "m", "unknown"]]) expect(() => edit(p, [{ type: "reorderTracks", trackIds }])).toThrow();
    expect(edit(p, [{ type: "reorderTracks", trackIds: ["s", "m", "a", "v"] }]).timeline.tracks.map(t => t.id)).toEqual(["s", "m", "a", "v"]);
  });
  it("deletes clips but preserves assets and exactly restores state/order/locks", () => {
    const p = fixture(); p.timeline.tracks[1].locked = true; p.timeline.tracks[0].muted = true;
    const next = edit(p, [{ type: "removeTrack", trackId: "v" }]);
    expect(next.timeline.clips).toEqual([]); expect(next.assetIndex).toEqual(p.assetIndex);
    const restored = edit(next, restoreTimelineSnapshot(next.timeline, p.timeline));
    expect(restored.timeline).toEqual(p.timeline);
    expect(edit(restored, restoreTimelineSnapshot(restored.timeline, next.timeline)).timeline).toEqual(next.timeline);
  });
  it("allows explicit unlock and rejects sound controls for captions", () => {
    const p = fixture(); p.timeline.tracks[0].locked = true;
    expect(edit(p, [{ type: "setTrackState", trackId: "v", state: { locked: false } }, { type: "removeClip", clipId: "c" }]).timeline.clips).toEqual([]);
    expect(() => edit(p, [{ type: "setTrackState", trackId: "s", state: { solo: true } }])).toThrow("字幕");
  });
});
