import { describe, expect, it } from "vitest";
import { activeTimelineDissolves, applyProjectPatch, createEmptyVideoProject, validateStudioTimeline, linkedDissolveTail, dissolveLaneIndex, type ProjectOperation } from "../videoStudio/browser";
import { projectOperationSchema } from "../videoStudio/projectOperationSchema";
import { compileRenderManifest, parseVideoRenderManifest } from "../videoStudio/render";

function fixture() {
  const p = createEmptyVideoProject({ id: "dissolve", title: "Dissolve", prompt: "Test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r0" });
  p.timeline.fps = 30;
  p.timeline.tracks = [{ id: "v", title: "画面", kind: "video", exclusive: true }];
  p.assetIndex.a = { id: "a", kind: "image", name: "a", uri: "https://example.test/a.png", checksum: "test", createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  p.timeline.clips = [0, 1, 2].map((i) => ({ id: `c${i}`, assetId: "a", trackId: "v", startSeconds: i * 2, sourceInSeconds: 0, sourceOutSeconds: 2 }));
  return p;
}
const apply = (p: ReturnType<typeof fixture>, operations: ProjectOperation[]) => applyProjectPatch(p,
  { baseRevision: p.headRevision, operations }, new Map(), { revisionId: p.headRevision + "n", now: p.createdAt }).project;
const op: ProjectOperation = { type: "setClipDissolve", clipId: "c0", nextClipId: "c1", durationSeconds: 1 };

describe("adjacent pair dissolves", () => {
  it("creates exact overlap without changing source ranges or later clips", () => {
    const p = fixture(), next = apply(p, [projectOperationSchema.parse(op)]);
    expect(next.timeline.clips.map(c => c.startSeconds)).toEqual([0, 1, 4]);
    expect(next.timeline.clips.map(c => [c.sourceInSeconds, c.sourceOutSeconds])).toEqual([[0, 2], [0, 2], [0, 2]]);
    expect(p.timeline.clips[0].dissolveTo).toBeUndefined(); expect(validateStudioTimeline(next).ok).toBe(true);
    expect(apply(next, [{ ...op, durationSeconds: .5 }]).timeline.clips[1].startSeconds).toBe(1.5);
  });
  it("removes and restores touching without ripple edits", () => {
    const p = fixture(), next = apply(p, [op]);
    expect(apply(next, [{ type: "setClipDissolve", clipId: "c0", durationSeconds: 0 }]).timeline).toEqual(p.timeline);
  });
  it("shares complementary weights only within the overlap", () => {
    const p = apply(fixture(), [op]);
    expect(activeTimelineDissolves(p.timeline.clips, .9)).toEqual([]);
    expect([1, 1.25, 1.5, 1.75].map(t => activeTimelineDissolves(p.timeline.clips, t)[0].progress)).toEqual([0, .25, .5, .75]);
    expect(activeTimelineDissolves(p.timeline.clips, 2)).toEqual([]);
  });
  it.each([0, .01, -1, Infinity, NaN, 2, 2.5])("rejects malformed or full-clip stored duration %s", seconds => {
    const p = fixture(); p.timeline.clips[0].dissolveTo = { nextClipId: "c1", durationSeconds: seconds };
    p.timeline.clips[1].startSeconds = 2 - seconds;
    expect(validateStudioTimeline(p).ok).toBe(false);
  });
  it("rejects gaps, wrong track, nonvisual assets, locks and nonexclusive tracks", () => {
    const gap = fixture(); gap.timeline.clips[1].startSeconds = 3; expect(() => apply(gap, [op])).toThrow(/首尾相接/);
    const locked = fixture(); locked.timeline.tracks[0].locked = true; expect(() => apply(locked, [op])).toThrow(/锁定/);
    const nonexclusive = fixture(); nonexclusive.timeline.tracks[0].exclusive = false; expect(() => apply(nonexclusive, [op])).toThrow(/独占/);
    const audio = fixture(); audio.timeline.tracks[0].kind = "voice"; audio.assetIndex.a.kind = "audio"; expect(() => apply(audio, [op])).toThrow(/图片或视频/);
    const wrong = fixture(); wrong.timeline.tracks.push({ id: "v2", title: "v2", kind: "video", exclusive: true }); wrong.timeline.clips[1].trackId = "v2";
    expect(() => apply(wrong, [op])).toThrow(/相邻/);
  });
  it("rejects unrelated overlaps, missing references and destructive edits atomically", () => {
    const p = apply(fixture(), [op]);
    for (const operation of [{ type: "moveClip", clipId: "c1", trackId: "v", startSeconds: 1.2 },
      { type: "removeClip", clipId: "c1" }, { type: "trimClip", clipId: "c0", sourceInSeconds: 0, sourceOutSeconds: 1.5 }] as ProjectOperation[]) {
      expect(() => apply(p, [operation])).toThrow();
    }
    p.timeline.clips[2].startSeconds = 1.5; expect(validateStudioTimeline(p).ok).toBe(false);
  });
  it("allows consecutive pairs but rejects overlapping transitions and legacy transitions", () => {
    const p = apply(fixture(), [op]); p.timeline.clips[2].startSeconds = 3;
    const chained = apply(p, [{ type: "setClipDissolve", clipId: "c1", nextClipId: "c2", durationSeconds: .5 }]);
    expect(validateStudioTimeline(chained).ok).toBe(true);
    expect(() => apply(p, [{ type: "setClipDissolve", clipId: "c1", nextClipId: "c2", durationSeconds: 1 }])).toThrow(/一帧独立画面/);
    const legacy = fixture(); legacy.timeline.clips[0].transition = { type: "dissolve", durationSeconds: .5 };
    expect(() => apply(legacy, [op])).toThrow(/旧版/);
  });
  it("moves a connected tail only with explicit consent and leaves unrelated clips unchanged", () => {
    let p = apply(fixture(), [{ type: "setClipDissolve", clipId: "c1", nextClipId: "c2", durationSeconds: .5 }]);
    p.timeline.clips.push({ ...p.timeline.clips[2], id: "later", startSeconds: 8 });
    const before = structuredClone(p);
    expect(() => apply(p, [op])).toThrow(/确认移动/); expect(p).toEqual(before);
    p = apply(p, [projectOperationSchema.parse({ ...op, durationSeconds: .5, moveLinkedTail: true })]);
    expect(p.timeline.clips.map(c => c.startSeconds)).toEqual([0, 1.5, 3, 8]);
    expect(p.timeline.clips.map(c => c.sourceOutSeconds)).toEqual([2, 2, 2, 2]);
    expect(p.timeline.clips.map(c => dissolveLaneIndex(p.timeline.clips, c.id))).toEqual([0,1,0,0]);
    expect(linkedDissolveTail(p.timeline.clips, "c0").map(c => c.id)).toEqual(["c0", "c1", "c2"]);
    expect(compileRenderManifest(p, p.headRevision).tracks[0].clips.filter(c => c.dissolveTo)).toHaveLength(2);
    const updated = apply(p, [{ ...op, durationSeconds: .75, moveLinkedTail: true }]);
    expect(updated.timeline.clips.map(c => c.startSeconds)).toEqual([0, 1.25, 2.75, 8]);
    const removed = apply(updated, [{ type: "setClipDissolve", clipId: "c0", durationSeconds: 0, moveLinkedTail: true }]);
    expect(removed.timeline.clips.map(c => c.startSeconds)).toEqual([0, 2, 3.5, 8]);
    expect(removed.timeline.clips[1].dissolveTo).toEqual({ nextClipId: "c2", durationSeconds: .5 });
  });
  it("rejects tail movement without consent, collisions, locks, cycles and missing targets", () => {
    const p = fixture(); p.timeline.clips[0].dissolveTo = { nextClipId: "c1", durationSeconds: .5 }; p.timeline.clips[1].startSeconds = 1.5;
    p.timeline.clips[1].dissolveTo = { nextClipId: "c2", durationSeconds: .5 }; p.timeline.clips[2].startSeconds = 3;
    expect(() => apply(p, [{ type: "setClipDissolve", clipId: "c0", durationSeconds: 0 }])).toThrow(/确认移动/);
    p.timeline.clips.push({ ...p.timeline.clips[2], id: "later", startSeconds: 5 });
    const before = structuredClone(p);
    expect(() => apply(p, [{ type: "setClipDissolve", clipId: "c0", durationSeconds: 0, moveLinkedTail: true }])).toThrow(); expect(p).toEqual(before);
    p.timeline.tracks[0].locked = true; expect(() => apply(p, [{ ...op, moveLinkedTail: true }])).toThrow(/锁定/);
    expect(() => linkedDissolveTail(p.timeline.clips, "missing")).toThrow(/不存在/);
    p.timeline.clips[2].dissolveTo = { nextClipId: "c0", durationSeconds: .5 };
    expect(() => linkedDissolveTail(p.timeline.clips, "c0")).toThrow(/循环/);
    expect(validateStudioTimeline(p).ok).toBe(false);
    expect(projectOperationSchema.safeParse({ ...op, moveLinkedTail: "true" }).success).toBe(false);
  });
  it("keeps active pairs temporally disjoint and enforces a frame between them", () => {
    const p = fixture(); p.timeline.clips[0].dissolveTo = { nextClipId: "c1", durationSeconds: .5 }; p.timeline.clips[1].startSeconds = 1.5;
    p.timeline.clips[1].dissolveTo = { nextClipId: "c2", durationSeconds: .5 }; p.timeline.clips[2].startSeconds = 3;
    for (let t=0;t<5;t+=.01) expect(activeTimelineDissolves(p.timeline.clips,t).length).toBeLessThanOrEqual(1);
    expect(activeTimelineDissolves(p.timeline.clips,1.75)[0].progress).toBe(.5);
    expect(activeTimelineDissolves(p.timeline.clips,3.25)[0].progress).toBe(.5);
    expect(activeTimelineDissolves(p.timeline.clips,2.5)).toEqual([]);
    const boundary = apply(p, [{ type: "setClipDissolve", clipId: "c1", nextClipId: "c2", durationSeconds: 1.5-1/30 }]);
    expect(validateStudioTimeline(boundary).ok).toBe(true);
    expect(() => apply(p, [{ type: "setClipDissolve", clipId: "c1", nextClipId: "c2", durationSeconds: 1.5-1/60 }])).toThrow(/一帧独立画面/);
  });
  it("preserves longer tails when editing and removing a middle link", () => {
    let p = fixture(); p.timeline.clips.push({ ...p.timeline.clips[2], id: "c3", startSeconds: 6 });
    for (const i of [2,1,0]) p = apply(p, [{ type: "setClipDissolve", clipId: `c${i}`, nextClipId: `c${i+1}`, durationSeconds: .5, moveLinkedTail: true }]);
    expect(p.timeline.clips.map(c => c.startSeconds)).toEqual([0,1.5,3,4.5]);
    expect(p.timeline.clips.map(c => dissolveLaneIndex(p.timeline.clips,c.id))).toEqual([0,1,0,1]);
    p = apply(p, [{ type: "setClipDissolve", clipId: "c1", nextClipId: "c2", durationSeconds: .75, moveLinkedTail: true }]);
    expect(p.timeline.clips.map(c => c.startSeconds)).toEqual([0,1.5,2.75,4.25]);
    p = apply(p, [{ type: "setClipDissolve", clipId: "c1", durationSeconds: 0, moveLinkedTail: true }]);
    expect(p.timeline.clips.map(c => c.startSeconds)).toEqual([0,1.5,3.5,5]);
    expect(p.timeline.clips.map(c => c.dissolveTo?.nextClipId)).toEqual(["c1",undefined,"c3",undefined]);
  });
  it("preserves links in strict render manifests and rejects invalid overlap there", () => {
    const p = apply(fixture(), [op]), manifest = compileRenderManifest(p, p.headRevision);
    expect(manifest.tracks[0].clips[0].dissolveTo).toEqual({ nextClipId: "c1", durationSeconds: 1 });
    manifest.tracks[0].clips[1].startSeconds = 1.1;
    expect(() => parseVideoRenderManifest(manifest)).toThrow(/重叠/);
  });
  it("requires mixed picture captions to use a separate caption track", () => {
    const p = fixture(); p.timeline.clips[1].captionText = "Caption";
    expect(() => apply(p, [op])).toThrow(/独立字幕轨道/);
    expect(p.timeline.clips[1].startSeconds).toBe(2);
    expect(p.timeline.clips[0].dissolveTo).toBeUndefined();
  });
});
