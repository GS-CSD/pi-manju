import { afterEach, describe, expect, it, vi } from "vitest";
import { applyProjectPatch, createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { appendTimelineAsset, readTimelineMediaDuration } from "../videoStudio/editing/timelineInsert";

function project() {
  const p = createEmptyVideoProject({ id: "insert", title: "Insert", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" });
  for (const kind of ["image", "video", "audio"] as const) p.assetIndex[kind] = { id: kind, name: kind, kind, uri: `https://example.test/${kind}`, durationSeconds: kind === "image" ? undefined : 5, createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  return p;
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
describe("append timeline assets", () => {
  it("creates a first track and real image clip without modifying assets", () => {
    const p = project(); const ops = appendTimelineAsset(p, "image", "video", "", 3, "c", "v");
    const next = applyProjectPatch(p, { baseRevision: "r", operations: ops }, new Map(), { revisionId: "r2", now: p.createdAt }).project;
    expect(next.timeline.tracks[0]).toMatchObject({ id: "v", kind: "video" });
    expect(next.timeline.clips[0]).toMatchObject({ assetId: "image", sourceOutSeconds: 3 });
    expect(next.assetIndex).toEqual(p.assetIndex); expect(p.timeline.clips).toHaveLength(0);
  });
  it("appends to selected track end, not another track or the global duration", () => {
    const p = project();
    p.timeline.tracks = [{ id: "v", kind: "video", title: "Video", exclusive: true }, { id: "a", kind: "voice", title: "Voice", exclusive: true }];
    p.timeline.clips = [{ id: "old", trackId: "v", assetId: "video", startSeconds: 0.1, sourceInSeconds: 1.12, sourceOutSeconds: 3.24 }, { id: "voice", trackId: "a", assetId: "audio", startSeconds: 10, sourceInSeconds: 0, sourceOutSeconds: 5 }];
    const ops = appendTimelineAsset(p, "image", "video", "v", 3, "new", "unused");
    const next = applyProjectPatch(p, { baseRevision: "r", operations: ops }, new Map(), { revisionId: "r2", now: p.createdAt }).project;
    expect(ops).toHaveLength(1); expect(next.timeline.clips[2].startSeconds).toBe(0.1 + (3.24 - 1.12));
  });
  it("supports distinct voice and music tracks", () => {
    expect(appendTimelineAsset(project(), "audio", "music", "", 5, "c", "m")[0]).toMatchObject({ track: { kind: "music" } });
    expect(appendTimelineAsset(project(), "audio", "voice", "", 5, "c", "a")[0]).toMatchObject({ track: { kind: "voice" } });
  });
  it("rejects missing assets, unsupported durations, mismatches and known source bounds", () => {
    for (const duration of [0, -1, NaN, Infinity]) expect(() => appendTimelineAsset(project(), "image", "video", "", duration, "c", "v")).toThrow();
    expect(() => appendTimelineAsset(project(), "missing", "video", "", 3, "c", "v")).toThrow("请选择");
    expect(() => appendTimelineAsset(project(), "audio", "video", "", 3, "c", "v")).toThrow("不匹配");
    expect(() => appendTimelineAsset(project(), "video", "video", "", 6, "c", "v")).toThrow("总时长");
    expect(() => appendTimelineAsset(project(), "image", "video", "gone", 3, "c", "v")).toThrow("已变化");
  });
});
describe("media duration probe", () => {
  function start() {
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    const create = vi.spyOn(document, "createElement");
    const controller = new AbortController();
    const promise = readTimelineMediaDuration("blob:test", "audio", controller.signal);
    const media = create.mock.results[0].value as HTMLAudioElement;
    return { promise, media, controller };
  }
  it("reads real metadata and releases the media URL", async () => {
    const { promise, media } = start(); Object.defineProperty(media, "duration", { value: 6.25 });
    media.dispatchEvent(new Event("loadedmetadata")); expect(await promise).toBe(6.25);
    expect(media.hasAttribute("src")).toBe(false); expect(media.onloadedmetadata).toBeNull();
  });
  it.each([Infinity, NaN, 0])("rejects unusable duration %s", async duration => {
    const { promise, media } = start(); Object.defineProperty(media, "duration", { value: duration });
    const check = expect(promise).rejects.toThrow("有限时长"); media.dispatchEvent(new Event("loadedmetadata")); await check;
  });
  it("handles decode errors without exposing the URL", async () => {
    const { promise, media } = start(); const check = expect(promise).rejects.toThrow("无法读取");
    media.dispatchEvent(new Event("error")); await check; expect(media.hasAttribute("src")).toBe(false);
  });
  it("cancels and times out with cleanup", async () => {
    vi.useFakeTimers();
    const first = start(); const aborted = expect(first.promise).rejects.toMatchObject({ name: "AbortError" });
    first.controller.abort(); await aborted; expect(vi.getTimerCount()).toBe(0);
    const second = start(); const timeout = expect(second.promise).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(10_000); await timeout; expect(vi.getTimerCount()).toBe(0);
  });
});
