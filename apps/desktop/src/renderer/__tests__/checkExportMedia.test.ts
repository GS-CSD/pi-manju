import { describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { checkExportMedia } from "../videoStudio/editing/checkExportMedia";
function fixture() {
  const p = createEmptyVideoProject({ id: "p", title: "Test", prompt: "Test", createdAt: "2026-10-30T00:00:00Z", initialRevisionId: "r" });
  p.timeline.tracks = [{ id: "v", title: "Video", kind: "video", exclusive: true }, { id: "a", title: "Audio", kind: "voice", exclusive: false }];
  for (const id of ["v1", "v2", "audio"]) p.assetIndex[id] = { id, name: id, kind: id === "audio" ? "audio" : "video", uri: `https://example.invalid/${id}.mp4`, createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  p.timeline.clips = [{ id: "1", assetId: "v1", trackId: "v", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 1 }, { id: "2", assetId: "v2", trackId: "v", startSeconds: 1, sourceInSeconds: 0, sourceOutSeconds: 1 }, { id: "3", assetId: "v1", trackId: "v", startSeconds: 2, sourceInSeconds: 0, sourceOutSeconds: 1 }, { id: "4", assetId: "audio", trackId: "a", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 1 }]; return p;
}
describe("export media consolidated read-only checks", () => {
  it("reports every unreadable asset instead of stopping at the first; never mutates project", async () => {
    const p = fixture(), before = JSON.stringify(p); const read = vi.fn(async (_project, asset) => { if (asset.id !== "audio") throw Error("expired"); return new Blob(["audio"]); });
    const probe = vi.fn(async () => 2); const report = await checkExportMedia(p, new AbortController().signal, vi.fn(), { read, probe });
    expect(report.checked).toBe(3); expect(report.issues.map(x => x.assetId)).toEqual(["v1", "v2"]); expect(read).toHaveBeenCalledTimes(3); expect(probe).toHaveBeenCalledTimes(1); expect(JSON.stringify(p)).toBe(before);
  });
  it("checks ranges and skips muted audio just like export", async () => {
    const p = fixture(); p.timeline.tracks[1].muted = true; const read = vi.fn(async () => new Blob(["video"]));
    const report = await checkExportMedia(p, new AbortController().signal, vi.fn(), { read, probe: async () => .5 });
    expect(read).toHaveBeenCalledTimes(2); expect(report.total).toBe(2); expect(report.issues).toHaveLength(2);
  });
  it("keeps bounded MP3 tail tolerance and propagates cancellation, not a false pass", async () => {
    const p = fixture(); p.assetIndex.audio.mimeType = "audio/mpeg"; const controller = new AbortController();
    const read = vi.fn(async () => new Blob(["data"]));
    const report = await checkExportMedia(p, controller.signal, vi.fn(), { read, probe: async asset => asset.id === "audio" ? .95 : 2 }); expect(report.issues).toHaveLength(0);
    await expect(checkExportMedia(p, controller.signal, vi.fn(), { read: async () => { controller.abort(); return new Blob(["x"]); }, probe: async () => 2 })).rejects.toMatchObject({ name: "AbortError" });
  });
});
