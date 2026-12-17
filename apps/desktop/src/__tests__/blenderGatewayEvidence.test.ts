import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createSceneReviewEvidenceStore } from '../canvas/scene/sceneReviewEvidence';
import type { BlenderGatewayFrame } from '../canvas/scene/blenderGatewayTypes';
import { fingerprintGatewaySample } from '../canvas/scene/blenderGatewayObservation';
import { gatewayPngFixture } from './fixtures/gatewayPng';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
function project(): VideoProject {
  const p = createEmptyVideoProject({ id: 'project', title: 'Review', prompt: 'A red ball', initialRevisionId: 'r1', createdAt: '2026-01-01T00:00:00Z' });
  p.graph.nodes.push({ id: 'scene', title: 'Ball', capabilityId: 'model.generate', capabilityVersion: '1',
    position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [{ name: 'Ball', shape: 'sphere' }] } },
    status: 'draft', approval: 'required', outputAssetIds: [] });
  return p;
}
// Signature-only fixtures; persistence does not attest to visual correctness or PNG decoding.
function frame(extra = ''): BlenderGatewayFrame {
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(extra)]);
  return { dataUrl: 'data:image/png;base64,' + bytes.toString('base64'), observation: {
    gatewayId: 'gateway', sessionId: 'session', instanceId: 'instance', stateHash: 'a'.repeat(64),
    imageSha256: createHash('sha256').update(bytes).digest('hex'), capturedAt: '2026-01-01T00:00:00Z',
    sourceBinding: 'external_scene_unverified', view: 'viewport', cameraAndTime: 'not_reported'
  } };
}
const target = { camera: 'Camera', expectedFrame: 42 };
function cameraFrame(camera = target.camera, frameNumber = target.expectedFrame): BlenderGatewayFrame {
  const value = frame();
  const png = gatewayPngFixture(640, 480);
  value.dataUrl = `data:image/png;base64,${png.toString('base64')}`;
  value.observation.imageSha256 = createHash('sha256').update(png).digest('hex');
  Object.assign(value.observation, { view: 'camera', cameraAndTime: 'gateway_reported', sceneFingerprint: null,
    sample: { camera, frame: frameNumber, viewMatrix: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]],
      width: 640, height: 480, previewOnly: true, dofIgnored: true, motionBlurIgnored: true } });
  value.observation.sampleFingerprint = fingerprintGatewaySample(value.observation);
  return value;
}
const scope = (p = project()) => ({ project: p, nodeId: 'scene' });
const capture = (p = project(), requestId = 'capture') => ({ ...scope(p), requestId, confirmedLocalCapture: true as const });
const review = (p: VideoProject, evidenceId: string, requestId = 'review') => ({ ...scope(p), evidenceId, requestId, connectionId: 'vision', modelId: 'model', confirmedImageInput: true as const });
const result = { summary: 'External viewport observations only', issues: [{ seconds: 0, category: 'color', severity: 'low' as const, detail: 'Blue ball', suggestion: 'Check intended color' }] };
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'blender-evidence-')); roots.push(dir);
  return { dir, store: createSceneReviewEvidenceStore(dir) };
}
async function rawRecord(dir: string, evidenceId: string) {
  const path = join(dir, (await readdir(dir))[0], `${evidenceId}.json`);
  return { path, record: JSON.parse(await readFile(path, 'utf8')) };
}

