import { describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject, type ProjectOperation, type TimelineClip } from "@jarvis/runtime/videoStudio/browser";
import { editTimelineClip, restoreTimelineClips, splitTimelineClip } from "../videoStudio/editing/timelineEdits";

function fixture() {
  const project = createEmptyVideoProject({ id: "edit", title: "Edit", prompt: "编辑测试", initialRevisionId: "r1", createdAt: "2026-09-08T00:00:00.000Z" });
  project.assetIndex.video = { id: "video", name: "视频", kind: "video", uri: "https://example.test/video.mp4", durationSeconds: 20, createdAt: project.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  project.timeline.tracks = [{ id: "v", kind: "video", title: "画面", exclusive: true }];
  project.timeline.clips = [{ id: "clip", trackId: "v", assetId: "video", startSeconds: 0, sourceInSeconds: 3, sourceOutSeconds: 7 }];
  return project;
}
const apply = (project: ReturnType<typeof fixture>, operations: ProjectOperation[]) => applyProjectPatch(project, { baseRevision: project.headRevision, operations }, new Map(), { revisionId: `${project.headRevision}_next`, now: project.createdAt }).project;

describe("local timeline edits", () => {
  it("splits outside visual ramps without introducing an internal fade", () => {
    const p = fixture(); p.timeline.clips[0].visualFadeInSeconds = 1; p.timeline.clips[0].visualFadeOutSeconds = 1;
    expect(() => splitTimelineClip(p.timeline.clips[0], .5, 30, "right")).toThrow(/淡入淡出/);
    expect(() => splitTimelineClip(p.timeline.clips[0], 3.5, 30, "right")).toThrow(/淡入淡出/);
    const next = apply(p, splitTimelineClip(p.timeline.clips[0], 2, 30, "right"));
    expect(next.timeline.clips[0].visualFadeInSeconds).toBe(1);
    expect(next.timeline.clips[0].visualFadeOutSeconds).toBeUndefined();
    expect(next.timeline.clips[1].visualFadeInSeconds).toBeUndefined();
    expect(next.timeline.clips[1].visualFadeOutSeconds).toBe(1);
  });
  it("applies gain/fades atomically and rejects invalid sound settings", () => {
    const project = fixture(); const clip = project.timeline.clips[0];
    const next = apply(project, editTimelineClip(clip, 0, 3, 7, { volume: 0.4, fadeInSeconds: 1, fadeOutSeconds: 1 }));
    expect(next.timeline.clips[0]).toMatchObject({ volume: 0.4, fadeInSeconds: 1, fadeOutSeconds: 1 });
    expect(() => editTimelineClip(clip, 0, 3, 7, { volume: 1.2, fadeInSeconds: 0, fadeOutSeconds: 0 })).toThrow("音量");
    expect(() => editTimelineClip(clip, 0, 3, 7, { volume: 1, fadeInSeconds: 3, fadeOutSeconds: 3 })).toThrow("片段时长");
  });
  it("moves and trims atomically without mutating the source project", () => {
    const project = fixture();
    const next = apply(project, editTimelineClip(project.timeline.clips[0], 1, 4, 6));
    expect(next.timeline.clips[0]).toMatchObject({ startSeconds: 1, sourceInSeconds: 4, sourceOutSeconds: 6 });
    expect(project.timeline.clips[0]).toMatchObject({ startSeconds: 0, sourceInSeconds: 3, sourceOutSeconds: 7 });
  });
  it.each([[-1, 0, 2], [0, -1, 2], [0, 2, 2], [0, 3, 2], [NaN, 0, 2], [0, 0, Infinity]])("rejects invalid times %s %s %s", (start, input, output) => {
    expect(() => editTimelineClip(fixture().timeline.clips[0], start, input, output)).toThrow("有效秒数");
  });
  it("rejects source bounds and exclusive track overlaps without partial mutation", () => {
    const project = fixture();
    expect(() => apply(project, editTimelineClip(project.timeline.clips[0], 1, 3, 21))).toThrow(/duration/);
    project.timeline.clips.push({ ...project.timeline.clips[0], id: "other", startSeconds: 4 });
    expect(() => apply(project, editTimelineClip(project.timeline.clips[0], 2, 3, 7))).toThrow(/overlapping/);
    expect(project.timeline.clips[0].startSeconds).toBe(0);
  });
  it("splits using source offsets and preserves volume/captions", () => {
    const project = fixture(); const clip = project.timeline.clips[0]; clip.volume = 0.4; clip.captionText = "保持字幕";
    const next = apply(project, splitTimelineClip(clip, 2, 30, "right"));
    expect(next.timeline.clips).toEqual([{ ...clip, sourceOutSeconds: 5 }, { ...clip, id: "right", startSeconds: 2, sourceInSeconds: 5 }]);
  });
  it("does not introduce floating-point overlaps when splitting fractional source ranges", () => {
    const project = fixture(); const clip = project.timeline.clips[0];
    clip.startSeconds = 0.1; clip.sourceInSeconds = 3.12; clip.sourceOutSeconds = 6.12;
    expect(() => apply(project, splitTimelineClip(clip, 1.21, 30, "right"))).not.toThrow();
  });
  it.each([0, 4, -1, 5, 0.001])("rejects edge/outside/subframe split at %s", time => {
    expect(() => splitTimelineClip(fixture().timeline.clips[0], time, 30, "right")).toThrow("至少一帧");
  });
  it("preserves outer fades and refuses to split inside effects", () => {
    const clip: TimelineClip = { ...fixture().timeline.clips[0], fadeInSeconds: 1, fadeOutSeconds: 1, transition: { type: "fade", durationSeconds: 1 } };
    expect(() => splitTimelineClip(clip, 0.5, 30, "right")).toThrow("转场");
    const ops = splitTimelineClip(clip, 2, 30, "right");
    expect(ops[1]).toMatchObject({ clip: { fadeInSeconds: 1 } });
    expect((ops[1] as { clip: TimelineClip }).clip.fadeOutSeconds).toBeUndefined();
    expect((ops[2] as { clip: TimelineClip }).clip.fadeInSeconds).toBeUndefined();
  });
  it("deletes only a clip and restores the exact previous timeline", () => {
    const project = fixture();
    const next = apply(project, [{ type: "removeClip", clipId: "clip" }]);
    expect(next.assetIndex).toEqual(project.assetIndex);
    const restored = apply(next, restoreTimelineClips(next.timeline.clips, project.timeline.clips));
    expect(restored.timeline).toEqual(project.timeline);
  });
});
