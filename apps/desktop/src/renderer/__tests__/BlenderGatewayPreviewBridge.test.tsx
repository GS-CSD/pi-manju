// @vitest-environment-options {"url":"http://127.0.0.1:6000"}
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type DiscoveredModel } from '@jarvis/runtime/videoStudio/browser';
import type { SceneReviewEvidenceSummary } from '../../canvas/scene/sceneReviewTypes';
import { BlenderGatewayEvidencePanel } from '../videoStudio/modeling/BlenderGatewayEvidencePanel';
import { createStudioPreviewBridge } from '../videoStudio/previewBridge';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const nodeId = '22222222-2222-4222-8222-222222222222';
const evidenceId = '33333333-3333-4333-8333-333333333333';
const reviewId = '44444444-4444-4444-8444-444444444444';
const model: DiscoveredModel = {
  connectionId: '55555555-5555-4555-8555-555555555555', remoteId: 'vision-test', displayName: 'Test vision',
  rawMetadata: {}, discoveredAt: '2026-01-01T00:00:00Z',
  capabilities: [{ id: 'chat.completions', verified: true, source: 'manual' }],
};
const original: SceneReviewEvidenceSummary = {
  id: evidenceId, requestId: '66666666-6666-4666-8666-666666666666',
  baseRevision: '77777777-7777-4777-8777-777777777777', sceneHash: 'a'.repeat(64),
  createdAt: '2026-01-01T00:00:00Z', status: 'completed', current: false,
  source: 'blender_gateway', acceptance: 'not_assessed', imageCount: 1,
  observation: {
    gatewayId: 'gateway-test', sessionId: 'session-test', instanceId: 'instance-test',
    stateHash: 'b'.repeat(64), imageSha256: 'c'.repeat(64), capturedAt: '2026-01-01T00:00:00Z',
    sourceBinding: 'external_scene_unverified', view: 'camera', cameraAndTime: 'gateway_reported',
    sampleFingerprint: 'd'.repeat(64),
    sample: { camera: 'Camera A', frame: 42, viewMatrix: [], width: 800, height: 600,
      previewOnly: true, dofIgnored: true, motionBlurIgnored: true },
  },
};
type Envelope = { method: string; input?: Record<string, unknown> | string };
const json = (result: unknown) => new Response(JSON.stringify({ result }), {
  status: 200, headers: { 'Content-Type': 'application/json' },
});

it.each([
  ['404', () => new Response('<html/>', { status: 404, headers: { 'Content-Type': 'text/html' } }), /Studio API（404）/],
  ['non-json', () => new Response('<html/>', { status: 200, headers: { 'Content-Type': 'text/html' } }), /网页而非 Studio API/],
  ['forbidden host', () => new Response('{}', { status: 403, headers: { 'Content-Type': 'application/json' } }), /Host 不匹配/],
  ['incomplete', () => new Response('{"other":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }), /不完整的 Studio 数据/],
] as const)('gives a safe actionable preview bridge message for %s', async (_name, response, expected) => {
  vi.stubGlobal('fetch', vi.fn(async () => response()));
  const bridge = createStudioPreviewBridge();
  await expect(bridge!.loadProjectLibrary!()).rejects.toThrow(expected);
});

it('does not expose transport or server exception details', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('C:\\private\\db.sqlite secret'); }));
  const bridge = createStudioPreviewBridge();
  await expect(bridge!.loadProjectLibrary!()).rejects.toThrow(/无法连接预览服务/);
  expect(vi.mocked(fetch).mock.results[0]).toBeDefined();
});

it('gives a safe actionable database-operation message for server errors', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'C:\\private\\db.sqlite' }), {
    status: 500, headers: { 'Content-Type': 'application/json' },
  })));
  const bridge = createStudioPreviewBridge();
  await expect(bridge!.loadProjectLibrary!()).rejects.toThrow(/Studio 数据操作失败/);
  await expect(bridge!.loadProjectLibrary!()).rejects.not.toThrow(/private|sqlite/i);
});

