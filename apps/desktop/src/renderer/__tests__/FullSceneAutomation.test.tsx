import React, { useState } from 'react';
import { webcrypto } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, sceneReviewPlanKey, type JsonValue, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { FullSceneAutomationTask } from '../../canvas/scene/fullSceneAutomationTypes';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { FullSceneAutomationControls } from '../videoStudio/modeling/FullSceneAutomationControls';
import { useFullSceneAutomation } from '../videoStudio/modeling/useFullSceneAutomation';

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const model = { engine: 'codex' as const, model: { provider: 'explicit', id: 'chosen' }, thinkingLevel: 'high' as const };
const policy = { maxToolCalls: 32, maxRepairs: 3, maxDurationMs: 2400000 };
const renderConstraints = { engine: 'BLENDER_EEVEE' as const, samples: 64 };
function setup() {
  const project = createEmptyVideoProject({ id: 'p', title: 'P', prompt: 'P', createdAt: 'now', initialRevisionId: 'r1' });
  project.graph.nodes.push({ id: 'n', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 },
    params: { modelingPlan: { version: 2, kind: 'blender-program', title: 'Full scene', script: 'import bpy', durationSeconds: 8, fps: 24, output: { resolution: '720p', aspectRatio: '16:9' } } },
    inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  const task: FullSceneAutomationTask = { id: 'task', projectId: 'p', nodeId: 'n', baseRevision: 'r1', currentRevision: 'r1', status: 'running', phase: 'rendering', toolCalls: 0, modelCalls: 0, repairs: 0, policy, renderConstraints, history: [], createdAt: 'now', updatedAt: 'now' };
  const get = vi.fn<NonNullable<VideoStudioBridge['getFullSceneAutomation']>>().mockResolvedValue(undefined);
  const start = vi.fn().mockResolvedValue(task), cancel = vi.fn().mockResolvedValue({ ...task, status: 'cancelled' });
  const bridge = { startFullSceneAutomation: start, getFullSceneAutomation: get, cancelFullSceneAutomation: cancel } as unknown as VideoStudioBridge;
  const flush = vi.fn().mockResolvedValue(true), adopt = vi.fn(async (_id: string, _expected: string, desired: string) => ({ ...project, headRevision: desired })), onBusy = vi.fn();
  return { project, task, get, start, cancel, bridge, flush, adopt, onBusy };
}
async function settle() { await act(async () => { await delay(10); }); }
async function tick() { await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); }
function approveAndStart() {
  fireEvent.click(screen.getByRole('button', { name: '继续修订视频' }));
}
it('one authorization drives phase polling and two exact host revisions on the same node; dialog close/reopen never restarts or cancels', async () => {
  const api = setup();
  function Harness() {
    const [project, setProject] = useState(api.project), [open, setOpen] = useState(true);
    const controller = useFullSceneAutomation({ ...api, project, ready: true, adopt: async (id, expected, desired) => { const p = await api.adopt(id, expected, desired); setProject(p); return p; } });
    return <><button onClick={() => setOpen(!open)}>dialog</button>{open && <FullSceneAutomationControls controller={controller} nodeId="n" scope={project.headRevision} model={model} modelName="Chosen"/>}</>;
  }
  render(<Harness/>); await settle();
  expect(screen.getByText(/不保证金额封顶/)).toBeTruthy();
  expect(api.start).not.toHaveBeenCalled(); approveAndStart(); await settle();
  const hash = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(sceneReviewPlanKey(api.project.graph.nodes[0].params.modelingPlan)))).toString('hex');
  expect(api.start).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', baseRevision: 'r1', planHash: hash, ...model, policy, settingsMode: 'agent', publishToCanvas:true, confirmedExecution: true, confirmedImageInput: true, confirmedAutoApply: true });
  api.get.mockResolvedValue({ ...api.task, phase: 'repairing', currentRevision: 'r2', repairs: 1 }); await tick();
  expect(api.adopt).toHaveBeenLastCalledWith('p', 'r1', 'r2');
  fireEvent.click(screen.getByText('dialog'));
  api.get.mockResolvedValue({ ...api.task, phase: 'reviewing', currentRevision: 'r3', repairs: 2 }); await tick();
  expect(api.adopt).toHaveBeenLastCalledWith('p', 'r2', 'r3');
  const lastRun = { id: 'run', projectId: 'p', nodeId: 'n', baseRevision: 'r3', planHash: hash, contextKey: '', status: 'succeeded' as const, createdAt: 'now', updatedAt: 'now', files: { blend: '/scene.blend', start: '/a.png', middle: '/b.png', end: '/c.png' }, movie: { status: 'succeeded' as const, runId: 'run', projectId: 'p', nodeId: 'n', video: '/scene.mp4', createdAt: 'now', updatedAt: 'now' } };
  api.get.mockResolvedValue({ ...api.task, currentRevision: 'r3', phase: 'finished', status: 'completed', lastRun }); await tick();
  fireEvent.click(screen.getByText('dialog'));
  expect(screen.getByRole('link', { name: '下载真实 MP4' }).getAttribute('href')).toBe('/scene.mp4');
  expect(screen.getByRole('link', { name: '下载 .blend 工程' })).toBeTruthy();
  expect(api.start).toHaveBeenCalledTimes(1); expect(api.cancel).not.toHaveBeenCalled(); expect(api.adopt).toHaveBeenCalledTimes(2);
});
it.each(['scope', 'model'] as const)('one consent lets Agent decide rendering, resets on %s changes and shows only Host settings as facts', async change => {
  const api = setup();
  function Harness({ scope, chosen }: { scope: string; chosen: typeof model }) {
    const controller = useFullSceneAutomation({ ...api, ready: true });
    return <FullSceneAutomationControls controller={controller} nodeId="n" scope={scope} model={chosen}/>;
  }
  const view = render(<Harness scope="r1" chosen={model}/>); await settle();
  expect(screen.queryByRole('spinbutton')).toBeNull(); expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText(/任务渲染目标/)).toBeNull();
  expect(screen.getByText(/已有可信设置不暗降/)).toBeTruthy();
  view.rerender(<Harness scope={change === 'scope' ? 'r2' : 'r1'} chosen={change === 'model' ? { ...model, model: { ...model.model, id: 'other' } } : model}/>);
  expect(api.start).not.toHaveBeenCalled();
  approveAndStart(); await settle();
  expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ settingsMode: 'agent', policy }));
  expect(api.start.mock.calls[0][0]).not.toHaveProperty('renderConstraints');
  expect(screen.getByText(/任务渲染目标：BLENDER_EEVEE · 最低采样 64/)).toBeTruthy();
});
it('shows separate persisted model request usage and a zero fallback for legacy journals', async () => {
  const api = setup(); api.get.mockResolvedValue({ ...api.task, toolCalls: 4, modelCalls: 5 });
  function Harness() { const controller = useFullSceneAutomation({ ...api, ready: true }); return <FullSceneAutomationControls controller={controller} nodeId="n" scope="r1" model={model}/>; }
  render(<Harness/>); await settle();
  expect(screen.getByRole('status').textContent).toContain('模型请求 5/33');
  expect(screen.getByRole('status').textContent).toContain('工具 4/32');
  Reflect.deleteProperty(api.task, 'modelCalls'); api.get.mockResolvedValue(api.task); await tick();
  expect(screen.getByRole('status').textContent).toContain('模型请求 0/33');
});
it('starts a truly blank modeling node without hashing a nonexistent plan', async () => {
  const api = setup(); delete api.project.graph.nodes[0].params.modelingPlan;
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  await act(async () => { await hook.result.current.startSceneAuto('n', model); });
  expect(api.start).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', baseRevision: 'r1', creationMode: 'blank', settingsMode: 'agent', ...model, policy, publishToCanvas:true, confirmedExecution: true, confirmedImageInput: true, confirmedAutoApply: true });
  expect(hook.result.current.error).toBe('');
});
it.each(['goal', 'node', 'plan', 'model', 'stop'] as const)('blank creation rechecks its authorization after flush: %s', async change => {
  const api = setup(); delete api.project.graph.nodes[0].params.modelingPlan;
  let finish!: (ok: boolean) => void;
  api.flush.mockReturnValue(new Promise<boolean>(resolve => { finish = resolve; }));
  let authorized = true;
  const hook = renderHook(({ project }) => useFullSceneAutomation({ ...api, project, ready: true }), { initialProps: { project: api.project } }); await settle();
  let pending!: Promise<void>;
  act(() => { pending = hook.result.current.startSceneAuto('n', model, () => authorized); }); await settle();
  expect(api.flush).toHaveBeenCalledTimes(1);
  const changed = structuredClone(api.project);
  if (change === 'goal') changed.brief.prompt = 'different goal';
  if (change === 'node') changed.graph.nodes[0].params.sourceRequest = 'different target';
  if (change === 'plan') changed.graph.nodes[0].params.modelingPlan = { version: 1 };
  if (['goal', 'node', 'plan'].includes(change)) hook.rerender({ project: changed });
  if (change === 'model') authorized = false;
  if (change === 'stop') await act(async () => { await hook.result.current.stop(); });
  await act(async () => { finish(true); await pending; });
  expect(api.start).not.toHaveBeenCalled();
});
it.each<JsonValue>([null, { version: 1 }, { version: 2, kind: 'blender-program' }])('never treats a present unsupported modeling plan as blank: %j', async modelingPlan => {
  const api = setup(); api.project.graph.nodes[0].params.modelingPlan = modelingPlan;
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  await act(async () => { await hook.result.current.startSceneAuto('n', model); });
  expect(api.start).not.toHaveBeenCalled(); expect(api.flush).not.toHaveBeenCalled();
  expect(hook.result.current.error).toContain('未按空白任务启动');
});
it('does not create a blank scene for another capability without a plan', async () => {
  const api = setup(); delete api.project.graph.nodes[0].params.modelingPlan; api.project.graph.nodes[0].capabilityId = 'image.generate';
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  await act(async () => { await hook.result.current.startSceneAuto('n', model); });
  expect(api.start).not.toHaveBeenCalled(); expect(api.flush).not.toHaveBeenCalled();
});
it('shows Host program creation events rather than invented draft events', async () => {
  const api = setup(); api.get.mockResolvedValue({ ...api.task, creationMode: 'blank', phase: 'creating', history: [
    { at: 'now', phase: 'creating', code: 'FULL_SCENE_AUTOMATION_PROGRAM_RESERVED' },
    { at: 'now', phase: 'creating', code: 'FULL_SCENE_AUTOMATION_PROGRAM_CREATED' }
  ] });
  function Harness() { const controller = useFullSceneAutomation({ ...api, ready: true }); return <FullSceneAutomationControls controller={controller} nodeId="n" scope="r1" model={model}/>; }
  render(<Harness/>); await settle();
  expect(screen.getByText('已预留完整场景首稿创作')).toBeTruthy();
  expect(screen.getByText('完整 Blender Python 首稿已保存为新版本')).toBeTruthy();
});
it.each([
  ['PROGRAM_REQUIRED', '尚未保存完整场景源码'],
  ['PROGRAM_ALREADY_CREATED', '首稿已创建'],
  ['CREATION_NOT_AUTHORIZED', '未授权从空白创作'],
  ['BLANK_REQUIRED', '节点已有建模计划'],
  ['OUTPUT_CHANGED', '输出规格已改变'],
  ['OUTPUT_UNSUPPORTED', '输出规格暂不支持']
])('shows the Host %s error without hiding it behind a generic message', async (code, message) => {
  const api = setup(); api.get.mockResolvedValue({ ...api.task, status: 'needs_attention', phase: 'finished', error: `FULL_SCENE_AUTOMATION_${code}` });
  function Harness() { const controller = useFullSceneAutomation({ ...api, ready: true }); return <FullSceneAutomationControls controller={controller} nodeId="n" scope="r1" model={model}/>; }
  render(<Harness/>); await settle();
  expect(screen.getByText(new RegExp(message))).toBeTruthy();
  expect(screen.queryByText('任务需要处理，当前版本与产物已保留。')).toBeNull();
});
it('preserves the old explicit Cycles constraints path without adding agent settings mode', async () => {
  const api = setup(); const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  const constraints = { engine: 'CYCLES' as const, samples: 128, device: 'GPU' as const };
  await act(async () => { await hook.result.current.start('n', model, policy, constraints); });
  expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ renderConstraints: constraints }));
  expect(api.start.mock.calls[0][0]).not.toHaveProperty('settingsMode');
});
it.each([{ engine: 'CYCLES' as const, samples: 64 }, { engine: 'BLENDER_EEVEE' as const, samples: 0 }])('still rejects invalid explicit legacy constraints %j rather than falling back to agent mode', async constraints => {
  const api = setup(); const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  await act(async () => { await hook.result.current.start('n', model, policy, constraints); });
  expect(api.flush).not.toHaveBeenCalled(); expect(api.start).not.toHaveBeenCalled(); expect(hook.result.current.error).toContain('明确授权');
});
it.each([false, 'reject'])('never starts on failed flush %s', async failure => {
  const api = setup(); if (failure === false) api.flush.mockResolvedValue(false); else api.flush.mockRejectedValue(Error('save failed'));
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  await act(async () => { await hook.result.current.start('n', model, policy, renderConstraints); });
  expect(api.start).not.toHaveBeenCalled(); expect(hook.result.current.error).toBeTruthy();
});
it('restores only with get, rejects dirty adoption and stops the exact task without force hydration', async () => {
  const api = setup(); api.get.mockResolvedValue({ ...api.task, currentRevision: 'r2' }); api.adopt.mockRejectedValue(Error('保留本地内容'));
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  expect(api.start).not.toHaveBeenCalled(); expect(hook.result.current.error).toContain('保留本地');
  expect(api.cancel).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', taskId: 'task' });
  api.get.mockResolvedValue({ ...api.task, status: 'cancelled', currentRevision: 'r2' }); await tick();
  expect(api.adopt).toHaveBeenCalledTimes(1); expect(hook.result.current.busy).toBe(false);
});
it('discards late replies from old project and wrong tasks; never overlaps project polls', async () => {
  const api = setup(); let resolve!: (value: FullSceneAutomationTask) => void;
  api.get.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const hook = renderHook(({ project }: { project: VideoProject }) => useFullSceneAutomation({ ...api, project, ready: true }), { initialProps: { project: api.project } });
  await tick(); await tick(); expect(api.get).toHaveBeenCalledTimes(1);
  hook.rerender({ project: { ...api.project, id: 'other' } }); await settle();
  await act(async () => { resolve(api.task); }); expect(hook.result.current.task).toBeUndefined(); expect(api.adopt).not.toHaveBeenCalled();
  api.get.mockResolvedValue({ ...api.task, projectId: 'other', nodeId: 'wrong' }); await tick(); expect(hook.result.current.task).toBeUndefined();
});
it.each(['source', 'model', 'stop'] as const)('revalidates authorization after saving before start: %s', async change => {
  const api = setup(); let finish!: (saved: boolean) => void;
  api.flush.mockImplementation(() => new Promise<boolean>(resolve => { finish = resolve; }));
  let authorized = true;
  const hook = renderHook(({ project }) => useFullSceneAutomation({ ...api, project, ready: true }), { initialProps: { project: api.project } });
  await settle(); let pending!: Promise<void>;
  act(() => { pending = hook.result.current.startSceneAuto('n', model, () => authorized); }); await settle();
  expect(api.flush).toHaveBeenCalledTimes(1);
  if (change === 'source') hook.rerender({ project: { ...api.project, headRevision: 'local-r2' } });
  if (change === 'model') authorized = false;
  if (change === 'stop') await act(async () => { await hook.result.current.stop(); });
  await act(async () => { finish(true); await pending; });
  expect(api.start).not.toHaveBeenCalled();
});
it.each(['cancelled', 'completed'] as const)('keeps %s settling locked and polling until the final host revision is safely adopted', async status => {
  const api = setup(); api.get.mockResolvedValue({ ...api.task, status, settling: true });
  function Harness() {
    const controller = useFullSceneAutomation({ ...api, ready: true });
    return <FullSceneAutomationControls controller={controller} nodeId="n" scope="r1" model={model}/>;
  }
  render(<Harness/>); await settle();
  expect(screen.getByRole('status').textContent).toContain('正在收尾已提交的操作');
  expect(api.onBusy).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole('button', { name: '停止自动任务' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '继续修订视频' })).toBeNull();
  expect(api.adopt).not.toHaveBeenCalled();
  api.get.mockResolvedValue({ ...api.task, status, settling: false, currentRevision: 'r2' }); await tick();
  expect(api.adopt).toHaveBeenCalledTimes(1); expect(api.adopt).toHaveBeenCalledWith('p', 'r1', 'r2');
  expect(api.onBusy).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('status').textContent).not.toContain('正在收尾已提交的操作');
  const polls = api.get.mock.calls.length; await tick(); expect(api.get).toHaveBeenCalledTimes(polls);
  expect(api.start).not.toHaveBeenCalled(); expect(api.cancel).not.toHaveBeenCalled();
});
it('terminal settling polls the final revision but preserves dirty local content on adoption refusal', async () => {
  const api = setup(); api.get.mockResolvedValue({ ...api.task, status: 'cancelled', settling: true });
  api.adopt.mockRejectedValue(Error('本地有未保存编辑，已保留本地内容。'));
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  expect(hook.result.current.busy).toBe(true); expect(api.adopt).not.toHaveBeenCalled();
  api.get.mockResolvedValue({ ...api.task, status: 'cancelled', settling: false, currentRevision: 'r2' }); await tick();
  expect(api.adopt).toHaveBeenCalledTimes(1); expect(api.adopt).toHaveBeenCalledWith('p', 'r1', 'r2');
  expect(hook.result.current.error).toContain('保留本地'); expect(hook.result.current.busy).toBe(false);
  const polls = api.get.mock.calls.length; await tick(); expect(api.get).toHaveBeenCalledTimes(polls);
  expect(api.start).not.toHaveBeenCalled();
});
it('user stop uses taskId and nodeId without starting another task', async () => {
  const api = setup(); api.get.mockResolvedValue(api.task);
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true })); await settle();
  await act(async () => { await hook.result.current.stop(); });
  expect(api.cancel).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', taskId: 'task' }); expect(api.start).not.toHaveBeenCalled();
});

