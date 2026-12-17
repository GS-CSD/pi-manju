import { describe, expect, it } from "vitest";
import { isLocalStudioMediaUri } from "../videoStudio/previewMediaUri";
import { validateTimelineMediaRange } from "../videoStudio/editing/exportTimelineMp4";
const clip = { id: "c", assetId: "a", trackId: "v", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 1.22 };
describe("original MP3 recovery and bounded codec padding", () => {
  it("allows only constrained local recovery MP3 paths", () => {
    expect(isLocalStudioMediaUri("./recovered-media/project_1/job_1/output_1.mp3")).toBe(true);
    for (const uri of ["./recovered-media/../private/a.mp3", "//evil.example/a.mp3", "./recovered-media/p/j/a.svg", "../private.mp3", "./recovered-media/p/j/a.mp3?x=1"]) expect(isLocalStudioMediaUri(uri)).toBe(false);
  });
  it("preserves small MP3 tail gaps without relaxing video or permitting truncation", () => {
    expect(() => validateTimelineMediaRange(clip, 1.184219, true)).not.toThrow(); expect(() => validateTimelineMediaRange(clip, 1.12, true)).not.toThrow();
    expect(() => validateTimelineMediaRange(clip, 1.119, true)).toThrow(); expect(() => validateTimelineMediaRange(clip, 1.184219)).toThrow();
    for (const duration of [0, NaN, Infinity]) expect(() => validateTimelineMediaRange(clip, duration, true)).toThrow();
    expect(() => validateTimelineMediaRange({ ...clip, sourceInSeconds: 1.2 }, 1.184219, true)).toThrow(); expect(clip.sourceOutSeconds).toBe(1.22);
  });
});
