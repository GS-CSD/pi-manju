import { afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { Blob } from 'node:buffer';
import { captureMediaEvidence } from '../videoStudio/mediaEvidence';
import { sampleVideoBlob } from '../videoStudio/sampleVideoFrames';
vi.mock('../videoStudio/sampleVideoFrames', () => ({ MAX_VIDEO_EVIDENCE_BYTES: 128 * 1024 * 1024, sampleVideoBlob: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });
it('hashes the entire same blob that is sampled and preserves actual metadata', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const blob = new Blob(['actual bytes'], { type: 'video/mp4' });
  const signal = new AbortController().signal;
  const frames = [{ seconds: 1, mimeType: 'image/jpeg' as const, dataUrl: 'data:image/jpeg;base64,AAAA' }];
  vi.mocked(sampleVideoBlob).mockResolvedValue({ frames, durationSeconds: 4, width: 1280, height: 720 });
  const result = await captureMediaEvidence(blob as unknown as globalThis.Blob, signal, 'final_video');
  expect(sampleVideoBlob).toHaveBeenCalledWith(blob, signal);
  const digest = await webcrypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  expect(result).toEqual({ frames, media: { kind: 'final_video', sha256: Buffer.from(digest).toString('hex'), bytes: blob.size, durationSeconds: 4, width: 1280, height: 720 } });
});
it('rejects oversized blobs before hashing or sampling and honors abort', async () => {
  await expect(captureMediaEvidence({ size: 128 * 1024 * 1024 + 1 } as globalThis.Blob, new AbortController().signal, 'code_video')).rejects.toThrow('128 MiB');
  const controller = new AbortController(); controller.abort();
  await expect(captureMediaEvidence(new Blob(['x']) as unknown as globalThis.Blob, controller.signal, 'code_video')).rejects.toThrow();
  expect(sampleVideoBlob).not.toHaveBeenCalled();
});
it('does not publish evidence if aborted while sampling', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const controller = new AbortController();
  vi.mocked(sampleVideoBlob).mockImplementation(async () => { controller.abort(); return { frames: [], durationSeconds: 1, width: 1, height: 1 }; });
  await expect(captureMediaEvidence(new Blob(['x']) as unknown as globalThis.Blob, controller.signal, 'code_video')).rejects.toThrow();
});
