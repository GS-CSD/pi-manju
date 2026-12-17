import { describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject, timelineVisualOpacity, type ProjectOperation, type TimelineClip } from "../videoStudio/browser";
import { projectOperationSchema } from "../videoStudio/projectOperationSchema";
import { compileRenderManifest, parseVideoRenderManifest } from "../videoStudio/render";

function fixture() {
  const p = createEmptyVideoProject({ id: "fades", title: "Fades", prompt: "Fades", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r0" });
  p.assetIndex.a = { id: "a", kind: "image", name: "image", uri: "https://example.test/a.png", checksum: "sha256:test",
    provenance: { source: "upload", parentAssetIds: [] }, createdAt: p.createdAt };
  p.timeline.tracks = [{ id: "v", title: "画面", kind: "video", exclusive: true }];
  p.timeline.clips = [{ id: "c", trackId: "v", assetId: "a", startSeconds: 2, sourceInSeconds: 5, sourceOutSeconds: 9 }];
  return p;
}
const apply = (p: ReturnType<typeof fixture>, operations: ProjectOperation[]) => applyProjectPatch(p,
  { baseRevision: p.headRevision, operations }, new Map(), { revisionId: p.headRevision + "n", now: p.createdAt }).project;

describe("visual fades", () => {
  it("leaves legacy clips opaque only inside their active interval", () => {
    const clip = fixture().timeline.clips[0];
    expect([1, 2, 4, 6].map(time => timelineVisualOpacity(clip, time))).toEqual([0, 1, 1, 0]);
  });
  it("uses clip-local time independent of source offset, volume and sound fades", () => {
    const clip: TimelineClip = { ...fixture().timeline.clips[0], visualFadeInSeconds: 1, visualFadeOutSeconds: 2,
      volume: 0, fadeInSeconds: 3 };
    expect([2, 2.5, 3, 4, 5, 5.5, 6].map(time => timelineVisualOpacity(clip, time))).toEqual([0, .5, 1, 1, .5, .25, 0]);
  });
  it("sets and resets the strict Agent operation without mutating audio", () => {
    const before = fixture(); before.timeline.clips[0].fadeInSeconds = .2;
    const op = projectOperationSchema.parse({ type: "setClipVisualFades", clipId: "c", fadeInSeconds: 1, fadeOutSeconds: 1 });
    const p = apply(before, [op]);
    expect(p.timeline.clips[0]).toMatchObject({ visualFadeInSeconds: 1, visualFadeOutSeconds: 1, fadeInSeconds: .2 });
    expect(before.timeline.clips[0].visualFadeInSeconds).toBeUndefined();
    const reset = apply(p, [{ type: "setClipVisualFades", clipId: "c", fadeInSeconds: 0, fadeOutSeconds: 0 }]);
    expect(reset.timeline.clips[0].visualFadeInSeconds).toBeUndefined();
    expect(reset.timeline.clips[0].visualFadeOutSeconds).toBeUndefined();
  });
  it("rejects invalid parameters, overflow, nonvisual clips and locked tracks", () => {
    for (const value of [-1, NaN, Infinity]) expect(() => projectOperationSchema.parse({ type: "setClipVisualFades", clipId: "c", fadeInSeconds: value, fadeOutSeconds: 0 })).toThrow();
    const p = fixture(); const op: ProjectOperation = { type: "setClipVisualFades", clipId: "c", fadeInSeconds: 3, fadeOutSeconds: 2 };
    expect(() => apply(p, [op])).toThrow(/visual fades/);
    p.timeline.tracks[0].locked = true;
    expect(() => apply(p, [{ ...op, fadeInSeconds: 0 }])).toThrow(/锁定/);
    p.timeline.tracks[0].locked = false; p.timeline.tracks[0].kind = "voice"; p.assetIndex.a.kind = "audio";
    expect(() => apply(p, [{ ...op, fadeInSeconds: 0 }])).toThrow(/图片和视频/);
    expect(() => apply(p, [{ type: "addClip", clip: { ...p.timeline.clips[0], id: "bad", startSeconds: 6, visualFadeInSeconds: .5 } }])).toThrow(/image or video/);
  });
  it("preserves fades in the render manifest and validates source kind and duration", () => {
    const p = apply(fixture(), [{ type: "setClipVisualFades", clipId: "c", fadeInSeconds: 1, fadeOutSeconds: 1 }]);
    const manifest = compileRenderManifest(p, p.headRevision);
    expect(manifest.tracks[0].clips[0]).toMatchObject({ visualFadeInSeconds: 1, visualFadeOutSeconds: 1 });
    manifest.assets[0].kind = "audio"; manifest.tracks[0].kind = "voice";
    expect(() => parseVideoRenderManifest(manifest)).toThrow(/image or video/);
    manifest.assets[0].kind = "image"; manifest.tracks[0].kind = "video";
    manifest.tracks[0].clips[0].sourceOutSeconds = 6;
    expect(() => parseVideoRenderManifest(manifest)).toThrow(/visual fades/);
  });
  it("accepts exact decimal-duration envelopes despite floating point rounding", () => {
    const p = fixture(); p.timeline.clips[0].sourceOutSeconds = 5.3;
    expect(() => apply(p, [{ type: "setClipVisualFades", clipId: "c", fadeInSeconds: .1, fadeOutSeconds: .2 }])).not.toThrow();
  });
  it("rejects trimming a clip shorter than its visual fades atomically", () => {
    const p = apply(fixture(), [{ type: "setClipVisualFades", clipId: "c", fadeInSeconds: 1, fadeOutSeconds: 1 }]);
    expect(() => apply(p, [{ type: "trimClip", clipId: "c", sourceInSeconds: 5, sourceOutSeconds: 6 }])).toThrow(/visual fades/);
    expect(p.timeline.clips[0].sourceOutSeconds).toBe(9);
  });
});
