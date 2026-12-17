import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createBlenderGatewayClient } from '../canvas/scene/blenderGatewayClient';
import { createBlenderGatewayService } from '../canvas/scene/blenderGatewayService';
import { createSceneReviewEvidenceStore } from '../canvas/scene/sceneReviewEvidence';
import { handleStudioPreviewRequest } from '../videoStudioPreview';
import type { VideoStudioBridge } from '../videoStudioBridge';
import { gatewayPngFixture } from './fixtures/gatewayPng';

// Real HTTP transport fixture; NOT a real Blender/addon or visual acceptance test.
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(cleanups.splice(0).map(fn => fn())); });
async function setup() {
  let image = gatewayPngFixture();
  let paused = false;
  const camera = { mode: 'camera', camera: 'Camera.Main', frame: 24, width: 1, height: 1, preview_only: true, dof_ignored: false, motion_blur_ignored: false,
    view_matrix: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] };
  const viewRequests: unknown[] = [];
  let onBlockedFrame: (() => void) | undefined;
  const calls: string[] = [];
  const server: Server = createServer((req, res) => {
    calls.push(req.url!);
    expect(req.headers['x-dsh-host-id']).toBe('host');
    if (req.url === '/view') {
      expect(req.method).toBe('POST');
      let raw = ''; req.on('data', chunk => { raw += chunk; }); req.on('end', () => {
        viewRequests.push(JSON.parse(raw));
        res.writeHead(200, { 'content-type': 'image/png', 'x-dsh-view': encodeURIComponent(JSON.stringify(camera)) }); res.end(image);
      }); return;
    }
    if (req.url === '/frame.png?size=560' && onBlockedFrame) { onBlockedFrame(); return; }
    if (req.url === '/frame.png?size=560') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(image); return; }
    const body = req.url === '/health' ? { ok: true, gateway: { gatewayId: 'gateway', hostId: 'host', startedAt: 1 } }
      : req.url === '/doctor' ? { ok: true, addon: { kind: 'ok', protocol: 12, ready_instances: 1, instanceId: 'instance', connected: true, ping: true } }
      : req.url === '/who' ? { ok: true, sessions: [{ id: 'session', instanceId: 'instance', status: 'ready', paused, activePy: null, humanModified: null, createdAt: 1, owner: { hostId: 'host', dshSessionId: 'dsh', agentId: 'agent', expiresInMs: 10000, claimedAt: 1 } }] } : { ok: false };
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const dir = await mkdtemp(join(tmpdir(), 'gateway-e2e-')); cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const evidence = createSceneReviewEvidenceStore(dir);
  const analyze = vi.fn(async (_input: import('../shotQualityAnalysisService').ShotAnalysisRequest, _signal?: AbortSignal) => ({ summary: 'External viewport only', issues: [] }));
  const client = createBlenderGatewayClient({ endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, gatewayId: 'gateway', hostId: 'host', dshSessionId: 'dsh', agentId: 'agent', sessionId: 'session', instanceId: 'instance' });
  const service = createBlenderGatewayService({ client, evidence, analyze });
  const bridge = { getBlenderGatewayStatus: service.status, captureBlenderEvidence: service.capture, reviewBlenderEvidence: service.review, listSceneReviewEvidence: evidence.list, getSceneReviewEvidence: evidence.get } as unknown as VideoStudioBridge;
  const project = createEmptyVideoProject({ id: 'p', title: 'p', prompt: 'red sphere', initialRevisionId: 'r1', createdAt: '2026-01-01T00:00:00Z' });
  project.graph.nodes.push({ id: 'scene', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [{ name: 'sphere', shape: 'sphere' }] } }, status: 'draft', approval: 'required', outputAssetIds: [] });
  async function invoke(method: string, input?: unknown, origin = 'http://127.0.0.1:6000') {
    const req = Readable.from([JSON.stringify({ method, input })]);
    Object.assign(req, { method: 'POST', headers: { host: '127.0.0.1:6000', origin, 'x-jarvis-studio': '1', 'content-type': 'application/json' } });
    let status = 0, data = '';
    const res = { writeHead(code: number) { status = code; }, end(body: string) { data = body; } };
    await handleStudioPreviewRequest(req as never, res as never, '127.0.0.1:6000', () => bridge);
    return { status, ...JSON.parse(data) };
  }
  return { dir, calls, camera, viewRequests, analyze, service, evidence, project, invoke, blockFrame: () => new Promise<void>(resolve => { onBlockedFrame = resolve; }), pause: () => { paused = true; }, changeImage: () => { image = Buffer.concat([image, Buffer.from('different')]); } };
}
describe('preview bridge → live HTTP fixture → persistent external evidence', () => {
  it('captures, reviews only stored PNG and restores provenance after restart, without acceptance', async () => {
    const s = await setup();
    expect(s.calls).toEqual([]);
    expect((await s.invoke('getBlenderGatewayStatus')).result.captureAvailable).toBe(true);
    const scope = { project: s.project, nodeId: 'scene' };
    const captured = await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'capture', confirmedLocalCapture: true });
    expect(captured.status).toBe(200);
    expect(s.analyze).not.toHaveBeenCalled();
    const reviewed = await s.invoke('reviewBlenderEvidence', { ...scope, evidenceId: captured.result.evidenceId, requestId: 'review', connectionId: 'vision', modelId: 'vision', confirmedImageInput: true });
    expect(reviewed.status).toBe(200);
    expect(s.analyze).toHaveBeenCalledOnce();
    expect(s.analyze.mock.calls[0]).toMatchObject([{ frames: [{ mimeType: 'image/png' }] }, expect.any(AbortSignal)]);
    const restored = await createSceneReviewEvidenceStore(s.dir).list(scope);
    expect(restored).toHaveLength(2);
    expect(restored.every(row => !row.current && row.source === 'blender_gateway' && row.acceptance === 'not_assessed')).toBe(true);
    expect(restored.find(row => row.parentEvidenceId)?.parentEvidenceId).toBe(captured.result.evidenceId);
    expect(s.calls.every(path => ['/health', '/doctor', '/who', '/frame.png?size=560'].includes(path))).toBe(true);
  });
  it('binds reported camera and frame to durable PNG and rejects a changed matrix with identical pixels', async () => {
    const s = await setup(), scope = { project: s.project, nodeId: 'scene' };
    const captured = await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'camera-capture', confirmedLocalCapture: true, target: { camera: 'Camera.Main', expectedFrame: 24 } });
    expect(captured.status).toBe(200);
    expect(s.viewRequests).toEqual([{ mode: 'camera', camera: 'Camera.Main', max_size: 560 }]);
    expect(s.calls).not.toContain('/frame.png?size=560');
    const review = { ...scope, evidenceId: captured.result.evidenceId, connectionId: 'vision', modelId: 'vision', confirmedImageInput: true };
    expect((await s.invoke('reviewBlenderEvidence', { ...review, requestId: 'camera-review' })).status).toBe(200);
    const restored = await createSceneReviewEvidenceStore(s.dir).list(scope);
    expect(restored).toHaveLength(2);
    expect(restored.every(row => !row.current && row.observation?.sample?.frame === 24)).toBe(true);
    expect(restored[0].observation).toMatchObject({ sceneFingerprint: null, sampleFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/), sample: { camera: 'Camera.Main', previewOnly: true } });
    expect(s.analyze.mock.calls[0][0].shotPrompt).toContain('Camera.Main');
    s.camera.view_matrix[0][3] = 2;
    expect((await s.invoke('reviewBlenderEvidence', { ...review, requestId: 'matrix-changed' })).status).toBe(400);
    expect(s.analyze).toHaveBeenCalledOnce();
    s.camera.frame = 25;
    expect((await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'wrong-frame', confirmedLocalCapture: true, target: { camera: 'Camera.Main', expectedFrame: 24 } })).status).toBe(400);
  });
  it('rejects invalid camera targets before Gateway calls', async () => {
    const s = await setup();
    for (const target of [{ camera: '', expectedFrame: 2 }, { camera: 'Camera', expectedFrame: 1.5 }, { camera: 'Camera', expectedFrame: 1, path: '/secret' }]) {
      expect((await s.invoke('captureBlenderEvidence', { project: s.project, nodeId: 'scene', requestId: 'invalid', confirmedLocalCapture: true, target })).status).toBe(400);
    }
    expect(s.calls).toEqual([]);
  });
  it('persists cancellation when an in-flight model observes the abort signal', async () => {
    const s = await setup(), scope = { project: s.project, nodeId: 'scene' };
    const captured = await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'capture', confirmedLocalCapture: true });
    let started!: () => void;
    const began = new Promise<void>(resolve => { started = resolve; });
    s.analyze.mockImplementationOnce(async (_input, signal) => { started(); return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })); });
    const pending = s.invoke('reviewBlenderEvidence', { ...scope, evidenceId: captured.result.evidenceId, requestId: 'cancel-review', connectionId: 'vision', modelId: 'vision', confirmedImageInput: true });
    await began; s.service.cancel('cancel-review');
    expect((await pending).status).toBe(400);
    expect((await s.evidence.list(scope)).find(row => row.parentEvidenceId)?.status).toBe('cancelled');
  });
  it('records cancelled when gateway verification fetch is aborted before model execution', async () => {
    const s = await setup(), scope = { project: s.project, nodeId: 'scene' };
    const captured = await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'capture', confirmedLocalCapture: true });
    const blocked = s.blockFrame();
    const pending = s.invoke('reviewBlenderEvidence', { ...scope, evidenceId: captured.result.evidenceId, requestId: 'cancel-fetch', connectionId: 'vision', modelId: 'vision', confirmedImageInput: true });
    await blocked; s.service.cancel('cancel-fetch');
    expect((await pending).status).toBe(400);
    expect(s.analyze).not.toHaveBeenCalled();
    expect((await s.evidence.list(scope)).find(row => row.parentEvidenceId)?.status).toBe('cancelled');
  });
  it('does not read another screenshot on replay of a captured request', async () => {
    const s = await setup();
    const input = { project: s.project, nodeId: 'scene', requestId: 'capture', confirmedLocalCapture: true };
    expect((await s.invoke('captureBlenderEvidence', input)).status).toBe(200);
    const count = s.calls.length;
    expect((await s.invoke('captureBlenderEvidence', input)).status).toBe(400);
    expect(s.calls).toHaveLength(count);
  });
  it('blocks stale project, changed video frame and cross-origin requests before model execution', async () => {
    const s = await setup(), scope = { project: s.project, nodeId: 'scene' };
    const captured = await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'capture', confirmedLocalCapture: true });
    const review = { ...scope, evidenceId: captured.result.evidenceId, connectionId: 'vision', modelId: 'vision', confirmedImageInput: true };
    const changed = structuredClone(s.project); changed.brief.prompt = 'new goal';
    expect((await s.invoke('reviewBlenderEvidence', { ...review, project: changed, requestId: 'stale' })).status).toBe(400);
    const before = s.calls.length;
    expect((await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'csrf', confirmedLocalCapture: true }, 'https://evil.example')).status).toBe(403);
    expect(s.calls).toHaveLength(before);
    s.changeImage();
    expect((await s.invoke('reviewBlenderEvidence', { ...review, requestId: 'changed' })).status).toBe(400);
    s.pause();
    expect((await s.invoke('captureBlenderEvidence', { ...scope, requestId: 'pause', confirmedLocalCapture: true })).status).toBe(400);
    expect(s.analyze).not.toHaveBeenCalled();
  });
});
