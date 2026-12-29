import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { NodeAutomationTask } from '../../canvas/execution/nodeAutomationTypes';
import { useFullSceneAutomation } from '../videoStudio/modeling/useFullSceneAutomation';
import { NodeAgentTaskDialog } from '../videoStudio/agents/NodeAgentTaskDialog';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const model = { engine: 'pi' as const, model: { provider: 'explicit', id: 'chosen' }, thinkingLevel: 'high' as const };
const policy = { maxRepairs: 3, maxToolCalls: 32, maxDurationMs: 2400000 };
function setup(capabilityId = 'image.generate') {
  const project = createEmptyVideoProject({ id: 'p', title: 'P', prompt: 'original brief', createdAt: 'now', initialRevisionId: 'r1' });
  project.graph.nodes.push({ id: 'n', title: 'Node', capabilityId, capabilityVersion: '1', position: { x: 0, y: 0 }, params: { prompt: 'original target' }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [], providerBinding: { connectionId: 'media', modelId: 'fixed', operationId: 'fixed-op' } });
  const task: NodeAutomationTask = { kind: 'node', id: 'task', projectId: 'p', nodeId: 'n', baseRevision: 'r1', currentRevision: 'r1', status: 'running', phase: 'rendering', toolCalls: 0, repairs: 0, modelCalls: 0, policy, history: [], createdAt: 'now', updatedAt: 'now' };
  const get = vi.fn().mockResolvedValue(undefined), oldGet = vi.fn(), start = vi.fn().mockResolvedValue(task), cancel = vi.fn().mockResolvedValue(undefined);
  const bridge = { startNodeAgentTask: start, getNodeAgentTask: get, cancelNodeAgentTask: cancel, getFullSceneAutomation: oldGet } as unknown as VideoStudioBridge;
  const flush = vi.fn().mockResolvedValue(true), adopt = vi.fn().mockResolvedValue(project), onBusy = vi.fn();
  return { project, bridge, get, oldGet, start, cancel, flush, adopt, onBusy, task };
}
it.each(['scope', 'model'] as const)('one consent authorizes fixed presets and real images, resets on %s changes and starts one scoped task', async change => {
  const api = setup();
  function Harness({ changed = false }: { changed?: boolean }) {
    const project = changed && change === 'scope' ? { ...api.project, headRevision: 'r2' } : api.project;
    const chosen = changed && change === 'model' ? { ...model, model: { ...model.model, id: 'other' } } : model;
    const controller = useFullSceneAutomation({ ...api, project, ready: true });
    return <NodeAgentTaskDialog project={project} nodeId="n" controller={controller} model={chosen} modelControls={<p>Explicit model picker</p>} onClose={() => {}} onSelect={() => {}} onHistory={() => {}}/>;
  }
  const view = render(<Harness/>); await waitFor(() => expect(api.get).toHaveBeenCalled());
  const button = screen.getByRole('button', { name: '开始处理' });
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByLabelText('固定任务路由').textContent).toContain('media / fixed / fixed-op');
  expect(screen.queryByRole('checkbox')).toBeNull(); expect(screen.queryByRole('spinbutton')).toBeNull();
  view.rerender(<Harness changed/>);
  expect(api.start).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(api.start).toHaveBeenCalledTimes(1));
  expect(api.start).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', baseRevision: change === 'scope' ? 'r2' : 'r1', ...model, model: change === 'model' ? { ...model.model, id: 'other' } : model.model, policy, maxGenerations: 3, confirmedExecution: true, confirmedImageInput: true, confirmedAutoApply: true });
  expect(api.oldGet).not.toHaveBeenCalled();
});
it('uses the same scene task entry to create from blank with one consent and a fixed model', async () => {
  const api = setup('model.generate');
  const sceneStart = vi.fn().mockResolvedValue({ ...api.task, kind: 'blender', phase: 'creating' });
  Object.assign(api.bridge, { startFullSceneAutomation: sceneStart, getFullSceneAutomation: vi.fn().mockResolvedValue(undefined), cancelFullSceneAutomation: vi.fn() });
  function Harness() { const controller = useFullSceneAutomation({ ...api, ready: true }); return <NodeAgentTaskDialog project={api.project} nodeId="n" controller={controller} model={model} modelControls={<p>Fixed model picker</p>} onClose={() => {}} onSelect={() => {}} onHistory={() => {}}/>; }
  render(<Harness/>); await waitFor(() => expect(api.get).toHaveBeenCalled());
  const button = screen.getByRole('button', { name: '开始创作视频' });
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByText(/同一 Agent 会话.*完整 Blender Python.*看图修改/)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByRole('spinbutton')).toBeNull();
  fireEvent.click(button);
  await waitFor(() => expect(sceneStart).toHaveBeenCalledTimes(1));
  expect(sceneStart).toHaveBeenCalledWith(expect.objectContaining({ creationMode: 'blank', settingsMode: 'agent', model: model.model }));
  expect(sceneStart.mock.calls[0][0]).not.toHaveProperty('planHash');
  expect(api.start).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toContain('从空白创作');
});
it('keeps blank-session identity after the first source appears, but offers revision for the next task', async () => {
  vi.useFakeTimers();
  const api = setup('model.generate');
  const sceneTask = { ...api.task, kind: 'blender', creationMode: 'blank' as const, phase: 'reviewing' as const };
  api.get.mockResolvedValue(sceneTask);
  Object.assign(api.bridge, { startFullSceneAutomation: vi.fn(), getFullSceneAutomation: vi.fn(), cancelFullSceneAutomation: vi.fn() });
  function Harness({ project = api.project }) { const controller = useFullSceneAutomation({ ...api, project, ready: true }); return <NodeAgentTaskDialog project={project} nodeId="n" controller={controller} model={model} modelControls={null} onClose={() => {}} onSelect={() => {}} onHistory={() => {}}/>; }
  const view = render(<Harness/>); await act(async () => {});
  const withSource = structuredClone(api.project);
  withSource.graph.nodes[0].params.modelingPlan = { version: 2, kind: 'blender-program', title: 'First program', script: 'import bpy', durationSeconds: 8, fps: 24, output: { resolution: '720p', aspectRatio: '16:9' } };
  view.rerender(<Harness project={withSource}/>);
  expect(screen.getByRole('heading', { name: '从空白创作并生成视频' })).toBeTruthy();
  expect(screen.getByText(/同一 Agent 会话.*看图修改/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '继续修订视频' })).toBeNull();
  api.get.mockResolvedValue({ ...sceneTask, status: 'needs_attention', phase: 'finished', settling: true });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByRole('heading', { name: '从空白创作并生成视频' })).toBeTruthy();
  api.get.mockResolvedValue({ ...sceneTask, status: 'needs_attention', phase: 'finished', settling: false });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.queryByRole('heading', { name: '从空白创作并生成视频' })).toBeNull();
  expect(screen.getByRole('button', { name: '继续修订视频' })).toBeTruthy();
  expect(screen.getByText(/下一次任务将继续修订已有源码/)).toBeTruthy();
  expect(api.start).not.toHaveBeenCalled();
});
it.each(['asset.import', 'code.video', 'timeline.compose'])('%s has the same entry and explicitly explains manual handoff', async capabilityId => {
  const api = setup(capabilityId); delete api.project.graph.nodes[0].providerBinding;
  function Harness() { const controller = useFullSceneAutomation({ ...api, ready: true }); return <NodeAgentTaskDialog project={api.project} nodeId="n" controller={controller} model={model} modelControls={null} onClose={() => {}} onSelect={() => {}} onHistory={() => {}}/>; }
  render(<Harness/>); await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.getByRole('dialog', { name: '节点 Agent 任务' })).toBeTruthy();
  expect(screen.getByText(/其余本地步骤按提示交接/)).toBeTruthy();
  expect(screen.getByText(/不会把链接、元数据或抽样帧当作全片验收/)).toBeTruthy();
  expect(api.start).not.toHaveBeenCalled();
});
it('generic recovery adopts Host revisions and CAS conflict cancels the exact task with no second poller', async () => {
  vi.useFakeTimers();
  const api = setup(); api.get.mockResolvedValue({ ...api.task, currentRevision: 'r2' });
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true }));
  await act(async () => {});
  expect(api.adopt).toHaveBeenCalledWith('p', 'r1', 'r2');
  api.get.mockResolvedValue({ ...api.task, currentRevision: 'r3' }); api.adopt.mockRejectedValue(Error('dirty local edits'));
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(api.cancel).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', taskId: 'task' });
  expect(hook.result.current.error).toContain('dirty local edits');
  expect(api.oldGet).not.toHaveBeenCalled(); expect(api.start).not.toHaveBeenCalled();
});
it('restores finished records as history without reverting or cancelling newer local work', async () => {
  const api = setup(); api.get.mockResolvedValue({ ...api.task, status: 'completed', currentRevision: 'old-revision', settling: false });
  function Harness() { const controller = useFullSceneAutomation({ ...api, ready: true }); return <NodeAgentTaskDialog project={api.project} nodeId="n" controller={controller} model={model} modelControls={null} onClose={() => {}} onSelect={() => {}} onHistory={() => {}}/>; }
  render(<Harness/>); await screen.findByText(/显示的是旧版本任务记录/); expect(api.adopt).not.toHaveBeenCalled(); expect(api.cancel).not.toHaveBeenCalled(); expect(api.start).not.toHaveBeenCalled();
});
it('cancelling during flush or changed project prevents native start and keeps one global busy lock', async () => {
  const api = setup(); let finish!: (ok: boolean) => void;
  api.flush.mockReturnValue(new Promise<boolean>(resolve => { finish = resolve; }));
  const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true }));
  await waitFor(() => expect(hook.result.current.busy).toBe(false));
  let pending!: Promise<void>;
  act(() => { pending = hook.result.current.startNode('n', model, policy, 1); });
  await act(async () => { await hook.result.current.stop(); finish(true); await pending; });
  expect(api.start).not.toHaveBeenCalled();
});
it('rejects generation and policy budgets outside explicit limits before flush', async () => {
  const api = setup(); const hook = renderHook(() => useFullSceneAutomation({ ...api, ready: true }));
  await waitFor(() => expect(hook.result.current.busy).toBe(false));
  for (const [maxGenerations, taskPolicy] of [[0, policy], [5, policy], [1, { ...policy, maxToolCalls: 65 }], [1, { ...policy, maxRepairs: 7 }], [1, { ...policy, maxDurationMs: 59999 }], [1, { ...policy, maxDurationMs: 3600001 }]] as const) {
    await act(async () => { await hook.result.current.startNode('n', model, taskPolicy, maxGenerations); });
  }
  expect(api.flush).not.toHaveBeenCalled(); expect(api.start).not.toHaveBeenCalled();
});
it.each(['scope','model'] as const)('single-click authorization is revoked when %s changes while saving',async change=>{
  const api=setup();
  let finish!:(ok:boolean)=>void;
  api.flush.mockReturnValue(new Promise<boolean>(resolve=>{finish=resolve;}));
  function Harness({changed=false}){
    const project=changed && change==='scope'?{...api.project,headRevision:'r2'}:api.project;
    const chosen=changed && change==='model'?{...model,model:{...model.model,id:'other'}}:model;
    const controller=useFullSceneAutomation({...api,project,ready:true});
    return <NodeAgentTaskDialog project={project} nodeId="n" controller={controller} model={chosen} modelControls={null} onClose={()=>{}} onSelect={()=>{}} onHistory={()=>{}}/>;
  }
  const view=render(<Harness/>);
  await waitFor(()=>expect(api.get).toHaveBeenCalled());
  const start=screen.getByRole('button',{name:'开始处理'});
  fireEvent.click(start);fireEvent.click(start);
  await waitFor(()=>expect(api.flush).toHaveBeenCalledTimes(1));
  view.rerender(<Harness changed/>);
  await act(async()=>{finish(true);});
  expect(api.start).not.toHaveBeenCalled();
});

