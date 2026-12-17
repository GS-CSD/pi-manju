import React from 'react';
import { webcrypto } from 'node:crypto';
import { setTimeout as realDelay } from 'node:timers/promises';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, sceneReviewContextKey, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import type { FullSceneJob, FullSceneLookup, FullSceneStartInput } from '../../canvas/scene/fullSceneTypes';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { FullScenePanel } from '../videoStudio/modeling/FullScenePanel';
import { createStudioPreviewBridge } from '../videoStudio/previewBridge';

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const model = { engine: 'codex' as const, provider: 'explicit-provider', id: 'chosen-model', name: 'Chosen', thinkingLevel: 'high' as const };
function setup() {
  const project = createEmptyVideoProject({ id: 'p', title: 'P', prompt: 'P', createdAt: 'now', initialRevisionId: 'r1' });
  project.graph.nodes.push({ id: 'n', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 },
    params: { modelingPlan: { version: 2, kind: 'blender-program', title: 'Full scene', script: 'import bpy\n# <b>untrusted</b>', durationSeconds: 8, fps: 24, output: { resolution: '720p', aspectRatio: '16:9' } } },
    inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  const job: FullSceneJob = { id: 'run-1', projectId: 'p', nodeId: 'n', baseRevision: 'r1', planHash: '', contextKey: sceneReviewContextKey(project, 'n'),
    status: 'succeeded', createdAt: '2026-01-01', updatedAt: '2026-01-02', files: { blend: '/studio-media/p/run-1/scene.blend', start: '/studio-media/p/run-1/start.png', middle: '/studio-media/p/run-1/middle.png', end: '/studio-media/p/run-1/end.png' } };
  const start = vi.fn(async (input: FullSceneStartInput) => { job.planHash = input.planHash; return { ...job }; });
  const get = vi.fn(async (input: FullSceneLookup): Promise<FullSceneJob | undefined> => input.runId ? { ...job } : undefined);
  const cancel = vi.fn(async () => {});
  const review = vi.fn(async () => ({ request: 'Review actual frames', reply: { text: '<b>single round</b>', model: 'chosen-model', engine: 'codex' as const }, job: { ...job, review: { requestId: 'review-1', status: 'completed' as const, text: '<b>single round</b>', model: 'chosen-model', engine: 'codex' as const, createdAt: 'now' } } }));
  const bridge = { startFullScene: start, getFullScene: get, cancelFullScene: cancel, reviewFullScene: review } as unknown as VideoStudioBridge;
  return { project, node: project.graph.nodes[0], bridge, job, start, get, cancel, review };
}
async function flushPending() { await act(async () => { await realDelay(10); }); }
async function execute() {
  fireEvent.click(screen.getByLabelText('允许在本机隔离环境运行此场景并渲染三帧'));
  fireEvent.click(screen.getByRole('button', { name: '渲染预览' }));
  await flushPending();
}
async function review() {
  fireEvent.click(screen.getByLabelText(/我确认所选模型支持图片输入/));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复核实际渲染（三帧）' })); });
}
it('reports a review deadline without blaming the selected model or automatically retrying',async()=>{
  const api=setup();api.review.mockRejectedValueOnce(Error('FULL_SCENE_REVIEW_TIMEOUT'));
  render(<FullScenePanel {...api} reviewModel={model}/>);await execute();await review();await flushPending();
  expect(screen.getByRole('alert').textContent).toContain('已超时并停止，未自动重试或更换模型');
  expect(api.review).toHaveBeenCalledTimes(1);expect(screen.getAllByRole('img')).toHaveLength(3);
  expect((screen.getByLabelText(/我确认所选模型支持图片输入/) as HTMLInputElement).checked).toBe(false);
});
it('requires explicit script review, hashes canonical plan, displays only real succeeded frames and native blend', async () => {
  const api = setup();
  render(<FullScenePanel {...api} reviewModel={model}/>);
  expect(screen.queryByText(/import bpy/)).toBeNull();
  expect(document.querySelector('b')).toBeNull();
  expect(screen.getByRole('button', { name: '渲染预览' }).hasAttribute('disabled')).toBe(true);
  expect(api.start).not.toHaveBeenCalled(); expect(api.review).not.toHaveBeenCalled();
  await execute();
  const hash = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(sceneReviewPlanKey(api.node.params.modelingPlan)))).toString('hex');
  expect(api.start).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', baseRevision: 'r1', planHash: hash, confirmedExecution: true });
  expect(screen.getAllByRole('img').map(image => image.getAttribute('src'))).toEqual([api.job.files!.start, api.job.files!.middle, api.job.files!.end]);
  expect(screen.getByRole('link', { name: '下载 scene.blend 工程' }).getAttribute('href')).toBe(api.job.files!.blend);
  expect(screen.getByText(/宿主独立 Blender 渲染 · 7.958 秒/)).toBeTruthy();
  expect(screen.getByText(/宿主独立 Blender 渲染 · 3.958 秒/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '复核实际渲染（三帧）' }).hasAttribute('disabled')).toBe(true);
});
it.each(['false', 'reject'] as const)('blocks execution when flush fails: %s', async failure => {
  const api = setup(); const busy = vi.fn();
  const flush = failure === 'false' ? vi.fn().mockResolvedValue(false) : vi.fn().mockRejectedValue(Error('private save failure'));
  render(<FullScenePanel {...api} flush={flush} onBusyChange={busy}/>);
  await execute();
  expect(flush).toHaveBeenCalledTimes(1); expect(api.start).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe('当前场景尚未保存，无法执行。');
  expect(busy).toHaveBeenLastCalledWith(false);
});
it('waits for successful flush before calling the native start', async () => {
  const api = setup(); let resolve!: (saved: boolean) => void;
  const flush = vi.fn(() => new Promise<boolean>(done => { resolve = done; }));
  render(<FullScenePanel {...api} flush={flush}/>); await execute();
  expect(flush).toHaveBeenCalledTimes(1); expect(api.start).not.toHaveBeenCalled();
  await act(async () => { resolve(true); }); await flushPending();
  expect(api.start).toHaveBeenCalledTimes(1);
});
it.each(['scope', 'cancel', 'unmount'] as const)('ignores late flush after %s invalidation', async invalidation => {
  const api = setup(); let resolve!: (saved: boolean) => void;
  const flush = vi.fn(() => new Promise<boolean>(done => { resolve = done; }));
  const view = render(<FullScenePanel {...api} flush={flush}/>); await execute();
  if (invalidation === 'scope') {
    const changed = structuredClone(api.project); changed.headRevision = 'r2';
    view.rerender(<FullScenePanel {...api} project={changed} node={changed.graph.nodes[0]} flush={flush}/>);
  } else if (invalidation === 'cancel') {
    fireEvent.click(screen.getByRole('button', { name: '取消本次操作' }));
  } else view.unmount();
  await act(async () => { resolve(true); }); await flushPending();
  expect(api.start).not.toHaveBeenCalled(); expect(api.cancel).not.toHaveBeenCalled();
});
it('shows bounded auxiliary source location for a failed program, not a successful render',async()=>{
  const api=setup();api.job.status='failed';api.job.diagnostic={stage:'build',exception:'AttributeError',line:42};
  render(<FullScenePanel {...api}/>);await execute();
  expect(screen.getByRole('alert').textContent).toContain('源码第 42 行');
  expect(screen.getByRole('alert').textContent).toContain('AttributeError');
  expect(screen.queryAllByRole('img')).toHaveLength(0);
});
it('reports a rejected review handoff without discarding the completed evidence', async () => {
  const api = setup();
  render(<FullScenePanel {...api} reviewModel={model} onReviewResult={()=>{throw Error('private callback detail');}}/>);
  await execute(); await review();
  expect(screen.getByRole('alert').textContent).toContain('复核建议未接入草案');
  expect(screen.queryByText('private callback detail')).toBeNull();
  expect(screen.getAllByRole('img')).toHaveLength(3);
  expect(api.cancel).not.toHaveBeenCalled();
});
it('reviews once with the explicitly selected model, independently confirms images, and returns proposal only via callback', async () => {
  const api = setup(); const callback = vi.fn();
  render(<FullScenePanel {...api} reviewModel={model} onReviewResult={callback}/>);
  await execute(); await review();
  expect(api.review).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', nodeId: 'n', runId: 'run-1', engine: 'codex', model: { provider: 'explicit-provider', id: 'chosen-model' }, thinkingLevel: 'high', confirmedImageInput: true }));
  expect(callback).toHaveBeenCalledTimes(1);
  expect(screen.getByText('<b>single round</b>').tagName).toBe('PRE');
  expect(document.querySelector('b')).toBeNull();
  expect(api.start).toHaveBeenCalledTimes(1); expect(api.review).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText(/我确认所选模型支持图片输入/) as HTMLInputElement).checked).toBe(false);
});
it('explains missing model and leaves action disabled rather than silently selecting a model', async () => {
  const api = setup(); render(<FullScenePanel {...api}/>); await execute();
  expect(screen.getByText(/未选择。请先在原模型选择器/)).toBeTruthy();
  expect(screen.getByLabelText(/我确认所选模型支持图片输入/).hasAttribute('disabled')).toBe(true);
  expect(api.review).not.toHaveBeenCalled();
});
it('hides previous results and clears consents immediately on script/revision/project changes without cancelling completed assets', async () => {
  const api = setup(); const view = render(<FullScenePanel {...api} reviewModel={model}/>); await execute();
  fireEvent.click(screen.getByLabelText(/我确认所选模型支持图片输入/));
  const changed = structuredClone(api.project); changed.headRevision = 'r2'; changed.graph.nodes[0].params.modelingPlan = { ...changed.graph.nodes[0].params.modelingPlan as object, script: 'new program' };
  view.rerender(<FullScenePanel {...api} project={changed} node={changed.graph.nodes[0]} reviewModel={model}/>);
  expect(screen.queryAllByRole('img')).toHaveLength(0);
  expect((screen.getByLabelText(/允许在本机隔离环境运行/) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByLabelText(/我确认所选模型支持图片输入/) as HTMLInputElement).checked).toBe(false);
  expect(api.cancel).not.toHaveBeenCalled();
  view.unmount(); expect(api.cancel).not.toHaveBeenCalled();
});
it('cancels a late owned start on navigation and never displays cross-project results', async () => {
  const api = setup(); let resolve!: (job: FullSceneJob) => void;
  api.start.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const view = render(<FullScenePanel {...api}/>); await execute();
  const changed = structuredClone(api.project); changed.id = 'other-project';
  view.rerender(<FullScenePanel {...api} project={changed}/>);
  await act(async () => { resolve({ ...api.job, status: 'running' }); });
  expect(api.cancel).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', runId: 'run-1' });
  expect(screen.queryAllByRole('img')).toHaveLength(0);
});
it('polls running jobs without claiming rendered, cancels on unmount, and drops a late get', async () => {
  const api = setup(); api.job.status = 'running'; let resolve!: (job: FullSceneJob) => void;
  api.get.mockImplementation(async input => input.runId ? new Promise<FullSceneJob>(done => { resolve = done; }) : undefined);
  vi.useFakeTimers();
  const view = render(<FullScenePanel {...api}/>); await execute();
  expect(screen.queryAllByRole('img')).toHaveLength(0); expect(screen.queryByText(/实际三帧渲染成功/)).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(api.get).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', runId: 'run-1' });
  view.unmount(); expect(api.cancel).toHaveBeenCalledTimes(1);
  await act(async () => { resolve({ ...api.job, status: 'succeeded' }); });
});
it('native cancel interrupts review, ignores late reply, and clears busy on unmount with unstable callback identities', async () => {
  const api = setup(); const callback = vi.fn(); const busy = vi.fn(); let resolve!: (value: Awaited<ReturnType<typeof api.review>>) => void;
  const result = await api.review(); api.review.mockClear(); api.review.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const view = render(<FullScenePanel {...api} reviewModel={model} onReviewResult={callback} onBusyChange={value => busy(value)}/>);
  await execute(); await review();
  view.rerender(<FullScenePanel {...api} reviewModel={model} onReviewResult={callback} onBusyChange={value => busy(value)}/>);
  fireEvent.click(screen.getByRole('button', { name: '取消本次操作' }));
  expect(api.cancel).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', runId: 'run-1' });
  await act(async () => { resolve(result); });
  expect(callback).not.toHaveBeenCalled(); expect(screen.queryByText('<b>single round</b>')).toBeNull();
  view.unmount(); expect(busy).toHaveBeenLastCalledWith(false);
});
it('cancels native review on model change and never substitutes the new model into an existing request', async () => {
  const api = setup(); api.review.mockImplementationOnce(() => new Promise(() => {}));
  const view = render(<FullScenePanel {...api} reviewModel={model}/>); await execute(); await review();
  view.rerender(<FullScenePanel {...api} reviewModel={{ ...model, id: 'different' }}/>);
  expect(api.cancel).toHaveBeenCalledTimes(1);
  expect(api.review).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '复核实际渲染（三帧）' }).hasAttribute('disabled')).toBe(true);
});
it('uses generic errors, rejects mismatched runs, and never displays raw host errors or failed assets', async () => {
  const api = setup(); api.start.mockRejectedValueOnce(Error('/private/secret raw script traceback'));
  render(<FullScenePanel {...api}/>); await execute();
  expect(screen.getByRole('alert').textContent).not.toMatch(/private|traceback/);
  api.job.status = 'failed'; api.job.error = 'RAW HOST ERROR'; await execute();
  expect(screen.queryAllByRole('img')).toHaveLength(0); expect(screen.queryByText('RAW HOST ERROR')).toBeNull();
  api.job.status = 'succeeded'; api.job.projectId = 'another'; await execute();
  expect(screen.queryAllByRole('img')).toHaveLength(0);
});
it('honors disabled and rejects invalid plans without executing', async () => {
  const api = setup(); const view = render(<FullScenePanel {...api} disabled/>);
  expect(screen.getByLabelText(/允许在本机隔离环境运行/).hasAttribute('disabled')).toBe(true);
  api.node.params.modelingPlan = { version: 1 }; view.rerender(<FullScenePanel {...api}/>);
  expect(screen.getByText('当前节点没有有效的完整场景程序。')).toBeTruthy(); expect(api.start).not.toHaveBeenCalled();
});
it('bounds polling, cancels its native run at the limit, and does not continue polling', async () => {
  const api = setup(); api.job.status = 'running'; vi.useFakeTimers();
  render(<FullScenePanel {...api}/>); await execute();
  for (let count = 0; count < 601; count++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  }
  expect(api.get).toHaveBeenCalledTimes(601); expect(api.cancel).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert').textContent).toContain('等待渲染超时');
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(api.get).toHaveBeenCalledTimes(601);
});
it('bounds wall time even when a get call never resolves', async () => {
  const api = setup(); api.job.status = 'running'; api.get.mockImplementation(async input => input.runId ? new Promise<FullSceneJob>(() => {}) : undefined); vi.useFakeTimers();
  const busy = vi.fn(); render(<FullScenePanel {...api} onBusyChange={busy}/>); await execute();
  await act(async () => { await vi.advanceTimersByTimeAsync(11 * 60 * 1000); });
  expect(api.get).toHaveBeenCalledTimes(2); expect(api.cancel).toHaveBeenCalledTimes(1);
  expect(busy).toHaveBeenLastCalledWith(false); expect(screen.getByRole('alert').textContent).toContain('等待超时');
});
it('drops cross-project late review replies, cancels native review, and never forwards a stale proposal', async () => {
  const api = setup(); const callback = vi.fn(); const result = await api.review();
  let resolve!: (value: typeof result) => void; api.review.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const view = render(<FullScenePanel {...api} reviewModel={model} onReviewResult={callback}/>); await execute(); await review();
  const changed = structuredClone(api.project); changed.id = 'another-project';
  view.rerender(<FullScenePanel {...api} project={changed} reviewModel={model} onReviewResult={callback}/>);
  await act(async () => { resolve(result); });
  expect(api.cancel).toHaveBeenCalledTimes(1); expect(callback).not.toHaveBeenCalled(); expect(screen.queryAllByRole('img')).toHaveLength(0);
});
it('polls to success, then releases ownership so unmount does not cancel completed assets', async () => {
  const api = setup(); api.job.status = 'running'; vi.useFakeTimers();
  const view = render(<FullScenePanel {...api}/>); await execute(); api.job.status = 'succeeded';
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getAllByRole('img')).toHaveLength(3); view.unmount(); expect(api.cancel).not.toHaveBeenCalled();
});
it.each([['FULL_SCENE_DEVICE_UNAVAILABLE','未切换到 CPU'],['FULL_SCENE_SETTINGS_MISMATCH','未改写原始设置'],['FULL_SCENE_TIMEOUT','未自动降低采样']] as const)('explains %s without silently substituting a render mode',async(error,message)=>{
  const api=setup();api.job.status='failed';api.job.error=error;api.get.mockResolvedValueOnce({...api.job});
  render(<FullScenePanel {...api}/>);await flushPending();
  expect(screen.getByRole('alert').textContent).toContain(message);expect(screen.queryAllByRole('img')).toHaveLength(0);
  expect(api.start).not.toHaveBeenCalled();expect(api.review).not.toHaveBeenCalled();
});
it('shows authored EEVEE settings and original frame numbers instead of a fixed CPU preview label',async()=>{
  const api=setup();api.job.renderSettings={engine:'BLENDER_EEVEE_NEXT',samples:64,frames:[101,196,292],frameStart:101,frameEnd:292,fps:24,fpsBase:1,width:1280,height:720,inputBlendHash:'a'.repeat(64),original:{'render.engine':'BLENDER_EEVEE_NEXT','view.exposure':0.7}};
  api.get.mockResolvedValueOnce({...api.job});
  render(<FullScenePanel {...api}/>);await flushPending();
  expect(screen.getByText(/实际宿主渲染：EEVEE · 64 样本/)).toBeTruthy();
  expect(screen.queryByText(/Cycles CPU/)).toBeNull();
  expect(screen.getByText(/原工程第 101 帧/)).toBeTruthy();expect(screen.getByText(/原工程第 292 帧/)).toBeTruthy();
  expect(screen.getByText(/沿用原工程渲染设置/)).toBeTruthy();expect(api.start).not.toHaveBeenCalled();
});
it('restores current succeeded assets, persisted review and actual host Cycles settings without executing', async () => {
  const api = setup();
  api.job.renderSettings = { engine: 'CYCLES', device: 'CPU', samples: 32, denoise: true, frames: [0, 95, 191], width: 1280, height: 720 };
  api.job.review = { requestId: 'old-review', status: 'completed', text: 'Persisted review', createdAt: 'yesterday' };
  api.get.mockResolvedValueOnce({ ...api.job });
  const view = render(<FullScenePanel {...api} reviewModel={model}/>); await flushPending();
  expect(api.get).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n' });
  expect(screen.getAllByRole('img')).toHaveLength(3); expect(screen.getByText('Persisted review')).toBeTruthy();
  expect(screen.getByText(/实际宿主渲染：Cycles CPU · 32 样本/)).toBeTruthy();
  expect(api.start).not.toHaveBeenCalled(); expect(api.review).not.toHaveBeenCalled();
  view.unmount(); expect(api.cancel).not.toHaveBeenCalled();
});
it.each(['projectId', 'nodeId', 'baseRevision', 'contextKey'] as const)('rejects restored jobs with stale %s', async field => {
  const api = setup(); api.get.mockResolvedValueOnce({ ...api.job, [field]: 'stale' });
  render(<FullScenePanel {...api}/>); await flushPending();
  expect(screen.queryAllByRole('img')).toHaveLength(0); expect(screen.queryByRole('status')).toBeNull();
  expect(api.cancel).not.toHaveBeenCalled();
});
it('shows expandable camera-only evidence separately from beauty and requires consent for comparison review images', async () => {
  const api = setup();
  api.job.files = { ...api.job.files!, cameraStart: '/studio-media/p/run-1/camera-start.png', cameraMiddle: '/studio-media/p/run-1/camera-middle.png', cameraEnd: '/studio-media/p/run-1/camera-end.png' };
  api.get.mockResolvedValueOnce({ ...api.job });
  render(<FullScenePanel {...api} reviewModel={model}/>); await flushPending();
  const details = screen.getByText('相机直出证据（不含后期）').closest('details')!;
  expect(details.open).toBe(false);
  fireEvent.click(screen.getByText('相机直出证据（不含后期）'));
  expect(details.open).toBe(true);
  expect(screen.getByRole('img', { name: '相机直出起始帧（不含后期）' }).getAttribute('src')).toBe(api.job.files.cameraStart);
  expect(screen.getByRole('img', { name: '相机直出中间帧（不含后期）' }).getAttribute('src')).toBe(api.job.files.cameraMiddle);
  expect(screen.getByRole('img', { name: '相机直出末尾帧（不含后期）' }).getAttribute('src')).toBe(api.job.files.cameraEnd);
  expect(screen.getByText(/左侧为相机直出，右侧为作者后期/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '复核实际渲染（三帧）' }).hasAttribute('disabled')).toBe(true);
  expect(api.review).not.toHaveBeenCalled();
  await review(); expect(api.review).toHaveBeenCalledWith(expect.objectContaining({ confirmedImageInput: true }));
});
it('flushes a just-applied source once when recovery races the database autosave',async()=>{
  const api=setup(),flush=vi.fn().mockResolvedValue(true);
  api.get.mockRejectedValueOnce(Error('FULL_SCENE_STALE_CONTEXT')).mockResolvedValueOnce({...api.job});
  render(<FullScenePanel {...api} flush={flush}/>);await flushPending();
  expect(flush).toHaveBeenCalledTimes(1);expect(api.get).toHaveBeenCalledTimes(2);
  expect(screen.getAllByRole('img')).toHaveLength(3);expect(screen.queryByRole('alert')).toBeNull();
  expect(api.start).not.toHaveBeenCalled();expect(api.review).not.toHaveBeenCalled();
});
it('treats an absent persisted job as normal', async () => {
  const api = setup(); render(<FullScenePanel {...api}/>); await flushPending();
  expect(screen.queryByRole('alert')).toBeNull(); expect(screen.queryByRole('status')).toBeNull();
});
it('adopts a restored running job into polling and native cancellation', async () => {
  const api = setup(); api.job.status = 'running'; api.get.mockResolvedValueOnce({ ...api.job }); vi.useFakeTimers();
  const view = render(<FullScenePanel {...api}/>); await flushPending();
  expect(screen.getByRole('status').textContent).toContain('正在执行与渲染');
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(api.get).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', runId: 'run-1' });
  view.unmount(); expect(api.cancel).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', runId: 'run-1' });
});
it('restores context-bound renders even if the future review model changes during lookup',async()=>{
  const api=setup();let resolve!:(job:FullSceneJob)=>void;
  api.get.mockImplementationOnce(()=>new Promise<FullSceneJob>(done=>{resolve=done;}));
  const view=render(<FullScenePanel {...api} reviewModel={model}/>);
  view.rerender(<FullScenePanel {...api} reviewModel={{...model,id:'other',name:'Other model'}}/>);
  await act(async()=>{resolve({...api.job});});
  expect(screen.getAllByRole('img')).toHaveLength(3);
  expect((screen.getByLabelText(/我确认所选模型支持图片输入/) as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText(/Other model/)).toBeTruthy();
  expect(api.review).not.toHaveBeenCalled();
});
it.each(['scope', 'start', 'unmount'] as const)('ignores late persistence lookup after %s change', async change => {
  const api = setup(); let resolve!: (job: FullSceneJob) => void;
  api.get.mockImplementationOnce(() => new Promise<FullSceneJob>(done => { resolve = done; }));
  const view = render(<FullScenePanel {...api} reviewModel={model}/>);
  if (change === 'scope') {
    const project = structuredClone(api.project); project.id = 'new-project';
    view.rerender(<FullScenePanel {...api} project={project} reviewModel={model}/>);
  } else if (change === 'start') {
    await execute();
  } else view.unmount();
  await act(async () => { resolve({ ...api.job, id: 'old-persisted-run' }); });
  expect(screen.queryByText(/old-persisted-run/)).toBeNull();
  if (change === 'start') expect(screen.getByRole('status').textContent).toContain('run-1');
  else expect(screen.queryAllByRole('img')).toHaveLength(0);
  expect(api.cancel).not.toHaveBeenCalled();
});
it('routes all four preview methods through the existing same-origin bridge call', async () => {
  vi.stubGlobal('window', { location: { protocol: 'http:', hostname: '127.0.0.1' } });
  const fetcher = vi.fn(async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ result: undefined }) })); vi.stubGlobal('fetch', fetcher);
  const bridge = createStudioPreviewBridge()!;
  const target = { projectId: 'p', nodeId: 'n', runId: 'run' };
  await bridge.startFullScene!({ projectId: 'p', nodeId: 'n', baseRevision: 'r', planHash: 'hash', confirmedExecution: true });
  await bridge.getFullScene!(target); await bridge.cancelFullScene!(target);
  await bridge.reviewFullScene!({ ...target, requestId: 'req', engine: 'pi', model: { provider: 'p', id: 'm' }, confirmedImageInput: true });
  expect(fetcher.mock.calls.map(call => JSON.parse((call as unknown as [string, RequestInit])[1].body as string).method)).toEqual(['startFullScene', 'getFullScene', 'cancelFullScene', 'reviewFullScene']);
});

it('pairs the corresponding raw and composited frames without starting another render or model review',async()=>{
  const api=setup();
  Object.assign(api.job.files!,{cameraStart:'a.png',cameraMiddle:'b.png',cameraEnd:'c.png'});
  render(<FullScenePanel {...api} reviewModel={model}/>);
  await execute();
  fireEvent.click(screen.getByText('对比相机直出与后期'));
  const split=await screen.findByLabelText('直出画面占比');
  fireEvent.click(screen.getByRole('button',{name:'中间'}));
  fireEvent.change(split,{target:{value:'65'}});
  expect(screen.getByAltText('当前帧后期画面').getAttribute('src')).toBe(api.job.files!.middle);
  expect(screen.getByAltText('当前帧相机直出').getAttribute('src')).toBe('b.png');
  expect(screen.getByAltText('当前帧相机直出').style.clipPath).toBe('inset(0 35% 0 0)');
  expect(api.start).toHaveBeenCalledTimes(1);
  expect(api.review).not.toHaveBeenCalled();
});