it('backs off idle discovery, resumes on focus and tracks a running task every second', async()=>{
  const api=setup();
  const hook=renderHook(()=>useFullSceneAutomation({...api,ready:true}));
  await settle();
  await act(async()=>{await vi.advanceTimersByTimeAsync(10000);});
  expect(api.get).toHaveBeenCalledTimes(1);
  api.get.mockResolvedValue(api.task);
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  expect(hook.result.current.busy).toBe(true);
  await tick();
  expect(api.get).toHaveBeenLastCalledWith({projectId:'p',nodeId:'n',taskId:'task'});
});

it.each(['idle','cancel','revision','authorization','unmount'] as const)('waits for the prior chat without repeating a Blender start (%s)',async change=>{
  const api=setup();delete api.project.graph.nodes[0].params.modelingPlan;
  const state=vi.fn().mockResolvedValue('agent');
  const bridge={...api.bridge,getSceneStartState:state};
  const hook=renderHook(()=>useFullSceneAutomation({...api,bridge,ready:true}));
  await settle();
  let authorized=true, pending!:Promise<void>;
  act(()=>{pending=hook.result.current.startSceneAuto('n',model,()=>authorized);});await settle();
  expect(api.start).not.toHaveBeenCalled();
  expect(hook.result.current.waitingForAgent).toBe(true);
  if(change==='cancel')await act(async()=>hook.result.current.stop());
  if(change==='revision')api.project.headRevision='other';
  if(change==='authorization')authorized=false;
  if(change==='unmount')hook.unmount();
  state.mockResolvedValue('ready');
  await tick();await act(async()=>{await pending;});
  expect(api.start).toHaveBeenCalledTimes(change==='idle'?1:0);
  expect(api.cancel).not.toHaveBeenCalled();
});
it('reconnects to the actual project owner on a start conflict without resubmission',async()=>{
  const api=setup();delete api.project.graph.nodes[0].params.modelingPlan;
  const hook=renderHook(()=>useFullSceneAutomation({...api,ready:true}));await settle();
  api.start.mockRejectedValue(Error('FULL_SCENE_AUTOMATION_BUSY'));api.get.mockResolvedValue(api.task);
  await act(async()=>{await hook.result.current.startSceneAuto('n',model);});
  expect(hook.result.current.task?.id).toBe(api.task.id);
  expect(api.start).toHaveBeenCalledOnce();expect(api.cancel).not.toHaveBeenCalled();
});
it.each(['hung','blocked','lost','race'] as const)('never replays a scene start on %s',async mode=>{
  const api=setup();delete api.project.graph.nodes[0].params.modelingPlan;
  const state=vi.fn().mockResolvedValue(mode==='blocked'?'agent':'ready');
  if(mode==='hung')state.mockImplementation(()=>new Promise(()=>{}));
  api.start.mockRejectedValue(Error(mode==='race'?'FULL_SCENE_AUTOMATION_BUSY':'network disconnected'));
  const bridge={...api.bridge,getSceneStartState:state};
  const hook=renderHook(()=>useFullSceneAutomation({...api,bridge,ready:true}));await settle();
  let pending!:Promise<void>;
  act(()=>{pending=hook.result.current.startSceneAuto('n',model);});
  await settle();
  await act(async()=>{
    if(mode==='blocked')vi.setSystemTime(Date.now()+300001);
    await vi.advanceTimersByTimeAsync(8100);await pending;
  });
  expect(hook.result.current.busy).toBe(false);
  expect(hook.result.current.error).toContain({hung:'超时',blocked:'5 分钟',lost:'network disconnected',race:'未重复启动'}[mode]);
  expect(api.start).toHaveBeenCalledTimes(mode==='lost'||mode==='race'?1:0);
});
