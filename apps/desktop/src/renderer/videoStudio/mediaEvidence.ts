import type { MediaEvidenceMetadata } from '../../canvas/scene/sceneReviewTypes';
import { MAX_VIDEO_EVIDENCE_BYTES, sampleVideoBlob, type SampledVideoFrame } from './sampleVideoFrames';

/** Bind evidence to the very same immutable bytes used for browser decoding. */
export async function captureMediaEvidence(blob: Blob, signal: AbortSignal, kind: 'code_video' | 'final_video'): Promise<{
  media: MediaEvidenceMetadata; frames: SampledVideoFrame[];
}> {
  signal.throwIfAborted();
  if (!blob.size || blob.size > MAX_VIDEO_EVIDENCE_BYTES) throw new Error('仅支持不超过 128 MiB 的 MP4 视频。');
  const bytes = await blob.arrayBuffer();
  signal.throwIfAborted();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  signal.throwIfAborted();
  const { frames, ...dimensions } = await sampleVideoBlob(blob, signal);
  signal.throwIfAborted();
  return { media: { kind, sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''), bytes: blob.size, ...dimensions }, frames };
}
