import { useState } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { FullSceneAutomationTask } from '../../canvas/scene/fullSceneAutomationTypes';
import type { StoredStudioProject } from '../../projectDatabase';
import { useProjectDatabase, DATABASE_PENDING_KEY } from '../videoStudio/projects/useProjectDatabase';
const project = () => createEmptyVideoProject({ id: 'p', title: 'Original', prompt: 'test', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r1' });
afterEach(() => { cleanup(); localStorage.clear(); });
function runningTask(): FullSceneAutomationTask {
  return { id: 'task', projectId: 'p', nodeId: 'n', baseRevision: 'r1', currentRevision: 'r1', status: 'running', phase: 'rendering', toolCalls: 0, modelCalls: 0, repairs: 0, renderConstraints: { engine: 'BLENDER_EEVEE', samples: 64 },
    policy: { maxToolCalls: 32, maxRepairs: 3, maxDurationMs: 2400000 }, history: [], createdAt: 'now', updatedAt: 'now' };
}
function setup() {
  const original = project();
  let record: StoredStudioProject = { project: original, version: 1, savedAt: original.updatedAt };
  const get = vi.fn(async () => record), save = vi.fn(async () => { throw Error('CAS conflict'); });
  const bridge = { loadProjectLibrary: vi.fn(async () => ({ projects: [record], activeProjectId: 'p', warnings: [] })), getStoredProject: get, saveStoredProject: save, removeStoredProject: async () => {} } as unknown as VideoStudioBridge;
  return { original, get, save, bridge, host(revision: string, version = 2) { record = { project: { ...original, headRevision: revision }, version, savedAt: original.updatedAt }; return record; } };
}
it('reports a real host failure but does not retain it after disconnecting', async () => {
  const { original, bridge } = setup();
  vi.mocked(bridge.loadProjectLibrary!).mockRejectedValueOnce(new Error('offline'));
  const hook = renderHook((connected: boolean) => useProjectDatabase(original, connected ? bridge : undefined, vi.fn()), { initialProps: true });
  await waitFor(() => expect(hook.result.current.status).toBe('error'));
  expect(hook.result.current.error).toContain('数据库');
  hook.rerender(false);
  expect(hook.result.current).toMatchObject({ enabled: false, status: 'ready', error: '' });
  expect(bridge.loadProjectLibrary).toHaveBeenCalledOnce();
});
it('adopts two exact host revisions through the queue and then persists with the accepted CAS token', async () => {
  const api = setup();
  const hook = renderHook(() => {
    const [value, setValue] = useState(api.original);
    const db = useProjectDatabase(value, api.bridge, setValue, { suspended: true, onUpdate: setValue });
    return { db, value };
  });
  await waitFor(() => expect(hook.result.current.db.status).toBe('ready'));
  api.host('r2'); await act(async () => { await hook.result.current.db.adoptHostRevision('p', 'r1', 'r2'); });
  api.host('r3', 3); await act(async () => { await hook.result.current.db.adoptHostRevision('p', 'r2', 'r3'); });
  expect(hook.result.current.value.headRevision).toBe('r3');
  await act(async () => { await hook.result.current.db.flush(); });
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 3, project: expect.objectContaining({ headRevision: 'r3' }) }));
});
it('dirty editor refuses adoption without advancing token; pagehide preserves backup and original CAS', async () => {
  const api = setup();
  const hook = renderHook(({ value }) => useProjectDatabase(value, api.bridge, () => {}, { suspended: true }), { initialProps: { value: api.original } });
  await waitFor(() => expect(hook.result.current.status).toBe('ready'));
  hook.rerender({ value: { ...api.original, title: 'Local unsaved' } }); api.host('r2');
  await act(async () => { await expect(hook.result.current.adoptHostRevision('p', 'r1', 'r2')).rejects.toThrow('保留本地'); });
  expect(api.get).not.toHaveBeenCalled(); expect(api.save).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new Event('pagehide')); });
  expect(api.save).not.toHaveBeenCalled();
  await act(async () => { await hook.result.current.flush(); });
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 1, project: expect.objectContaining({ title: 'Local unsaved', headRevision: 'r1' }) }));
  expect(JSON.parse(localStorage.getItem(DATABASE_PENDING_KEY)!).project.title).toBe('Local unsaved');
});
it('rejects wrong exact revision and edits made while read is in flight without poisoning the CAS token', async () => {
  const api = setup(); const update = vi.fn();
  const hook = renderHook(({ value }) => useProjectDatabase(value, api.bridge, () => {}, { suspended: true, onUpdate: update }), { initialProps: { value: api.original } });
  await waitFor(() => expect(hook.result.current.status).toBe('ready'));
  api.host('foreign');
  await act(async () => { await expect(hook.result.current.adoptHostRevision('p', 'r1', 'r2')).rejects.toThrow('版本不符'); });
  let finish!: (record: StoredStudioProject) => void; api.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  let pending!: Promise<unknown>;
  act(() => { pending = hook.result.current.adoptHostRevision('p', 'r1', 'r2'); });
  await act(async () => {});
  hook.rerender({ value: { ...api.original, title: 'Changed during read' } });
  await act(async () => { finish(api.host('r2')); await expect(pending).rejects.toThrow('保留本地'); });
  expect(update).not.toHaveBeenCalled();
});
it.each([['running', false], ['cancelled', false], ['running', true], ['cancelled', true]] as const)('initial %s-task recovery (generic=%s) preserves exact Host revision and never starts a task', async (status, generic) => {
  const api = setup(); const hydrate = vi.fn(), start = vi.fn(); let finish!: (task: FullSceneAutomationTask) => void;
  api.bridge.getFullSceneAutomation = vi.fn(() => new Promise<FullSceneAutomationTask>(resolve => { finish = resolve; })); api.bridge.startFullSceneAutomation = start;
  const legacyGet = api.bridge.getFullSceneAutomation;
  if (generic) {
    api.bridge.getNodeAgentTask = async lookup => { const task = await legacyGet(lookup); return task ? { ...task, kind: task.kind ?? 'blender' } : undefined; };
    api.bridge.getFullSceneAutomation = vi.fn();
  }
  const hook = renderHook(() => useProjectDatabase(api.original, api.bridge, hydrate, { suspended: true }));
  await waitFor(() => expect(legacyGet).toHaveBeenCalledWith({ projectId: 'p' }));
  if (generic) expect(api.bridge.getFullSceneAutomation).not.toHaveBeenCalled();
  expect(hydrate).not.toHaveBeenCalled();
  await act(async () => { finish({ ...runningTask(), status, settling: status === 'cancelled' }); });
  expect(hydrate).toHaveBeenCalledWith(api.original, { preserveHostRevision: true }); expect(start).not.toHaveBeenCalled(); expect(hook.result.current.status).toBe('ready');
});
it('delayed recovery cannot overwrite local edits or hydrate a disposed owner', async () => {
  const api = setup(); const hydrate = vi.fn(); let finish!: (task: FullSceneAutomationTask) => void;
  api.bridge.getFullSceneAutomation = vi.fn(() => new Promise<FullSceneAutomationTask>(resolve => { finish = resolve; }));
  const hook = renderHook(({ value }) => useProjectDatabase(value, api.bridge, hydrate, { suspended: true }), { initialProps: { value: api.original } });
  await waitFor(() => expect(api.bridge.getFullSceneAutomation).toHaveBeenCalled());
  hook.rerender({ value: { ...api.original, title: 'Local edit' } });
  await act(async () => { finish(runningTask()); }); expect(hydrate).not.toHaveBeenCalled();
  hook.unmount();
});

it('keeps the local project readable and preserves its revision if the optional render service is offline', async () => {
  const api=setup(), hydrate=vi.fn();
  api.bridge.getCodeMotionRender=vi.fn().mockRejectedValue(Error('unavailable'));
  const hook=renderHook(()=>useProjectDatabase(api.original,api.bridge,hydrate));
  await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
  expect(hydrate).toHaveBeenCalledWith(api.original,{preserveHostRevision:true});
  expect(api.save).not.toHaveBeenCalled();
});
