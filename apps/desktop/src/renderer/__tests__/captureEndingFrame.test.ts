import { describe, expect, it } from "vitest";
import { endingFrameTime } from "../videoStudio/captureEndingFrame";

describe("ending-frame timestamp", () => {
  it("samples just before the actual end and rejects invalid durations", () => {
    expect(endingFrameTime(5)).toBeCloseTo(5 - 1 / 60);
    expect(endingFrameTime(.04)).toBeCloseTo(.03);
    expect(() => endingFrameTime(0)).toThrow();
    expect(() => endingFrameTime(601)).toThrow();
  });
});
