import { describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { draftTimelinePointerEdit } from "../videoStudio/editing/timelinePointerEdit";
function fixture() {
  const p = createEmptyVideoProject({ id: "drag", title: "Drag", prompt: "Drag", initialRevisionId: "r", createdAt: "2026-09-08T00:00:00.000Z" });
  p.timeline.fps = 30;
  p.timeline.tracks = [{ id: "v", kind: "video", title: "画面", exclusive: true }, { id: "v2", kind: "video", title: "画面2", exclusive: true }, { id: "a", kind: "voice", title: "配音", exclusive: true }];
  p.assetIndex.img = { id: "img", name: "图", kind: "image", uri: "https://example.test/image.png", createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  p.timeline.clips = [{ id: "c", assetId: "img", trackId: "v", startSeconds: 2, sourceInSeconds: 0, sourceOutSeconds: 2 }];
  return p;
}
describe("pointer edit drafts", () => {
  it("rejects trims that no longer fit the visual envelope", () => {
    const p = fixture(); p.timeline.clips[0].visualFadeInSeconds = .75; p.timeline.clips[0].visualFadeOutSeconds = .75;
    expect(() => draftTimelinePointerEdit(p, p.timeline.clips[0], "right", -1, "v", 0, 0)).toThrow(/visual fades/);
    expect(draftTimelinePointerEdit(p, p.timeline.clips[0], "move", 1, "v2", 0, 0).clip.visualFadeInSeconds).toBe(.75);
  });
  it("quantizes moves and emits a domain patch without mutating the project", () => {
    const p = fixture(); const before = structuredClone(p);
    const draft = draftTimelinePointerEdit(p, p.timeline.clips[0], "move", .51, "v2", 0, 0);
    expect(draft.clip.startSeconds).toBe(2.5); expect(draft.clip.trackId).toBe("v2"); expect(p).toEqual(before);
    expect(applyProjectPatch(p, { baseRevision: "r", operations: draft.operations }, new Map(), { revisionId: "r2", now: p.createdAt }).project.timeline.clips[0]).toEqual(draft.clip);
  });
  it("clamps move before zero and skips no-op commits", () => {
    const p = fixture(); expect(draftTimelinePointerEdit(p, p.timeline.clips[0], "move", -10, "v", 0, 0).clip.startSeconds).toBe(0);
    expect(draftTimelinePointerEdit(p, p.timeline.clips[0], "move", 0, "v", 0, 0).operations).toEqual([]);
  });
  it("snaps both start and end to playhead/other clips and can disable snapping", () => {
    const p = fixture(); const c = p.timeline.clips[0];
    expect(draftTimelinePointerEdit(p, c, "move", 1.1, "v", 3, .2).clip.startSeconds).toBe(3);
    expect(draftTimelinePointerEdit(p, c, "move", 1.1, "v", 5, .2).clip.startSeconds).toBe(3);
    expect(draftTimelinePointerEdit(p, c, "move", 1.1, "v", 3, 0).clip.startSeconds).toBe(3.1);
    p.timeline.clips.push({ ...c, id: "next", startSeconds: 6 });
    expect(draftTimelinePointerEdit(p, c, "move", 2.1, "v", 0, .2).clip.startSeconds).toBe(4);
  });
  it("trims still-image left edges while preserving the timeline end", () => {
    const p = fixture(); const c = p.timeline.clips[0];
    const left = draftTimelinePointerEdit(p, c, "left", -1, "v", 0, 0).clip;
    expect(left).toMatchObject({ startSeconds: 1, sourceInSeconds: 0, sourceOutSeconds: 3 });
    expect(draftTimelinePointerEdit(p, c, "right", 1, "v", 0, 0).clip.sourceOutSeconds).toBe(3);
  });
  it("preserves timed-media source offset and refuses unknown/right-overflow extensions", () => {
    const p = fixture(); p.assetIndex.img.kind = "video"; const c = p.timeline.clips[0]; c.sourceInSeconds = 1; c.sourceOutSeconds = 3;
    expect(draftTimelinePointerEdit(p, c, "left", -.5, "v", 0, 0).clip).toMatchObject({ startSeconds: 1.5, sourceInSeconds: .5, sourceOutSeconds: 3 });
    expect(() => draftTimelinePointerEdit(p, c, "right", 1, "v", 0, 0)).toThrow("未知");
    p.assetIndex.img.durationSeconds = 4;
    expect(draftTimelinePointerEdit(p, c, "right", 1, "v", 0, 0).clip.sourceOutSeconds).toBe(4);
    expect(() => draftTimelinePointerEdit(p, c, "right", 2, "v", 0, 0)).toThrow("素材范围");
    expect(() => draftTimelinePointerEdit(p, c, "left", -2, "v", 0, 0)).toThrow("素材范围");
  });
  it("rejects overlap, incompatible targets, missing targets and locked tracks", () => {
    const p = fixture(); const c = p.timeline.clips[0];
    p.timeline.clips.push({ ...c, id: "other", startSeconds: 5 });
    expect(() => draftTimelinePointerEdit(p, c, "move", 2, "v", 0, 0)).toThrow("重叠");
    expect(() => draftTimelinePointerEdit(p, c, "move", 0, "a", 0, 0)).toThrow("轨道类型");
    expect(() => draftTimelinePointerEdit(p, c, "move", 0, "", 0, 0)).toThrow("轨道内");
    p.timeline.tracks[1].locked = true;
    expect(() => draftTimelinePointerEdit(p, c, "move", 0, "v2", 0, 0)).toThrow("锁定");
    p.timeline.tracks[0].locked = true;
    expect(() => draftTimelinePointerEdit(p, c, "left", .1, "v", 0, 0)).toThrow("锁定");
  });
  it("requires a frame and refuses to truncate existing fades", () => {
    const p = fixture(); const c = p.timeline.clips[0];
    expect(() => draftTimelinePointerEdit(p, c, "right", -2, "v", 0, 0)).toThrow("一帧");
    c.fadeOutSeconds = 1.5;
    expect(() => draftTimelinePointerEdit(p, c, "right", -1, "v", 0, 0)).toThrow("效果时长");
  });
});