describe('private external Blender gateway evidence', () => {
  it('rejects truncated camera PNG even if its image and sample hashes match', async () => {
    const { store } = await setup(), p = project(), value = cameraFrame();
    const truncated = gatewayPngFixture(640, 480).subarray(0, 24);
    value.dataUrl = `data:image/png;base64,${truncated.toString('base64')}`;
    value.observation.imageSha256 = createHash('sha256').update(truncated).digest('hex');
    value.observation.sampleFingerprint = fingerprintGatewaySample(value.observation);
    await expect(store.recordGateway({ ...capture(p), target }, value)).rejects.toThrow();
    expect(await store.list(scope(p))).toEqual([]);
  });
  it('persists requested camera targets and canonical samples in originals and review children across restart', async () => {
    const { store, dir } = await setup(), p = project(), original = cameraFrame();
    const input = { ...capture(p), target: { ...target } };
    const { evidenceId } = await store.captureGateway(input, async () => {
      input.target.expectedFrame = 99; // Durable intent is the validated pre-capture snapshot.
      return original;
    });
    const restored = createSceneReviewEvidenceStore(dir);
    const run = vi.fn(async analysis => {
      expect(analysis.frames).toEqual([{ seconds: 0, mimeType: 'image/png', dataUrl: original.dataUrl }]);
      expect(analysis.durationSeconds).toBe(0.1);
      expect(analysis.shotPrompt).toContain('frame number 42');
      expect(analysis.shotPrompt).toContain('FPS and scene time in seconds are unknown');
      expect(analysis.shotPrompt).toContain('"viewMatrix":[[1,0,0,0]');
      expect(analysis.shotPrompt).toContain('synthetic API placeholder');
      return result;
    });
    const child = await restored.reviewGateway(review(p, evidenceId), run, async observation => {
      expect(observation).toEqual(original.observation);
    });
    for (const id of [evidenceId, child.evidenceId]) {
      expect((await rawRecord(dir, id)).record).toMatchObject({ requestedTarget: target, observation: original.observation, current: false });
      expect((await createSceneReviewEvidenceStore(dir).get({ ...scope(p), id }))?.record.current).toBe(false);
    }
  });

  it('validates strict capture input and target before claims or callbacks, and rejects unrequested/mismatched camera samples', async () => {
    const { store, dir } = await setup(), p = project(), callback = vi.fn(async () => cameraFrame());
    for (const invalid of [{ camera: '', expectedFrame: 42 }, { ...target, expectedFrame: 1.5 }, { ...target, seek: true }]) {
      await expect(store.captureGateway({ ...capture(p), target: invalid }, callback)).rejects.toThrow();
    }
    await expect(store.captureGateway({ ...capture(p), frames: [] } as ReturnType<typeof capture>, callback)).rejects.toThrow();
    expect(callback).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual([]);
    await store.captureGateway({ ...capture(p), target }, callback); // Invalid requests did not consume identity.
    for (const [requestId, requestedTarget, value] of [
      ['no-target', undefined, cameraFrame()], ['wrong-camera', target, cameraFrame('Other')],
      ['wrong-frame', target, cameraFrame('Camera', 43)], ['viewport', target, frame()]
    ] as const) {
      await expect(store.recordGateway({ ...capture(p, requestId), target: requestedTarget }, value)).rejects.toThrow();
    }
  });

  it('rejects persisted camera frame, matrix, fingerprint and requested-target tampering on read', async () => {
    for (const field of ['frame', 'matrix', 'fingerprint', 'target', 'sceneFingerprint'] as const) {
      const { store, dir } = await setup(), p = project();
      const { evidenceId } = await store.recordGateway({ ...capture(p), target }, cameraFrame());
      const { path, record } = await rawRecord(dir, evidenceId);
      if (field === 'frame') record.observation.sample.frame++;
      if (field === 'matrix') record.observation.sample.viewMatrix[0][0] = 2;
      if (field === 'fingerprint') record.observation.sampleFingerprint = '0'.repeat(64);
      if (field === 'target') record.requestedTarget.expectedFrame++;
      if (field === 'sceneFingerprint') record.observation.sceneFingerprint = 'a'.repeat(64);
      await writeFile(path, JSON.stringify(record));
      const restored = createSceneReviewEvidenceStore(dir), run = vi.fn(), verify = vi.fn();
      expect(await restored.get({ ...scope(p), id: evidenceId })).toBeUndefined();
      await expect(restored.reviewGateway(review(p, evidenceId), run, verify)).rejects.toThrow('stale');
      expect(run).not.toHaveBeenCalled(); expect(verify).not.toHaveBeenCalled();
    }
  });

  it('invalidates identical PNGs with changed state, camera or frame, before or during review', async () => {
    for (const change of ['state', 'camera', 'frame'] as const) {
      for (const during of [false, true]) {
        const { store } = await setup(), p = project();
        const first = await store.recordGateway({ ...capture(p), target }, cameraFrame());
        const replacement = cameraFrame(change === 'camera' ? 'Other' : 'Camera', change === 'frame' ? 43 : 42);
        if (change === 'state') {
          replacement.observation.stateHash = 'b'.repeat(64);
          replacement.observation.sampleFingerprint = fingerprintGatewaySample(replacement.observation);
        }
        const replace = () => store.recordGateway({ ...capture(p, 'replacement'), target: {
          camera: replacement.observation.sample!.camera, expectedFrame: replacement.observation.sample!.frame
        } }, replacement);
        if (!during) await replace();
        const run = vi.fn(async () => { await replace(); return result; });
        await expect(store.reviewGateway(review(p, first.evidenceId), run, async () => {})).rejects.toThrow('stale');
        expect(run).toHaveBeenCalledTimes(during ? 1 : 0);
      }
    }
  });

  it('reserves capture identity before callback, across concurrent calls and restart', async () => {
    const { store, dir } = await setup(), p = project();
    const callback = vi.fn(async () => {
      const folder = join(dir, (await readdir(dir))[0]);
      const claim = (await readdir(folder)).find(name => name.endsWith('.claim'))!;
      expect(await readFile(join(folder, claim), 'utf8')).toMatch(/^[a-f0-9-]{36}$/);
      return frame();
    });
    const pending = store.captureGateway(capture(p), callback);
    const duplicate = vi.fn(async () => frame());
    await expect(store.captureGateway(capture(p), duplicate)).rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    const original = await pending;
    const folder = join(dir, (await readdir(dir))[0]);
    const claim = (await readdir(folder)).find(name => name.endsWith('.claim'))!;
    expect(await readFile(join(folder, claim), 'utf8')).toBe(original.evidenceId);
    await expect(createSceneReviewEvidenceStore(dir).captureGateway(capture(p), duplicate)).rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(duplicate).not.toHaveBeenCalled();
  });

  it('failed capture consumes the identity, while oversized source fails before callback', async () => {
    const { store, dir } = await setup(), p = project();
    const callback = vi.fn(async () => { throw Error('capture failed'); });
    await expect(store.captureGateway(capture(p), callback)).rejects.toThrow('capture failed');
    await expect(createSceneReviewEvidenceStore(dir).captureGateway(capture(p), callback)).rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    expect(callback).toHaveBeenCalledTimes(1);
    const large = project();
    for (let i = 0; i < 12; i++) {
      const assetId = `text${i}`;
      large.assetIndex[assetId] = { id: assetId, name: 'large', kind: 'text', uri: 'inline:text', text: '字'.repeat(190_000), createdAt: large.createdAt, provenance: { source: 'upload', parentAssetIds: [] } };
      large.graph.nodes[0].inputs[assetId] = [{ kind: 'asset', assetId }];
    }
    const unused = vi.fn(async () => frame());
    await expect(store.captureGateway(capture(large, 'large'), unused)).rejects.toMatchObject({ code: 'SCENE_REVIEW_CAPACITY' });
    expect(unused).not.toHaveBeenCalled();
  });

  it('persists cancellation when verification or model abort throws a non-PI error', async () => {
    for (const stage of ['verify-before', 'model', 'verify-after'] as const) {
      const { store } = await setup(), p = project();
      const { evidenceId } = await store.recordGateway(capture(p), frame());
      let checks = 0;
      const abort = () => { store.cancel('review'); throw Object.assign(new Error('aborted fetch'), { name: 'AbortError' }); };
      const verify = async () => { checks++; if ((stage === 'verify-before' && checks === 1) || (stage === 'verify-after' && checks === 2)) abort(); };
      const run = async () => { if (stage === 'model') abort(); return result; };
      await expect(store.reviewGateway(review(p, evidenceId), run, verify)).rejects.toThrow('aborted fetch');
      expect((await store.list(scope(p))).find(row => row.parentEvidenceId === evidenceId)).toMatchObject({ status: 'cancelled', current: false });
    }
  });
  it('persists original and child PNG, goals, metadata and issues; never current even after restart', async () => {
    const { store, dir } = await setup(), p = project(), original = frame();
    const { evidenceId } = await store.recordGateway(capture(p), original);
    original.dataUrl = 'client-mutated';
    const order: string[] = [];
    const verify = vi.fn(async observation => { order.push('verify'); expect(observation).toEqual(frame().observation); observation.stateHash = 'b'.repeat(64); });
    const run = vi.fn(async analysis => {
      order.push('run');
      expect(analysis.frames).toEqual([{ seconds: 0, mimeType: 'image/png', dataUrl: frame().dataUrl }]);
      expect(analysis.durationSeconds).toBe(0.1);
      expect(analysis.shotPrompt).toContain('not scene time');
      expect(analysis.shotPrompt).toContain('synthetic API placeholder');
      expect(analysis.shotPrompt).toContain('A red ball');
      analysis.frames[0].dataUrl = 'model-mutated';
      return result;
    });
    const child = await store.reviewGateway(review(p, evidenceId), run, verify);
    expect(order).toEqual(['verify', 'run', 'verify']);
    expect(child).toEqual({ ...result, evidenceId: expect.any(String) });
    expect(child.evidenceId).not.toBe(evidenceId);
    const restored = createSceneReviewEvidenceStore(dir);
    expect(await restored.list(scope(p))).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: evidenceId, current: false, status: 'completed', acceptance: 'not_assessed', observation: frame().observation }),
      expect.objectContaining({ id: child.evidenceId, parentEvidenceId: evidenceId, current: false, status: 'completed', summary: result.summary, analysis: result })
    ]));
    for (const id of [evidenceId, child.evidenceId]) {
      const { record } = await rawRecord(dir, id);
      expect(record).toMatchObject({ source: 'blender_gateway', provenance: 'gateway_supplied', current: false, context: { goals: { brief: { prompt: 'A red ball' } } }, images: [{ dataUrl: frame().dataUrl }] });
      expect(record.capture).toBeUndefined();
      expect((await restored.get({ ...scope(p), id }))?.images).toEqual([frame().dataUrl]);
    }
    expect((await rawRecord(dir, evidenceId)).record.reply).toBeUndefined();
    await expect(store.reviewGateway(review(p, evidenceId), run, verify)).rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    await expect(store.reviewGateway(review(p, child.evidenceId, 'child'), run, verify)).rejects.toThrow('stale');
  });

  it('rejects changed plan, revision, goals, scope and replacement frames without model or verification', async () => {
    const { store } = await setup(), p = project();
    const { evidenceId } = await store.recordGateway(capture(p), frame());
    const run = vi.fn(), verify = vi.fn();
    const changes = [
      (p: VideoProject) => { p.headRevision = 'r2'; },
      (p: VideoProject) => { p.brief.prompt = 'Different source goal'; },
      (p: VideoProject) => { p.graph.nodes[0].params.modelingPlan = { version: 1, objects: [] }; },
      (p: VideoProject) => { p.graph.nodes[0].params.prompt = 'New node goal'; },
      (p: VideoProject) => { p.id = 'other-project'; }
    ];
    for (const change of changes) {
      const changed = structuredClone(p); change(changed);
      await expect(store.reviewGateway(review(changed, evidenceId), run, verify)).rejects.toThrow('stale');
    }
    p.graph.nodes.push({ ...p.graph.nodes[0], id: 'other' });
    await expect(store.reviewGateway({ ...review(p, evidenceId), nodeId: 'other' }, run, verify)).rejects.toThrow('stale');
    await expect(store.reviewGateway({ ...review(p, evidenceId), frames: [frame()] } as ReturnType<typeof review>, run, verify)).rejects.toThrow();
    await expect(store.reviewGateway({ ...review(p, evidenceId), target } as ReturnType<typeof review>, run, verify)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled(); expect(verify).not.toHaveBeenCalled();
  });

  it('rejects inconsistent metadata, oversized PNG, non-PNG and corrupted persisted observation', async () => {
    const { store, dir } = await setup(), p = project();
    const wrong = frame(); wrong.observation.imageSha256 = '0'.repeat(64);
    await expect(store.recordGateway(capture(p, 'wrong-hash'), wrong)).rejects.toThrow();
    await expect(store.recordGateway(capture(p, 'wrong-type'), { ...frame(), dataUrl: 'data:image/jpeg;base64,/9j/' })).rejects.toThrow();
    await expect(store.recordGateway(capture(p, 'oversized'), frame('a'.repeat(420_000)))).rejects.toThrow();
    const { evidenceId } = await store.recordGateway(capture(p), frame());
    const { path, record } = await rawRecord(dir, evidenceId);
    record.observation.imageSha256 = '0'.repeat(64);
    await writeFile(path, JSON.stringify(record));
    const run = vi.fn(), verify = vi.fn();
    await expect(store.reviewGateway(review(p, evidenceId), run, verify)).rejects.toThrow();
    expect(run).not.toHaveBeenCalled(); expect(verify).not.toHaveBeenCalled();
    expect(await store.get({ ...scope(p), id: evidenceId })).toBeUndefined();
  });

  it('rejects newer different original image before model, but permits newer identical image', async () => {
    const { store } = await setup(), p = project();
    const first = await store.recordGateway(capture(p), frame());
    await store.recordGateway(capture(p, 'same'), frame());
    await store.reviewGateway(review(p, first.evidenceId), async () => result, async () => {});
    await store.recordGateway(capture(p, 'changed'), frame('changed'));
    const run = vi.fn(), verify = vi.fn();
    await expect(store.reviewGateway(review(p, first.evidenceId, 'stale'), run, verify)).rejects.toThrow('stale');
    expect(run).not.toHaveBeenCalled(); expect(verify).not.toHaveBeenCalled();
  });

  it('requires external verification before and after run, rejecting changed state or source', async () => {
    for (const when of ['before', 'after', 'image', 'goals'] as const) {
      const { store } = await setup(), p = project();
      const { evidenceId } = await store.recordGateway(capture(p), frame());
      let checks = 0;
      const verify = vi.fn(async () => {
        checks++;
        if ((when === 'before' && checks === 1) || (when === 'after' && checks === 2)) throw Error('Gateway state changed');
      });
      const run = vi.fn(async () => {
        if (when === 'image') await store.recordGateway(capture(p, 'new-image'), frame('changed'));
        if (when === 'goals') p.brief.prompt = 'changed during model';
        return result;
      });
      await expect(store.reviewGateway(review(p, evidenceId), run, verify)).rejects.toThrow(/changed|stale/);
      expect(run).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
      const rows = await store.list(scope(p));
      expect(rows.find(row => row.parentEvidenceId === evidenceId)).toMatchObject({ status: 'failed', current: false });
    }
  });

  it('registers cancellation before startup awaits and checks again after model/verification', async () => {
    for (const when of ['startup', 'model', 'verification'] as const) {
      const { store } = await setup(), p = project();
      const { evidenceId } = await store.recordGateway(capture(p), frame());
      let checks = 0;
      const verify = vi.fn(async () => { if (++checks === 2 && when === 'verification') store.cancel('review'); });
      const run = vi.fn(async () => { if (when === 'model') store.cancel('review'); return result; });
      const pending = store.reviewGateway(review(p, evidenceId), run, verify);
      if (when === 'startup') store.cancel('review');
      await expect(pending).rejects.toMatchObject({ code: 'PI_CANCELLED' });
      expect(run).toHaveBeenCalledTimes(when === 'startup' ? 0 : 1);
      expect((await store.list(scope(p))).find(row => row.parentEvidenceId === evidenceId)).toMatchObject({ status: 'cancelled', current: false });
    }
  });
});
