import { describe, expect, it } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { validateBrowserExport, validateRecordedTimelineVideo } from "../videoStudio/editing/exportTimelineMp4";
function fixture() {
  const p = createEmptyVideoProject({ id: "p", title: "Export", prompt: "test", initialRevisionId: "r", createdAt: "2026-09-08T00:00:00.000Z" });
  p.assetIndex.image = { id: "image", name: "Image", kind: "image", uri: "blob:media", createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  p.timeline.tracks = [{ id: "v", title: "Video", kind: "video", exclusive: true }];
  p.timeline.clips = [{ id: "c", assetId: "image", trackId: "v", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2 }]; return p;
}
describe("browser MP4 export contract", () => {
  it("rejects truncated and overlong encoded files, with bounded frame-time tolerance", () => {
    const settings = fixture().renderSettings;
    for (const duration of [.83, 4.7, 5.3, 0, Infinity, NaN]) expect(() => validateRecordedTimelineVideo({ videoWidth: settings.width, videoHeight: settings.height, duration }, settings, 5)).toThrow();
    for (const duration of [4.9, 5, 5.1]) expect(() => validateRecordedTimelineVideo({ videoWidth: settings.width, videoHeight: settings.height, duration }, settings, 5)).not.toThrow();
    expect(() => validateRecordedTimelineVideo({ videoWidth: 0, videoHeight: 0, duration: 5 }, settings, 5)).toThrow(/视频画面/);
  });
  it("uses real ranges, including initial gaps", () => { const p = fixture(); p.timeline.clips[0].startSeconds = 1; expect(validateBrowserExport(p)).toBe(3); });
  it("rejects empty timelines and long exports", () => { const p = fixture(); p.timeline.clips = []; expect(() => validateBrowserExport(p)).toThrow("120"); p.timeline.clips = fixture().timeline.clips; p.timeline.clips[0].sourceOutSeconds = 121; expect(() => validateBrowserExport(p)).toThrow("120"); });
  it("rejects unsupported resolution and transitions instead of silently dropping them", () => {
    const p = fixture(); p.renderSettings.width = 3840; expect(() => validateBrowserExport(p)).toThrow("1080p");
    p.renderSettings.width = 1920; p.timeline.clips[0].transition = { type: "dissolve", durationSeconds: 0.5 }; expect(() => validateBrowserExport(p)).toThrow("转场");
  });
  it("rejects missing assets before any rendering", () => { const p = fixture(); p.assetIndex = {}; expect(() => validateBrowserExport(p)).toThrow("时间线无效"); });
});
