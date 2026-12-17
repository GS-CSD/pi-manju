import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type DiscoveredModel } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { SceneReviewEvidenceSummary } from '../../canvas/scene/sceneReviewTypes';
import { BlenderGatewayEvidencePanel } from '../videoStudio/modeling/BlenderGatewayEvidencePanel';
import { SceneReviewHistory } from '../videoStudio/modeling/SceneReviewHistory';
afterEach(cleanup);
const model: DiscoveredModel = { connectionId: 'c', remoteId: 'v', displayName: 'Vision', rawMetadata: {}, discoveredAt: 'now', capabilities: [{ id: 'chat.completions', verified: true, source: 'manual' }] };
const original: SceneReviewEvidenceSummary = { id: 'original', requestId: 'capture', baseRevision: 'r1', sceneHash: 'a'.repeat(64), createdAt: '2026-01-01', status: 'completed', current: false, source: 'blender_gateway', acceptance: 'not_assessed', imageCount: 1, observation: { gatewayId: 'g', sessionId: 's', instanceId: 'i', stateHash: 'b'.repeat(64), imageSha256: 'c'.repeat(64), capturedAt: '2026-01-01T00:00:00Z', sourceBinding: 'external_scene_unverified', view: 'viewport', cameraAndTime: 'not_reported' } };
function setup(review = vi.fn().mockResolvedValue({ summary: '<b>observation only</b>', issues: [], evidenceId: 'review' })) {
  const project = createEmptyVideoProject({ id: 'p', title: 'P', prompt: 'P', createdAt: 'now', initialRevisionId: 'r1' });
  project.graph.nodes.push({ id: 'n', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { modelingPlan: { version: 1, objects: [{ name: 'Subject', shape: 'cube', scale: [1, 1, 1] }] } }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  const probe = vi.fn().mockResolvedValue({ configured: true, connected: true, captureAvailable: true, mode: 'read_only', arbitraryPython: false, message: 'Connected' });
  const capture = vi.fn().mockResolvedValue({ evidenceId: original.id });
  const cancel = vi.fn().mockResolvedValue(undefined);
  const list = vi.fn().mockResolvedValue([original, { ...original, id: 'review', parentEvidenceId: 'original', createdAt: '2026-02-01' }, { ...original, id: 'browser', source: 'browser_webgl', createdAt: '2026-03-01' }]);
  const bridge = { getBlenderGatewayStatus: probe, captureBlenderEvidence: capture, reviewBlenderEvidence: review, cancelPiStudioAgent: cancel, listSceneReviewEvidence: list } as unknown as VideoStudioBridge;
  return { project, bridge, probe, capture, review, cancel, list };
}
const click = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
async function startReview() {
  await act(async () => {});
  await click('探测 Blender Gateway');
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
  fireEvent.change(screen.getByLabelText('Blender 观察复核模型'), { target: { value: JSON.stringify(['c', 'v']) } });
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
}
it('presents three ordered steps with readable consent rows and expandable complete boundaries', async () => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await act(async () => {});
  const panel = screen.getByRole('region', { name: 'Blender Gateway 观察' });
  expect(within(panel).getAllByRole('region').map(region => region.getAttribute('aria-label')))
    .toEqual(['连接检测', '本地截图', '模型复核']);
  const connection = screen.getByRole('region', { name: '连接检测' });
  const capture = screen.getByRole('region', { name: '本地截图' });
  const review = screen.getByRole('region', { name: '模型复核' });
  expect(within(connection).getByRole('button', { name: '探测 Blender Gateway' })).toBeTruthy();
  expect(within(capture).getByRole('checkbox', { name: '我同意读取并留存本地 Blender 视口截图' }).closest('label')?.className)
    .toBe('blender-gateway-check');
  expect(within(review).getByRole('checkbox', { name: '我确认所选模型支持图片输入，并同意发送留存的 Blender 截图' }).closest('label')?.className)
    .toBe('blender-gateway-check');
  const boundary = screen.getByText('查看完整安全与来源边界').closest('details')!;
  expect(boundary.open).toBe(false);
  fireEvent.click(screen.getByText('查看完整安全与来源边界'));
  expect(boundary.open).toBe(true);
  expect(within(boundary).getByText(/不执行模型提供的 Python、不修改场景对象/).textContent)
    .toContain('完整场景指纹不可用');
  await act(async () => { fireEvent.click(within(capture).getByLabelText(/camera sample（/)); });
  const limits = screen.getByText('查看镜头采样限制').closest('details')!;
  expect(limits.open).toBe(false);
  fireEvent.click(screen.getByText('查看镜头采样限制'));
  expect(limits.open).toBe(true);
  expect(within(limits).getByText(/请手动将 Blender/).textContent).toContain('景深与运动模糊可能被忽略');
  expect(api.probe).not.toHaveBeenCalled();
  expect(api.capture).not.toHaveBeenCalled();
  expect(api.review).not.toHaveBeenCalled();
});
it('keeps all action and consent controls disabled when the panel is disabled', async () => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]} disabled/>);
  await act(async () => {});
  for (const control of [...screen.getAllByRole('button'), ...screen.getAllByRole('checkbox'), screen.getByRole('combobox')]) {
    expect(control.hasAttribute('disabled')).toBe(true);
  }
  expect(api.probe).not.toHaveBeenCalled();
  expect(api.capture).not.toHaveBeenCalled();
  expect(api.review).not.toHaveBeenCalled();
});
it('never probes/captures/reviews automatically, requires both consents, and selects only latest original gateway evidence despite current=false', async () => {
  const api = setup();
  const changed = vi.fn();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]} onEvidenceChanged={changed}/>);
  await act(async () => {});
  expect(screen.queryByRole('region', { name: '场景截图复核记录' })).toBeNull();
  expect(api.probe).not.toHaveBeenCalled(); expect(api.capture).not.toHaveBeenCalled(); expect(api.review).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '复核最新 Blender 原始观察' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('button', { name: '留存 Blender 观察截图' }).hasAttribute('disabled')).toBe(true);
  await click('探测 Blender Gateway');
  expect(api.probe).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '留存 Blender 观察截图' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
  expect(api.capture).toHaveBeenCalledWith(expect.objectContaining({ confirmedLocalCapture: true, nodeId: 'n' }));
  expect(api.capture.mock.calls[0][0]).not.toHaveProperty('target');
  expect(api.list.mock.calls.length).toBeGreaterThan(2);
  expect(changed).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('Blender 观察复核模型'), { target: { value: JSON.stringify(['c', 'v']) } });
  expect(screen.getByRole('button', { name: '复核最新 Blender 原始观察' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
  expect(api.review).toHaveBeenCalledWith(expect.objectContaining({ evidenceId: 'original', connectionId: 'c', modelId: 'v', confirmedImageInput: true }));
  expect(screen.getByText('<b>observation only</b>')).toBeTruthy();
  expect(screen.getByText(/仅为外部观察意见/)).toBeTruthy();
  expect(changed).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/不执行模型提供的 Python、不修改场景对象/)).toBeTruthy();
});
it('shows missing host configuration and disables capture after a failed probe', async () => {
  const api = setup();
  api.probe.mockResolvedValueOnce({ configured: false, message: 'missing' });
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await click('探测 Blender Gateway');
  expect(screen.getByText(/宿主缺少/)).toBeTruthy();
  api.probe.mockRejectedValueOnce(Error('/private/token'));
  await click('探测 Blender Gateway');
  expect(screen.getByRole('alert').textContent).toBe('Gateway 探测失败；截图不可用。');
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  expect(screen.getByRole('button', { name: '留存 Blender 观察截图' }).hasAttribute('disabled')).toBe(true);
});
it('cancels on goal scope change, drops late replies, and does not auto retry', async () => {
  let resolve!: (value: unknown) => void;
  const api = setup(vi.fn(() => new Promise(done => { resolve = done; })));
  const view = render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await startReview();
  const changed = structuredClone(api.project); changed.graph.nodes[0].title = 'new goal';
  view.rerender(<BlenderGatewayEvidencePanel {...api} project={changed} nodeId="n" models={[model]}/>);
  expect(api.cancel).toHaveBeenCalledWith(api.review.mock.calls[0][0].requestId);
  await act(async () => resolve({ summary: 'late result', evidenceId: 'child', issues: [] }));
  expect(screen.queryByText('late result')).toBeNull();
  expect(api.review).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText(/我确认所选模型/) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  expect(screen.getByRole('button', { name: '复核最新 Blender 原始观察' }).hasAttribute('disabled')).toBe(true);
});
it('guards concurrent clicks, cancels explicitly and on unmount, and ignores cancelled results', async () => {
  let resolve!: (value: unknown) => void;
  const api = setup(vi.fn(() => new Promise(done => { resolve = done; })));
  const view = render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await startReview();
  await click('复核最新 Blender 原始观察');
  expect(api.review).toHaveBeenCalledTimes(1);
  await click('取消 Blender 观察操作');
  expect(api.cancel).toHaveBeenCalledWith(api.review.mock.calls[0][0].requestId);
  await act(async () => resolve({ summary: 'cancelled reply', issues: [] }));
  expect(screen.queryByText('cancelled reply')).toBeNull();
  await startReview();
  view.unmount();
  expect(api.cancel).toHaveBeenCalledTimes(2);
});
it.each(['newer', 'parent', 'image', 'state', 'sample'])('drops a review when post-call evidence has changed: %s', async kind => {
  let resolve!: (value: unknown) => void;
  const api = setup(vi.fn(() => new Promise(done => { resolve = done; })));
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await startReview();
  const review = { ...original, id: 'review', parentEvidenceId: kind === 'parent' ? 'wrong-parent' : original.id,
    observation: { ...original.observation!, ...(kind === 'image' ? { imageSha256: 'd'.repeat(64) } : {}), ...(kind === 'state' ? { stateHash: 'd'.repeat(64) } : {}), ...(kind === 'sample' ? { sampleFingerprint: 'e'.repeat(64) } : {}) } };
  api.list.mockResolvedValue([original, review, ...(kind === 'newer' ? [{ ...original, id: 'newer', createdAt: '2027-01-01', observation: { ...original.observation!, imageSha256: 'e'.repeat(64) } }] : [])]);
  await act(async () => resolve({ summary: 'stale observation reply', evidenceId: 'review', issues: [] }));
  expect(screen.queryByText('stale observation reply')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('仅保留为历史记录');
});
it('hides an already displayed reply when an explicit list refresh changes the observation', async () => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await startReview();
  expect(screen.getByText('<b>observation only</b>')).toBeTruthy();
  api.list.mockResolvedValue([{ ...original, observation: { ...original.observation!, stateHash: 'f'.repeat(64) } }]);
  await click('刷新 Blender 观察记录');
  expect(screen.queryByText('<b>observation only</b>')).toBeNull();
});
it('renders gateway provenance, unknown camera/time and supplied capture timestamp without calling it obsolete', async () => {
  const api = setup();
  api.list.mockResolvedValue([{ ...original, analysis: { summary: 'Observation', issues: [{ seconds: 0, category: 'composition', severity: 'low', detail: 'detail', suggestion: 'suggestion' }] }, observation: { gatewayId: 'gateway-123456789', sessionId: 'session-123456789', instanceId: 'instance-123456789', stateHash: 'b'.repeat(64), imageSha256: 'c'.repeat(64), capturedAt: '2026-01-01T01:02:03Z', sourceBinding: 'external_scene_unverified', view: 'viewport', cameraAndTime: 'not_reported' } }]);
  render(<SceneReviewHistory {...api} nodeId="n"/>);
  expect(await screen.findByText('外部 Blender 观察 · 未绑定当前计划')).toBeTruthy();
  expect(screen.getByText(/来源：Gateway 提供/).textContent).toContain('镜头与时间未知');
  expect(screen.getByText(/来源：Gateway 提供/).textContent).toContain('2026-01-01T01:02:03Z');
  expect(screen.getByText(/来源：Gateway 提供/).textContent).toContain('cccccccccccccccc');
  expect(screen.queryByText('已过期 · 场景或目标已变化')).toBeNull();
  expect(screen.getByText(/观察图（场景时间未知）/)).toBeTruthy();
  expect(screen.queryByText(/0\.00 秒/)).toBeNull();
});
const cameraOriginal: SceneReviewEvidenceSummary = { ...original, observation: { ...original.observation!, view: 'camera', cameraAndTime: 'gateway_reported', sampleFingerprint: 'a'.repeat(64), sample: { camera: 'Camera A', frame: 42, viewMatrix: [], width: 800, height: 600, previewOnly: true, dofIgnored: true, motionBlurIgnored: true } } };
function setCameraTarget(frame = '42') {
  fireEvent.click(screen.getByLabelText(/camera sample（/));
  fireEvent.change(screen.getByLabelText('Camera name'), { target: { value: 'Camera A' } });
  fireEvent.change(screen.getByLabelText('Expected frame'), { target: { value: frame } });
}
it('passes camera target only after explicit opt-in without probing or seeking automatically', async () => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await click('探测 Blender Gateway');
  setCameraTarget();
  expect(api.probe).toHaveBeenCalledTimes(1);
  expect(api.capture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
  expect(api.capture).toHaveBeenCalledWith(expect.objectContaining({ target: { camera: 'Camera A', expectedFrame: 42 } }));
  expect(screen.getByText(/请手动将 Blender/)).toBeTruthy();
});
it.each(['', '1.5', '-1000001', '1000001'])('prevents capture for invalid frame %s', async frame => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await click('探测 Blender Gateway');
  setCameraTarget(frame);
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
  expect(api.capture).not.toHaveBeenCalled();
  expect(api.review).not.toHaveBeenCalled();
});
it('requires a camera name', async () => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await click('探测 Blender Gateway');
  fireEvent.click(screen.getByLabelText(/camera sample（/));
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
  expect(api.capture).not.toHaveBeenCalled();
});
it.each(['camera', 'frame', 'mode'])('cancels pending review on target %s change and resets eligibility', async field => {
  let resolve!: (value: unknown) => void;
  const api = setup(vi.fn(() => new Promise(done => { resolve = done; })));
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  setCameraTarget();
  api.list.mockResolvedValue([cameraOriginal]);
  await startReview();
  if (field === 'mode') fireEvent.click(screen.getByLabelText(/camera sample（/));
  else fireEvent.change(screen.getByLabelText(field === 'camera' ? 'Camera name' : 'Expected frame'), { target: { value: field === 'camera' ? 'Camera B' : '43' } });
  expect(api.cancel).toHaveBeenCalledWith(api.review.mock.calls[0][0].requestId);
  await act(async () => resolve({ summary: 'wrong camera reply', evidenceId: 'review', issues: [] }));
  expect(screen.queryByText('wrong camera reply')).toBeNull();
  expect((screen.getByLabelText('Blender 观察复核模型') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText(/我确认所选模型/) as HTMLInputElement).checked).toBe(false);
  expect(screen.getByRole('button', { name: '复核最新 Blender 原始观察' }).hasAttribute('disabled')).toBe(true);
});
it('ignores a pending capture after a target edit, even when changed back', async () => {
  let resolve!: (value: unknown) => void;
  const api = setup();
  api.capture.mockImplementation(() => new Promise(done => { resolve = done; }));
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  await click('探测 Blender Gateway');
  setCameraTarget();
  fireEvent.click(screen.getByLabelText(/我同意读取并留存/));
  await click('留存 Blender 观察截图');
  fireEvent.change(screen.getByLabelText('Expected frame'), { target: { value: '43' } });
  expect(api.cancel).toHaveBeenCalledWith(api.capture.mock.calls[0][0].requestId);
  fireEvent.change(screen.getByLabelText('Expected frame'), { target: { value: '42' } });
  await act(async () => resolve({ evidenceId: original.id }));
  fireEvent.change(screen.getByLabelText('Blender 观察复核模型'), { target: { value: JSON.stringify(['c', 'v']) } });
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
  expect(api.review).not.toHaveBeenCalled();
});
it.each(['camera', 'viewport'])('disables review when another tab adds a different camera with the same PNG: %s mode', async mode => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  if (mode === 'camera') setCameraTarget();
  api.list.mockResolvedValue([mode === 'camera' ? cameraOriginal : original]);
  await startReview();
  expect(api.review).toHaveBeenCalledTimes(1);
  api.list.mockResolvedValue([mode === 'camera' ? cameraOriginal : original, {
    ...cameraOriginal, id: 'other-tab', createdAt: '2027-01-01', observation: {
      ...cameraOriginal.observation!, sampleFingerprint: 'b'.repeat(64),
      sample: { ...cameraOriginal.observation!.sample!, camera: 'Camera B' },
    },
  }]);
  await click('刷新 Blender 观察记录');
  fireEvent.click(screen.getByLabelText(/我确认所选模型/));
  await click('复核最新 Blender 原始观察');
  expect(api.review).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '复核最新 Blender 原始观察' }).hasAttribute('disabled')).toBe(true);
});
it.each(['id', 'camera', 'frame', 'viewport'])('does not bind a postcapture record with mismatching %s', async mismatch => {
  const api = setup();
  render(<BlenderGatewayEvidencePanel {...api} nodeId="n" models={[model]}/>);
  if (mismatch !== 'viewport') setCameraTarget();
  const record = structuredClone(cameraOriginal);
  if (mismatch === 'id') record.id = 'different-capture';
  if (mismatch === 'camera') record.observation!.sample!.camera = 'Camera B';
  if (mismatch === 'frame') record.observation!.sample!.frame = 43;
  api.list.mockResolvedValue([record]);
  await startReview();
  expect(api.review).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '复核最新 Blender 原始观察' }).hasAttribute('disabled')).toBe(true);
});
it('shows gateway camera sample metadata as frame indices, not seconds or a full scene fingerprint', async () => {
  const api = setup();
  api.list.mockResolvedValue([{ ...original, observation: { ...original.observation!, view: 'camera', cameraAndTime: 'gateway_reported', sceneFingerprint: null, sampleFingerprint: 'f'.repeat(64), sample: { camera: 'Actual Camera', frame: 42, viewMatrix: [], width: 800, height: 600, previewOnly: true, dofIgnored: true, motionBlurIgnored: true } } }]);
  render(<SceneReviewHistory {...api} nodeId="n"/>);
  const metadata = await screen.findByText(/来源：Gateway 提供/);
  expect(metadata.textContent).toContain('Actual Camera');
  expect(metadata.textContent).toContain('帧索引 42');
  expect(metadata.textContent).toContain('800 × 600');
  expect(metadata.textContent).toContain('ffffffffffffffff');
  expect(metadata.textContent).toContain('完整场景指纹不可用');
  expect(metadata.textContent).not.toContain('镜头与时间未知');
});
