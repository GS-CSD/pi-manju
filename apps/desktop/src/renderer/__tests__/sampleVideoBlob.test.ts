import { afterEach, expect, it, vi } from 'vitest';
import { Blob } from 'node:buffer';
import { sampleVideoBlob, sampleVideoFrames } from '../videoStudio/sampleVideoFrames';
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const mp4 = () => new Blob([new Uint8Array([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109])], { type: 'video/mp4' }) as unknown as globalThis.Blob;
function mockVideo({ duration = 8, stall = false, dataUrl = 'data:image/jpeg;base64,AAAA' } = {}) {
  const video = document.createElement('video');
  Object.defineProperties(video, { duration: { value: duration }, videoWidth: { value: 1920 }, videoHeight: { value: 1080 },
    src: { set() { if (!stall) queueMicrotask(() => video.dispatchEvent(new Event('loadedmetadata'))); } },
    currentTime: { set() { queueMicrotask(() => video.dispatchEvent(new Event('seeked'))); } } });
  vi.spyOn(video, 'load').mockImplementation(() => {});
  const drawImage = vi.fn();
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag === 'video') return video;
    const element = create(tag);
    if (tag === 'canvas') {
      Object.defineProperty(element, 'getContext', { value: () => ({ drawImage }) });
      Object.defineProperty(element, 'toDataURL', { value: () => dataUrl });
    }
    return element;
  }) as typeof document.createElement);
  const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: revoke });
  return { video, drawImage, revoke };
}
it('decodes and seeks three actual frames, returning dimensions and cleaning up', async () => {
  const { video, drawImage, revoke } = mockVideo();
  const result = await sampleVideoBlob(mp4(), new AbortController().signal);
  expect(result).toMatchObject({ durationSeconds: 8, width: 1920, height: 1080 });
  expect(result.frames.map(frame => frame.seconds)).toEqual([0.5, 4, 7.5]);
  expect(drawImage).toHaveBeenCalledTimes(3);
  expect(video.load).toHaveBeenCalled(); expect(revoke).toHaveBeenCalledWith('blob:test');
});
it('rejects actual durations exceeding the cap and oversized encoded frames with cleanup', async () => {
  const { revoke } = mockVideo({ duration: 601 });
  await expect(sampleVideoBlob(mp4(), new AbortController().signal)).rejects.toThrow('600');
  expect(revoke).toHaveBeenCalled();
});
it('times out stalled decoding and revokes its object URL', async () => {
  vi.useFakeTimers();
  const { revoke } = mockVideo({ stall: true });
  const outcome = sampleVideoBlob(mp4(), new AbortController().signal).catch(error => error);
  await vi.advanceTimersByTimeAsync(15_001);
  expect(await outcome).toBeInstanceOf(Error); expect(revoke).toHaveBeenCalled();
});
it('rejects oversized JPEG data and keeps old local-only contract', async () => {
  const { revoke } = mockVideo({ dataUrl: `data:image/jpeg;base64,${'A'.repeat(420_000)}` });
  await expect(sampleVideoBlob(mp4(), new AbortController().signal)).rejects.toThrow('关键帧');
  expect(revoke).toHaveBeenCalled();
  await expect(sampleVideoFrames('https://example.com/movie.mp4', 3, new AbortController().signal)).rejects.toThrow('本地');
});
it('aborts stalled decoding and cleans up', async () => {
  const { video, revoke } = mockVideo({ stall: true });
  const controller = new AbortController();
  const promise = sampleVideoBlob(mp4(), controller.signal);
  // Wait until the blob header has been read and the video has been attached.
  await vi.waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
  controller.abort();
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  expect(video.load).toHaveBeenCalled(); expect(revoke).toHaveBeenCalled();
});
