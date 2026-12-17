import { describe, expect, it } from "vitest";
import { DEFAULT_VISUAL_TRANSFORM, timelineVisualTransformAt, visualMotionSchema, type TimelineClip } from "@jarvis/runtime/videoStudio/browser";
import { splitTimelineClip, editTimelineClip } from "../videoStudio/editing/timelineEdits";

describe("motion timeline edits", () => {
  const original: TimelineClip = { id: "c", trackId: "v", assetId: "a", startSeconds: 2, sourceInSeconds: 5, sourceOutSeconds: 9,
    visualTransform: { ...DEFAULT_VISUAL_TRANSFORM, offsetX: -.4, rotationDegrees: -170, crop: { left: .1, top: 0, right: .2, bottom: 0 } },
    visualMotion: { end: { offsetX: .3, offsetY: -.2, scale: 2, rotationDegrees: 170 } } };
  it.each([2.5, 3.125, 5.5])("preserves every sampled point after split at %s", time => {
    const before = structuredClone(original);
    const clips = splitTimelineClip(original, time, 24, "right").flatMap(op => op.type === "addClip" ? [op.clip] : []);
    expect(clips).toHaveLength(2);
    expect(clips[0].sourceInSeconds).toBe(5); expect(clips[1].sourceOutSeconds).toBe(9);
    expect(clips[0].sourceOutSeconds).toBe(clips[1].sourceInSeconds);
    for (let t = 2; t <= 6; t += .05) {
      const expected = timelineVisualTransformAt(original, t)!;
      const actual = timelineVisualTransformAt(t < clips[1].startSeconds ? clips[0] : clips[1], t)!;
      for (const field of ["offsetX", "offsetY", "scale", "rotationDegrees"] as const) expect(actual[field]).toBeCloseTo(expected[field]!, 10);
      expect(actual.crop).toEqual(expected.crop);
    }
    expect(original).toEqual(before);
  });
  it("preserves endpoints for audio-bearing replacement edits", () => {
    const operations = editTimelineClip(original, 1, 5, 7, { volume: .5, fadeInSeconds: 0, fadeOutSeconds: 0 });
    const next = operations.flatMap(op => op.type === "addClip" ? [op.clip] : [])[0];
    expect(next.visualMotion).toEqual(original.visualMotion);
    expect(timelineVisualTransformAt(next, 2)).toMatchObject({ scale: 1.5, rotationDegrees: 0 });
  });
  it.each([2.5, 3, 3.125, 5, 5.5])("preserves a multi-segment trajectory when split at %s", time => {
    const clip = { ...original, visualMotion: { ...original.visualMotion!, keyframes: [
      { at: .25, value: { offsetX: .5, offsetY: .1, scale: .5, rotationDegrees: 90 } },
      { at: .75, value: { offsetX: -.25, offsetY: -.1, scale: 1.5, rotationDegrees: -90 } }
    ] } };
    const halves = splitTimelineClip(clip, time, 24, "right").flatMap(op => op.type === "addClip" ? [op.clip] : []);
    expect(timelineVisualTransformAt(clip, 3)).toMatchObject({ offsetX: .5, scale: .5, rotationDegrees: 90 });
    for (const half of halves) expect(visualMotionSchema.safeParse(half.visualMotion).success).toBe(true);
    for (let t = 2; t <= 6; t += .025) {
      const expected = timelineVisualTransformAt(clip, t)!;
      const actual = timelineVisualTransformAt(t < halves[1].startSeconds ? halves[0] : halves[1], t)!;
      for (const field of ["offsetX", "offsetY", "scale", "rotationDegrees"] as const) expect(actual[field]).toBeCloseTo(expected[field]!, 9);
      expect(actual.crop).toEqual(expected.crop);
    }
    for (const half of halves) for (const frame of half.visualMotion!.keyframes ?? []) {
      expect(frame.at).toBeGreaterThan(0); expect(frame.at).toBeLessThan(1);
    }
  });
  it("retimes intermediate points proportionally without changing source in-point or audio", () => {
    const clip = { ...original, visualMotion: { ...original.visualMotion!, keyframes: [
      { at: .25, value: { offsetX: .5, offsetY: 0, scale: .5, rotationDegrees: 90 } }
    ] } };
    const operations = editTimelineClip(clip, 1, 5, 7, { volume: .5, fadeInSeconds: .1, fadeOutSeconds: .2 });
    const next = operations.flatMap(op => op.type === "addClip" ? [op.clip] : [])[0];
    expect(next.visualMotion).toEqual(clip.visualMotion);
    expect(next).toMatchObject({ sourceInSeconds: 5, sourceOutSeconds: 7, volume: .5, fadeInSeconds: .1, fadeOutSeconds: .2 });
    expect(timelineVisualTransformAt(next, 1.5)).toMatchObject({ scale: .5, rotationDegrees: 90 });
  });
});