// Only the external HTTP boundary is controlled; both the panel and public bridge are real.
function setup() {
  const project = createEmptyVideoProject({
    id: '11111111-1111-4111-8111-111111111111', title: 'Test project', prompt: 'A cube',
    createdAt: '2026-01-01T00:00:00Z', initialRevisionId: original.baseRevision,
  });
  project.graph.nodes.push({
    id: nodeId, title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1',
    position: { x: 0, y: 0 }, params: { modelingPlan: { version: 1,
      objects: [{ name: 'Subject', shape: 'cube', scale: [1, 1, 1] }] } },
    inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [],
  });
  const records: SceneReviewEvidenceSummary[] = [];
  const requests: { url: string; init: RequestInit; body: Envelope }[] = [];
  let reviewResponse: (() => Promise<Response>) | undefined;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const body: Envelope = JSON.parse(String(init.body));
    requests.push({ url, init, body });
    switch (body.method) {
      case 'listSceneReviewEvidence': return json(records);
      case 'getBlenderGatewayStatus': return json({ configured: true, connected: true,
        captureAvailable: true, mode: 'read_only', arbitraryPython: false, message: 'Connected' });
      case 'captureBlenderEvidence':
        records.push(structuredClone(original));
        return json({ evidenceId });
      case 'reviewBlenderEvidence':
        if (reviewResponse) return reviewResponse();
        records.push({ ...structuredClone(original), id: reviewId, parentEvidenceId: evidenceId,
          createdAt: '2026-01-02T00:00:00Z' });
        return json({ evidenceId: reviewId, summary: '<b>External observation only</b>', issues: [] });
      case 'cancelPiStudioAgent': return json(undefined);
      default: throw new Error(`Unexpected HTTP method: ${body.method}`);
    }
  }));
  const bridge = createStudioPreviewBridge();
  if (!bridge) throw new Error('The test must use the loopback preview origin');
  const calls = (method: string) => requests.filter(request => request.body.method === method);
  return { project, bridge, records, requests, calls,
    setReviewResponse: (response: () => Promise<Response>) => { reviewResponse = response; } };
}
const click = async (name: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
};
function setTarget() {
  fireEvent.click(screen.getByLabelText(/camera sample（/));
  fireEvent.change(screen.getByLabelText('Camera name'), { target: { value: 'Camera A' } });
  fireEvent.change(screen.getByLabelText('Expected frame'), { target: { value: '42' } });
}
const selectModel = () => fireEvent.change(screen.getByLabelText('Blender 观察复核模型'), {
  target: { value: JSON.stringify([model.connectionId, model.remoteId]) },
});
async function capture() {
  setTarget();
  await click('探测 Blender Gateway');
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
}
async function review() {
  selectModel();
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
}

it('requires explicit probe, local capture consent, model selection and image consent across the preview HTTP bridge', async () => {
  const api = setup();
  const before = structuredClone(api.project);
  render(<BlenderGatewayEvidencePanel {...api} nodeId={nodeId} models={[model]}/>);
  await act(async () => {});
  expect(api.requests.map(request => request.body.method)).toEqual(['listSceneReviewEvidence']);
  await click('留存 Blender 观察截图');
  await click('复核最新 Blender 原始观察');
  expect(api.calls('captureBlenderEvidence')).toHaveLength(0);
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(0);

  setTarget();
  await click('探测 Blender Gateway');
  await click('留存 Blender 观察截图');
  expect(api.calls('captureBlenderEvidence')).toHaveLength(0);
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
  expect(api.calls('captureBlenderEvidence')).toHaveLength(1);
  expect(api.calls('captureBlenderEvidence')[0].body.input).toEqual({
    project: before, nodeId, requestId: expect.any(String), confirmedLocalCapture: true,
    target: { camera: 'Camera A', expectedFrame: 42 },
  });

  // Image consent alone is not model selection; changing the model resets that consent.
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(0);
  selectModel();
  expect((screen.getByLabelText(/我确认所选模型/) as HTMLInputElement).checked).toBe(false);
  await click('复核最新 Blender 原始观察');
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(0);
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(1);
  // The persisted evidence ID is the image reference: no replacement frames/image payload or target.
  expect(api.calls('reviewBlenderEvidence')[0].body.input).toEqual({
    project: before, nodeId, requestId: expect.any(String), evidenceId,
    connectionId: model.connectionId, modelId: model.remoteId, confirmedImageInput: true,
  });
  expect(screen.getByText('<b>External observation only</b>').querySelector('b')).toBeNull();
  expect(screen.getByText(/仅为外部观察意见/)).toBeTruthy();
  expect(api.project).toEqual(before);
  expect(api.records.every(record => record.acceptance === 'not_assessed' && !record.current)).toBe(true);
  expect(api.requests.every(request => ['listSceneReviewEvidence', 'getBlenderGatewayStatus',
    'captureBlenderEvidence', 'reviewBlenderEvidence'].includes(request.body.method))).toBe(true);
  for (const request of api.requests) {
    expect(request.url).toBe('/api/jarvis/video-studio');
    expect(request.init.method).toBe('POST');
    const headers = new Headers(request.init.headers);
    expect(headers.get('x-jarvis-studio')).toBe('1');
    expect(headers.get('content-type')).toBe('application/json');
  }
});

