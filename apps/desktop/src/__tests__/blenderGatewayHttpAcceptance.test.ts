import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { gatewayPngFixture } from './fixtures/gatewayPng';
import type { ShotAnalysisResult, ShotAnalysisRequest } from '../shotQualityAnalysisService';
import { createBlenderGatewayService } from '../canvas/scene/blenderGatewayService';
import { createBlenderGatewayClient } from '../canvas/scene/blenderGatewayClient';
import { createSceneReviewEvidenceStore } from '../canvas/scene/sceneReviewEvidence';
import { handleStudioPreviewRequest } from '../videoStudioPreview';
import type { VideoStudioBridge } from '../videoStudioBridge';

const disposers: Array<() => Promise<void>> = [];
afterEach(async () => { for (const dispose of disposers.splice(0).reverse()) await dispose(); });
async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  disposers.push(() => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing HTTP port');
  return `127.0.0.1:${address.port}`;
}
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'gateway-http-'));
  disposers.push(() => rm(directory, { recursive: true, force: true }));
  const png = gatewayPngFixture();
  const sample = { mode: 'camera', camera: 'Camera', frame: 24, width: 1, height: 1, preview_only: true, dof_ignored: false, motion_blur_ignored: false,
    view_matrix: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] };
  const requests: Array<{ method?: string; path?: string; input?: unknown }> = [];
  const external = createServer((req, res) => {
    const record = { method: req.method, path: req.url, input: undefined as unknown }; requests.push(record);
    if (req.url === '/view') {
      let raw = ''; req.on('data', chunk => { raw += chunk; }); req.on('end', () => {
        record.input = JSON.parse(raw);
        res.writeHead(200, { 'content-type': 'image/png', 'x-dsh-view': encodeURIComponent(JSON.stringify(sample)) }); res.end(png);
      }); return;
    }
    const body = req.url === '/health' ? { ok: true, gateway: { gatewayId: 'gateway', hostId: 'host', startedAt: 1 } }
      : req.url === '/doctor' ? { ok: true, addon: { kind: 'ok', protocol: 12, ready_instances: 1, instanceId: 'instance', connected: true, ping: true } }
      : req.url === '/who' ? { ok: true, sessions: [{ id: 'user-gui:instance', instanceId: 'instance', status: 'ready', paused: false, activePy: null, humanModified: null, createdAt: 1, owner: { hostId: 'host', dshSessionId: 'dsh', agentId: 'agent', expiresInMs: 10000, claimedAt: 1 } }] } : { ok: false };
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body));
  });
  const endpoint = `http://${await listen(external)}`;
  let modelCalls = 0;
  const inFlight = new Set<Promise<void>>();
  let model = async (_input: ShotAnalysisRequest, _signal?: AbortSignal): Promise<ShotAnalysisResult> => ({ summary: 'External preview only', issues: [] });
  function compose() {
    const evidence = createSceneReviewEvidenceStore(directory);
    const client = createBlenderGatewayClient({ endpoint, gatewayId: 'gateway', hostId: 'host', dshSessionId: 'dsh', agentId: 'agent', sessionId: 'user-gui:instance', instanceId: 'instance' });
    const gateway = createBlenderGatewayService({ client, evidence, analyze: (input, signal) => { modelCalls++; return model(input, signal); } });
    disposers.push(async () => { gateway.cancel('review'); await Promise.allSettled([...inFlight]); });
    return { ...gateway.bridge, listSceneReviewEvidence: evidence.list, getSceneReviewEvidence: evidence.get } as VideoStudioBridge;
  }
  let bridge = compose();
  const studio = createServer((req, res) => {
    const operation = handleStudioPreviewRequest(req, res, studioHost, () => bridge);
    inFlight.add(operation); void operation.finally(() => inFlight.delete(operation));
  });
  const studioHost = await listen(studio);
  const project = createEmptyVideoProject({ id: 'project', title: 'Scene', prompt: 'red ball', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r1' });
  project.graph.nodes.push({ id: 'scene', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [{ name: 'Ball', shape: 'sphere' }] } }, status: 'draft', approval: 'required', outputAssetIds: [] });
  const scope = { project, nodeId: 'scene' };
  const capture = { ...scope, requestId: 'capture', confirmedLocalCapture: true, target: { camera: 'Camera', expectedFrame: 24 } };
  async function invoke(method: string, input?: unknown, origin = `http://${studioHost}`) {
    const response = await fetch(`http://${studioHost}/api/jarvis/video-studio`, { method: 'POST', headers: { origin, 'x-jarvis-studio': '1', 'content-type': 'application/json' }, body: JSON.stringify({ method, input }) });
    return { status: response.status, body: await response.json() as { result: any; error?: string } };
  }
  return { invoke, scope, capture, sample, requests, modelCalls: () => modelCalls, restart: () => { bridge = compose(); }, setModel: (run: typeof model) => { model = run; } };
}
it('cancels a pending vision request through HTTP and restores cancelled history after host restart', async () => {
  const s = await fixture();
  const original = await s.invoke('captureBlenderEvidence', s.capture);
  expect(original.status).toBe(200);
  let started!: () => void;
  const began = new Promise<void>(resolve => { started = resolve; });
  s.setModel(async (_input, signal) => { started(); return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })); });
  const review = { ...s.scope, requestId: 'review', evidenceId: original.body.result.evidenceId, connectionId: 'vision', modelId: 'vision', confirmedImageInput: true };
  const pending = s.invoke('reviewBlenderEvidence', review);
  void pending.catch(() => undefined);
  await began;
  expect((await s.invoke('cancelPiStudioAgent', 'review')).status).toBe(200);
  expect((await pending).status).toBe(400);
  s.restart();
  const history = await s.invoke('listSceneReviewEvidence', s.scope);
  expect(history.body.result).toEqual(expect.arrayContaining([expect.objectContaining({ requestId: 'review', status: 'cancelled', current: false, acceptance: 'not_assessed' })]));
  const count = s.requests.length;
  expect((await s.invoke('reviewBlenderEvidence', review)).status).toBe(400);
  expect(s.requests).toHaveLength(count);
  expect(s.modelCalls()).toBe(1);
});
it('blocks replay after restart yet reviews the original persisted camera using a fresh identity', async () => {
  const s = await fixture();
  const original = await s.invoke('captureBlenderEvidence', s.capture);
  const review = { ...s.scope, requestId: 'review', evidenceId: original.body.result.evidenceId, connectionId: 'vision', modelId: 'vision', confirmedImageInput: true };
  expect((await s.invoke('reviewBlenderEvidence', review)).status).toBe(200);
  s.restart();
  const before = s.requests.length;
  expect((await s.invoke('captureBlenderEvidence', s.capture)).status).toBe(400);
  expect((await s.invoke('reviewBlenderEvidence', review)).status).toBe(400);
  expect(s.requests).toHaveLength(before);
  expect(s.modelCalls()).toBe(1);
  const child = await s.invoke('reviewBlenderEvidence', { ...review, requestId: 'review-new' });
  expect(child.status).toBe(200);
  expect(s.modelCalls()).toBe(2);
  const image = await s.invoke('getSceneReviewEvidence', { ...s.scope, id: child.body.result.evidenceId });
  expect(image.body.result.record).toMatchObject({ parentEvidenceId: original.body.result.evidenceId, current: false, acceptance: 'not_assessed', observation: { view: 'camera', sample: { camera: 'Camera', frame: 24 }, sceneFingerprint: null } });
  expect(s.requests.filter(req => req.path === '/view').every(req => JSON.stringify(req.input) === JSON.stringify({ mode: 'camera', camera: 'Camera', max_size: 560 }))).toBe(true);
});
it('rejects a same-pixel camera/frame mutation during the model call through HTTP', async () => {
  const s = await fixture();
  const original = await s.invoke('captureBlenderEvidence', s.capture);
  s.setModel(async () => { s.sample.frame = 25; return { summary: 'old sample only', issues: [] }; });
  const response = await s.invoke('reviewBlenderEvidence', { ...s.scope, requestId: 'review', evidenceId: original.body.result.evidenceId, connectionId: 'vision', modelId: 'vision', confirmedImageInput: true });
  expect(response.status).toBe(400);
  s.restart();
  const history = await s.invoke('listSceneReviewEvidence', s.scope);
  expect(history.body.result).toEqual(expect.arrayContaining([expect.objectContaining({ requestId: 'review', status: 'failed', current: false, acceptance: 'not_assessed' })]));
});
it('rejects foreign browser origins and unapproved inputs without any Gateway traffic', async () => {
  const s = await fixture();
  expect((await s.invoke('captureBlenderEvidence', s.capture, 'https://other.example')).status).toBe(403);
  expect((await s.invoke('captureBlenderEvidence', { ...s.capture, confirmedLocalCapture: false })).status).toBe(400);
  expect((await s.invoke('captureBlenderEvidence', { ...s.capture, target: { camera: 'Camera', expectedFrame: 24, python: 'malicious' } })).status).toBe(400);
  expect(s.requests).toEqual([]);
  expect(s.modelCalls()).toBe(0);
});
it('exposes unavailable Gateway status through the production adapter and a real Studio HTTP listener', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gateway-http-'));
  disposers.push(() => rm(directory, { recursive: true, force: true }));
  const gateway = createBlenderGatewayService({ client: createBlenderGatewayClient(), evidence: createSceneReviewEvidenceStore(directory),
    analyze: async () => { throw Error('Must not call model during status'); } });
  const server = createServer((request, response) => { void handleStudioPreviewRequest(request, response, request.headers.host!, () => gateway.bridge as VideoStudioBridge); });
  const host = await listen(server);
  const response = await fetch(`http://${host}/api/jarvis/video-studio`, { method: 'POST', headers: { origin: `http://${host}`, 'x-jarvis-studio': '1', 'content-type': 'application/json' }, body: JSON.stringify({ method: 'getBlenderGatewayStatus' }) });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ result: { configured: false, captureAvailable: false, mode: 'read_only', arbitraryPython: false } });
});