it('rechecks lost status without overlapping reads, starting work, or accepting another task',async()=>{
  const api=setup();
  api.get.mockRejectedValueOnce(Error('unavailable'));
  const hook=renderHook(()=>useFullSceneAutomation({...api,ready:true}));
  await waitFor(()=>expect(hook.result.current.lookupFailed).toBe(true));
  expect(hook.result.current.busy).toBe(true);
  api.get.mockResolvedValue(api.task);
  await act(async()=>{hook.result.current.recheck();hook.result.current.recheck();});
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(hook.result.current.lookupFailed).toBe(false);
  api.get.mockResolvedValue({...api.task,id:'foreign',status:'completed'});
  await act(async()=>hook.result.current.recheck());
  expect(hook.result.current.lookupFailed).toBe(true);
  expect(hook.result.current.task?.id).toBe('task');
  expect(hook.result.current.busy).toBe(true);
  api.get.mockResolvedValue({...api.task,status:'needs_attention',phase:'finished'});
  await act(async()=>hook.result.current.recheck());
  expect(hook.result.current.busy).toBe(false);
  expect(api.get).toHaveBeenLastCalledWith({projectId:'p',nodeId:'n',taskId:'task'});
  expect(api.start).not.toHaveBeenCalled();expect(api.cancel).not.toHaveBeenCalled();
});
