import { describe, expect, it } from 'vitest';
import { buildSceneRenderEvidence, scenePlanFingerprint } from '../canvas/scene/renderEvidence';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';

function box(type: string, ...content: Buffer[]): Buffer {
  const bytes = Buffer.concat(content), header = Buffer.alloc(8);
  header.writeUInt32BE(bytes.length + 8); header.write(type, 4);
  return Buffer.concat([header, bytes]);
}
/** Minimal container fixture, not a decodable movie or visual-quality proof. */
function mp4(width = 1280, height = 720, frames = 96): Buffer {
  const tkhd = Buffer.alloc(84); tkhd.writeUInt32BE(width * 65536, 76); tkhd.writeUInt32BE(height * 65536, 80);
  const mdhd = Buffer.alloc(24); mdhd.writeUInt32BE(24, 12); mdhd.writeUInt32BE(frames, 16);
  const hdlr = Buffer.alloc(20); hdlr.write('vide', 8);
  const stts = Buffer.alloc(16); stts.writeUInt32BE(1, 4); stts.writeUInt32BE(frames, 8); stts.writeUInt32BE(1, 12);
  const stsd = box('stsd', Buffer.alloc(8), box('avc1', Buffer.alloc(78)));
  return Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('mdat', Buffer.from([1])),
    box('moov', box('trak', box('tkhd', tkhd), box('mdia', box('mdhd', mdhd), box('hdlr', hdlr), box('minf', box('stbl', stsd, box('stts', stts))))))]);
}
const plan = () => webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'ball', shape: 'sphere' }] });
const input = () => ({ renderId: 'render', projectId: 'project', nodeId: 'node', createdAt: '2026-12-01T00:00:00Z', plan: plan() });

describe('scene render evidence', () => {
  it('binds technical evidence to the actual bytes and validated scene without asserting visual acceptance', () => {
    const result = buildSceneRenderEvidence(input(), mp4());
    expect(result).toMatchObject({ version: 1, projectId: 'project', nodeId: 'node', technicalValidation: 'passed', validationScope: 'container_metadata', decoding: 'not_performed', visualReview: 'not_performed', output: { width: 1280, height: 720, durationSeconds: 4, frameCount: 96, codec: 'avc1' } });
    expect(result.sceneHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.output.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it('uses stable scene hashes, while changes invalidate the old evidence', () => {
    expect(scenePlanFingerprint(plan())).toBe(scenePlanFingerprint({ objects: plan().objects, version: 1 }));
    expect(scenePlanFingerprint(plan())).not.toBe(scenePlanFingerprint({ ...plan(), background: '#000000' }));
  });
  it('rejects corrupt media and mismatched dimensions or duration', () => {
    expect(() => buildSceneRenderEvidence(input(), Buffer.alloc(256))).toThrow('MP4');
    expect(() => buildSceneRenderEvidence(input(), mp4(1920, 1080))).toThrow('不匹配');
    expect(() => buildSceneRenderEvidence(input(), mp4(1280, 720, 48))).toThrow('不匹配');
  });
  it('validates portrait and square output declarations', () => {
    expect(buildSceneRenderEvidence({ ...input(), plan: { ...plan(), output: { resolution: '720p', aspectRatio: '9:16' } } }, mp4(720, 1280)).output.width).toBe(720);
    expect(buildSceneRenderEvidence({ ...input(), plan: { ...plan(), output: { resolution: '720p', aspectRatio: '1:1' } } }, mp4(720, 720)).output.width).toBe(720);
  });
});
