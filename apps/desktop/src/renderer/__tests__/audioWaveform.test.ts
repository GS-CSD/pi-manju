import { describe, expect, it, vi } from "vitest";
import { createAudioWaveformCache, extractAudioPeaks, waveformPath } from "../videoStudio/editing/audioWaveform";
import type { StudioAsset, TimelineClip } from "@jarvis/runtime/videoStudio/browser";
const asset: StudioAsset = { id: "a", name: "Voice", kind: "audio", uri: "https://example.test/voice.wav", createdAt: "2026-09-08T00:00:00.000Z", provenance: { source: "upload", parentAssetIds: [] } };
const clip: TimelineClip = { id: "c", assetId: "a", trackId: "a", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 1 };
const buffer = (channels: number[][], duration = 1) => ({ duration, length: channels[0].length, numberOfChannels: channels.length, getChannelData: (channel: number) => new Float32Array(channels[channel]) });
const peaks = extractAudioPeaks(buffer([[0, 0, 1, -1]]));
describe("real audio waveform reduction", () => {
  it("preserves silence and never cancels opposite-phase channels", () => {
    const p = extractAudioPeaks(buffer([[0, 0, .5, -.5], [0, 0, -.5, .5]]));
    expect([...p.minima]).toEqual([0, 0, -.5, -.5]); expect([...p.maxima]).toEqual([0, 0, .5, .5]);
  });
  it("bounds peak storage at 100 bins/sec and covers the last sample", () => {
    const data = Array(8000).fill(0); data[7999] = .75;
    const p = extractAudioPeaks(buffer([data])); expect(p.maxima).toHaveLength(100); expect(p.maxima[99]).toBe(.75);
  });
  it("rejects corrupt, overlong and unsupported multichannel decodes", () => {
    expect(() => extractAudioPeaks(buffer([[0]], 301))).toThrow("5 分钟");
    expect(() => extractAudioPeaks(buffer([[NaN]]))).toThrow("无效采样");
    expect(() => extractAudioPeaks(buffer(Array(9).fill([0])))).toThrow("声道");
  });
  it("renders only the selected source interval, not a stretched full-source shape", () => {
    expect(waveformPath(peaks, { ...clip, sourceOutSeconds: .5 }, 4)).toBe("M1.00,7.00V7.00 M3.00,7.00V7.00");
    expect(waveformPath(peaks, { ...clip, sourceInSeconds: .5 }, 4)).toBe("M1.00,0.00V7.00 M3.00,7.00V14.00");
    expect(() => waveformPath(peaks, { ...clip, sourceOutSeconds: 2 }, 4)).toThrow("解码时长");
  });
  it("reflects clip gain/fades and bounds drawing complexity", () => {
    expect(waveformPath(peaks, { ...clip, volume: 0 }, 4)).toBe("M1.00,7.00V7.00 M3.00,7.00V7.00");
    expect(waveformPath(peaks, { ...clip, sourceInSeconds: .5, volume: .5 }, 4)).toContain("3.50");
    expect(waveformPath(peaks, { ...clip, fadeOutSeconds: 1 }, 8)).not.toBe(waveformPath(peaks, clip, 8));
    expect(waveformPath(peaks, clip, 100000).split("M")).toHaveLength(1001);
  });
});
describe("bounded waveform cache", () => {
  it("deduplicates shared assets, keeps remaining subscribers and caches completed peaks", async () => {
    let resolve!: (p: typeof peaks) => void;
    const loader = vi.fn((_projectId: string, _asset: StudioAsset, _signal: AbortSignal) => new Promise<typeof peaks>(done => { resolve = done; })); const cache = createAudioWaveformCache(loader);
    const one = cache.acquire("p", asset), two = cache.acquire("p", asset); await Promise.resolve();
    one.release(); expect(loader).toHaveBeenCalledTimes(1); expect(loader.mock.calls[0][2].aborted).toBe(false);
    resolve(peaks); expect(await two.promise).toBe(peaks); two.release();
    expect(await cache.acquire("p", asset).promise).toBe(peaks); expect(loader).toHaveBeenCalledTimes(1);
  });
  it("serializes decodes and aborts an unobserved request", async () => {
    let finish!: (p: typeof peaks) => void;
    const loader = vi.fn((_projectId: string, _asset: StudioAsset, _signal: AbortSignal) => new Promise<typeof peaks>(done => { finish = done; })); const cache = createAudioWaveformCache(loader);
    const one = cache.acquire("p", asset); await Promise.resolve();
    const two = cache.acquire("p", { ...asset, id: "b" }); const cancelled = two.promise.catch(error => error);
    two.release(); one.release(); expect(loader.mock.calls[0][2].aborted).toBe(true);
    finish(peaks); await one.promise; await cancelled; expect(loader).toHaveBeenCalledTimes(1);
  });
  it("invalidates changed source/project identities and evicts least-recently-used peaks", async () => {
    const loader = vi.fn(async () => peaks); const cache = createAudioWaveformCache(loader);
    for (let i = 0; i < 17; i++) { const lease = cache.acquire("p", { ...asset, id: String(i) }); await lease.promise; lease.release(); }
    await cache.acquire("p", { ...asset, id: "0" }).promise; expect(loader).toHaveBeenCalledTimes(18);
    await cache.acquire("other", asset).promise; await cache.acquire("other", { ...asset, uri: "https://example.test/new.wav" }).promise;
    expect(loader).toHaveBeenCalledTimes(20);
  });
  it("limits pending work and does not cache failures", async () => {
    const cache = createAudioWaveformCache(async () => { throw new Error("decode failed"); });
    const requests = Array.from({ length: 16 }, (_, index) => cache.acquire("p", { ...asset, id: String(index) }));
    const results = requests.map(item => item.promise.catch(error => error.message));
    await expect(cache.acquire("p", { ...asset, id: "overflow" }).promise).rejects.toThrow("队列已满");
    expect(await Promise.all(results)).toEqual(Array(16).fill("decode failed")); await Promise.resolve();
    await expect(cache.acquire("p", asset).promise).rejects.toThrow("decode failed");
  });
});
