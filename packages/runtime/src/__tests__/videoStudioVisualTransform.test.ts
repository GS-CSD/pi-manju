import { describe, expect, it } from "vitest";
import { createEmptyVideoProject, type ProjectOperation, applyProjectPatch, DEFAULT_VISUAL_TRANSFORM as identity,
  visualTransformGeometry, visualTransformSchema, parseVideoProject, validateStudioTimeline } from "../videoStudio/browser";
import { projectOperationSchema } from "../videoStudio/projectOperationSchema";
import { compileRenderManifest, parseVideoRenderManifest } from "../videoStudio/render";

const transform = { ...identity, offsetX: .25, scale: .5, crop: { left: .5, right: 0, top: 0, bottom: 0 } };
function fixture() {
  const p = createEmptyVideoProject({ id: "transform", title: "Transform", prompt: "Transform", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r0" });
  p.assetIndex.a = { id: "a", kind: "image", name: "image", uri: "https://example.test/a.png", checksum: "sha256:test",
    provenance: { source: "upload", parentAssetIds: [] }, createdAt: p.createdAt };
  p.timeline.tracks = [{ id: "v", title: "画面", kind: "video", exclusive: true }];
  p.timeline.clips = [{ id: "c", trackId: "v", assetId: "a", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2 }];
  return p;
}
const apply = (p: ReturnType<typeof fixture>, operations: ProjectOperation[]) => applyProjectPatch(p,
  { baseRevision: p.headRevision, operations }, new Map(), { revisionId: p.headRevision + "n", now: p.createdAt }).project;

describe("shared visual transforms", () => {
  it("preserves legacy contain-fit without a transform", () => {
    expect(visualTransformGeometry(400, 200, 200, 200)).toEqual({ source: { x: 0, y: 0, width: 400, height: 200 },
      destination: { x: 0, y: 50, width: 200, height: 100 }, rotationDegrees: 0 });
    expect(parseVideoProject(fixture()).timeline.clips[0].visualTransform).toBeUndefined();
  });
  it("crops before fitting and offsets relative to output", () => {
    expect(visualTransformGeometry(400, 200, 200, 200, transform)).toEqual({ source: { x: 200, y: 0, width: 200, height: 200 },
      destination: { x: 100, y: 50, width: 100, height: 100 }, rotationDegrees: 0 });
  });
  it("preserves rotation in Agent patches and manifests without refitting the crop", () => {
    const rotated = { ...transform, rotationDegrees: 90 };
    const p = apply(fixture(), [projectOperationSchema.parse({ type: "setClipTransform", clipId: "c", transform: rotated })]);
    expect(parseVideoProject(p).timeline.clips[0].visualTransform).toEqual(rotated);
    expect(compileRenderManifest(p, p.headRevision).tracks[0].clips[0].visualTransform).toEqual(rotated);
    expect(visualTransformGeometry(400, 200, 200, 200, rotated)).toEqual({ source: { x: 200, y: 0, width: 200, height: 200 },
      destination: { x: 100, y: 50, width: 100, height: 100 }, rotationDegrees: 90 });
    for (const rotationDegrees of [-180, -45.5, 0, 180]) {
      expect(visualTransformSchema.parse({ ...identity, rotationDegrees }).rotationDegrees).toBe(rotationDegrees);
    }
    for (const rotationDegrees of [NaN, Infinity, -Infinity, -181, 181, "90"]) {
      expect(visualTransformSchema.safeParse({ ...identity, rotationDegrees }).success).toBe(false);
    }
  });
  it.each([NaN, Infinity, 0, -1])("rejects invalid source dimensions %s", width => {
    expect(() => visualTransformGeometry(width, 10, 200, 200)).toThrow();
  });
  it("rejects unsafe transforms and empty/near-empty crop regions", () => {
    expect(visualTransformSchema.safeParse({ ...identity, crop: { ...identity.crop, left: .55, right: .4 } }).success).toBe(true);
    for (const change of [{ scale: 0 }, { scale: 5 }, { offsetX: Infinity }, { offsetY: -1.01 },
      { crop: { ...identity.crop, left: .8, right: .2 } }, { crop: { ...identity.crop, top: .5, bottom: .5 } }, { rotation: 90 }]) {
      expect(visualTransformSchema.safeParse({ ...identity, ...change }).success).toBe(false);
    }
  });
  it("validates the Agent operation and resets by omission", () => {
    const operation = projectOperationSchema.parse({ type: "setClipTransform", clipId: "c", transform });
    const before = fixture(); const p = apply(before, [operation]);
    expect(p.timeline.clips[0].visualTransform).toEqual(transform);
    expect(before.timeline.clips[0].visualTransform).toBeUndefined();
    expect(apply(p, [{ type: "setClipTransform", clipId: "c" }]).timeline.clips[0].visualTransform).toBeUndefined();
  });
  it("rejects locked tracks without mutating them", () => {
    const p = fixture(); p.timeline.tracks[0].locked = true;
    expect(() => apply(p, [{ type: "setClipTransform", clipId: "c", transform }])).toThrow(/锁定/);
    expect(p.timeline.clips[0].visualTransform).toBeUndefined();
  });
  it("rejects transforms on audio through both operations and raw timeline validation", () => {
    const p = fixture(); p.assetIndex.a.kind = "audio"; p.timeline.tracks[0].kind = "voice";
    expect(() => apply(p, [{ type: "setClipTransform", clipId: "c", transform }])).toThrow(/图片和视频/);
    p.timeline.clips[0].visualTransform = transform;
    expect(validateStudioTimeline(p).ok).toBe(false);
  });
  it("preserves transforms in a strict render manifest and rejects audio transforms", () => {
    const p = apply(fixture(), [{ type: "setClipTransform", clipId: "c", transform }]);
    const manifest = compileRenderManifest(p, p.headRevision);
    expect(manifest.tracks[0].clips[0].visualTransform).toEqual(transform);
    manifest.tracks[0].clips[0].visualTransform!.crop.left = .2;
    expect(p.timeline.clips[0].visualTransform!.crop.left).toBe(.5);
    manifest.assets[0].kind = "audio"; manifest.tracks[0].kind = "voice";
    expect(() => parseVideoRenderManifest(manifest)).toThrow(/image or video/);
  });
});