it.each(['network', 'http', 'non-json'] as const)('shows no reply, acceptance or automatic retry after a %s review failure', async failure => {
  const api = setup();
  const before = structuredClone(api.project);
  api.setReviewResponse(async () => {
    if (failure === 'network') throw new TypeError('private transport details');
    if (failure === 'http') return new Response(JSON.stringify({
      error: 'private transport details', result: { evidenceId: reviewId, summary: 'untrusted failure reply' },
    }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    return new Response('<html>private transport details</html>', {
      status: 200, headers: { 'Content-Type': 'text/html' },
    });
  });
  render(<BlenderGatewayEvidencePanel {...api} nodeId={nodeId} models={[model]}/>);
  await capture();
  await review();
  expect(screen.getByRole('alert').textContent).toBe('Blender 观察操作失败或来源已变化；未修改场景或验收状态，请查看持久记录。');
  expect(screen.queryByText(/private transport details|untrusted failure reply/)).toBeNull();
  expect(screen.queryByText(/仅为外部观察意见/)).toBeNull();
  await click('刷新 Blender 观察记录');
  await act(async () => {});
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(1);
  expect(api.calls('captureBlenderEvidence')).toHaveLength(1);
  expect(api.calls('getBlenderGatewayStatus')).toHaveLength(1);
  expect(api.project).toEqual(before);
  expect(api.records).toEqual([original]);
  expect(api.requests.every(request => ['listSceneReviewEvidence', 'getBlenderGatewayStatus',
    'captureBlenderEvidence', 'reviewBlenderEvidence'].includes(request.body.method))).toBe(true);
});

it.each(['goal', 'camera target'] as const)('cancels through the actual preview bridge on %s change and ignores a late successful reply', async change => {
  const api = setup();
  let resolve!: (response: Response) => void;
  api.setReviewResponse(() => new Promise<Response>(done => { resolve = done; }));
  const view = render(<BlenderGatewayEvidencePanel {...api} nodeId={nodeId} models={[model]}/>);
  await capture();
  await review();
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(1);
  const reviewInput = api.calls('reviewBlenderEvidence')[0].body.input;
  expect(typeof reviewInput).toBe('object');
  if (!reviewInput || typeof reviewInput !== 'object') throw new Error('Missing review request');

  const changedProject = structuredClone(api.project);
  if (change === 'goal') {
    changedProject.graph.nodes[0].title = 'A different scene goal';
    view.rerender(<BlenderGatewayEvidencePanel {...api} project={changedProject} nodeId={nodeId} models={[model]}/>);
  } else {
    fireEvent.change(screen.getByLabelText('Expected frame'), { target: { value: '43' } });
    // Returning to the old target must not restore the cancelled request or its consent.
    fireEvent.change(screen.getByLabelText('Expected frame'), { target: { value: '42' } });
  }
  await act(async () => {});
  expect(api.calls('cancelPiStudioAgent')).toHaveLength(1);
  expect(api.calls('cancelPiStudioAgent')[0].body).toEqual({
    method: 'cancelPiStudioAgent', input: reviewInput.requestId,
  });
  const recordsBeforeReply = api.calls('listSceneReviewEvidence').length;
  // A valid matching persisted child makes this a stale-scope test, not a malformed-reply test.
  api.records.push({ ...structuredClone(original), id: reviewId, parentEvidenceId: evidenceId,
    createdAt: '2026-01-02T00:00:00Z' });
  await act(async () => resolve(json({ evidenceId: reviewId, summary: 'Late external observation', issues: [] })));
  expect(screen.queryByText('Late external observation')).toBeNull();
  expect(screen.queryByText(/仅为外部观察意见/)).toBeNull();
  expect(api.calls('listSceneReviewEvidence')).toHaveLength(recordsBeforeReply);
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(1);
  expect((screen.getByLabelText(/我确认所选模型/) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText(/我同意读取并留存/) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText('Blender 观察复核模型') as HTMLSelectElement).value).toBe('');
  selectModel();
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
  expect(api.calls('reviewBlenderEvidence')).toHaveLength(1);
  expect(api.calls('captureBlenderEvidence')).toHaveLength(1);
  expect(api.project.graph.nodes[0].approval).toBe('required');
  expect(changedProject.graph.nodes[0].approval).toBe('required');
  expect(api.records.every(record => record.acceptance === 'not_assessed')).toBe(true);
});
