import "@testing-library/jest-dom/vitest";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudioAudioWaveform } from "../videoStudio/editing/StudioAudioWaveform";
import { audioWaveformCache } from "../videoStudio/editing/audioWaveform";
vi.mock("../videoStudio/editing/audioWaveform", async importOriginal => ({ ...await importOriginal<object>(), audioWaveformCache: { acquire: vi.fn() } }));
const asset = { id: "a", kind: "audio" as const, name: "voice", uri: "https://example.test/voice.wav", createdAt: "2026-09-08T00:00:00.000Z", provenance: { source: "upload" as const, parentAssetIds: [] } };
const clip = { id: "c", assetId: "a", trackId: "a", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 1 };
const peaks = { duration: 1, minima: new Float32Array([-.5, -.2]), maxima: new Float32Array([.5, .2]) };
afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); });
describe("waveform display lifecycle", () => {
  it("renders real peaks, follows gain/mute state without reloading and releases on unmount", async () => {
    const release = vi.fn(); vi.mocked(audioWaveformCache.acquire).mockReturnValue({ promise: Promise.resolve(peaks), release });
    const view = render(<StudioAudioWaveform projectId="p" asset={asset} clip={clip} width={42} audible />);
    expect(view.container.querySelector('[data-waveform-state="loading"]')).not.toBeNull();
    await act(async () => {}); const initial = view.container.querySelector("path")!.getAttribute("d");
    view.rerender(<StudioAudioWaveform projectId="p" asset={asset} clip={{ ...clip, volume: 0 }} width={42} audible={false} />);
    expect(view.container.querySelector("path")!.getAttribute("d")).not.toBe(initial);
    expect(view.container.querySelector("svg")).toHaveClass("is-muted"); expect(audioWaveformCache.acquire).toHaveBeenCalledTimes(1);
    view.unmount(); expect(release).toHaveBeenCalledOnce();
  });
  it("does not show an obsolete source's late result", async () => {
    let finish!: (value: typeof peaks) => void;
    const release = vi.fn(); vi.mocked(audioWaveformCache.acquire).mockReturnValueOnce({ promise: new Promise(resolve => { finish = resolve; }), release })
      .mockReturnValueOnce({ promise: Promise.reject(new Error("新素材无法读取")), release: vi.fn() });
    const view = render(<StudioAudioWaveform projectId="p" asset={asset} clip={clip} width={42} audible />);
    view.rerender(<StudioAudioWaveform projectId="p" asset={{ ...asset, uri: "https://example.test/new.wav" }} clip={clip} width={42} audible />);
    await act(async () => { finish(peaks); });
    expect(release).toHaveBeenCalledOnce(); expect(view.container.querySelector("svg")).toBeNull();
    expect(view.container.querySelector('[data-waveform-state="error"]')).toHaveAttribute("title", "新素材无法读取");
  });
  it("reports unsupported source ranges rather than drawing guessed content", async () => {
    vi.mocked(audioWaveformCache.acquire).mockReturnValue({ promise: Promise.resolve(peaks), release: vi.fn() });
    const view = render(<StudioAudioWaveform projectId="p" asset={asset} clip={{ ...clip, sourceOutSeconds: 2 }} width={42} audible />);
    await act(async () => {}); expect(view.container.querySelector("svg")).toBeNull();
    expect(view.container.querySelector('[data-waveform-state="error"]')).toHaveAttribute("title", "片段范围超过实际解码时长。");
  });
  it("bounds the loading indicator and ignores a decoder that finishes after timeout", async () => {
    vi.useFakeTimers(); let finish!: (value: typeof peaks) => void; const release = vi.fn();
    vi.mocked(audioWaveformCache.acquire).mockReturnValue({ promise: new Promise(resolve => { finish = resolve; }), release });
    const view = render(<StudioAudioWaveform projectId="p" asset={asset} clip={clip} width={42} audible />);
    await act(async () => { vi.advanceTimersByTime(45000); finish(peaks); });
    expect(view.container.querySelector('[data-waveform-state="error"]')).not.toBeNull(); expect(release).toHaveBeenCalledOnce();
  });
});
