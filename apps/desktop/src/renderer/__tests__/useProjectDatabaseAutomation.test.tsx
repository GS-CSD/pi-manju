import { useState } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { FullSceneAutomationTask } from '../../canvas/scene/fullSceneAutomationTypes';
import type { StoredStudioProject } from '../../projectDatabase';
import {readDrafts} from '../videoStudio/projects/pendingDrafts';
import { useProjectDatabase } from '../videoStudio/projects/useProjectDatabase';
const project = () => createEmptyVideoProject({ id: 'p', title: 'Original', prompt: 'test', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r1' });
afterEach(() => { cleanup(); localStorage.clear(); });
it('reports quota failure while keeping the current project available for export',async()=>{
  const api=setup();
  const h=renderHook(({value})=>useProjectDatabase(value,api.bridge,vi.fn()),{initialProps:{value:api.original}});
  await waitFor(()=>expect(h.result.current.status).toBe('ready'));
  const write=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw Error('quota');});
  try{
    h.rerender({value:{...api.original,title:'Unsaved'}});
    expect(h.result.current.backupError).toContain('备份失败');
    expect(h.result.current.current.title).toBe('Unsaved');
  }finally{write.mockRestore();}
});
function runningTask(): FullSceneAutomationTask {
  return { id: 'task', projectId: 'p', nodeId: 'n', baseRevision: 'r1', currentRevision: 'r1', status: 'running', phase: 'rendering', toolCalls: 0, modelCalls: 0, repairs: 0, renderConstraints: { engine: 'BLENDER_EEVEE', samples: 64 },
    policy: { maxToolCalls: 32, maxRepairs: 3, maxDurationMs: 2400000 }, history: [], createdAt: 'now', updatedAt: 'now' };
}
function setup() {
  const original = project();
  let record: StoredStudioProject = { project: original, version: 1, savedAt: original.updatedAt };
  const get = vi.fn(async () => record), save = vi.fn(async ():Promise<StoredStudioProject> => { throw Error('CAS conflict'); });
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
  expect(readDrafts().drafts[0].project.title).toBe('Local unsaved');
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

it.each(['generic','legacy'])('keeps the library available through %s lookup failure without changing the host revision',async kind=>{
  const api=setup(),hydrate=vi.fn(),fail=vi.fn().mockRejectedValue(Error('network disconnected'));
  if(kind==='generic')api.bridge.getNodeAgentTask=fail;
  else api.bridge.getFullSceneAutomation=fail;
  const hook=renderHook(()=>useProjectDatabase(api.original,api.bridge,hydrate,{suspended:true}));
  await waitFor(()=>expect(hook.result.current.status).toBe('ready'));
  expect(hook.result.current.error).toBe('');
  expect(hydrate).toHaveBeenCalledWith(api.original,{preserveHostRevision:true});
  expect(api.save).not.toHaveBeenCalled();
});

// Scene drafts are outside the project snapshot and must veto the final CAS adoption.
it('checks a live scene gate before reading and again before updating project or CAS',async()=>{
 const api=setup(),update=vi.fn();let allowed=false;
 const h=renderHook(()=>useProjectDatabase(api.original,api.bridge,vi.fn(),{suspended:true,onUpdate:update}));
 await waitFor(()=>expect(h.result.current.status).toBe('ready'));
 const canAdopt=()=>allowed;
 await act(async()=>{await expect(h.result.current.adoptHostRevision('p','r1','r2',canAdopt)).rejects.toThrow('保留本地')});
 expect(api.get).not.toHaveBeenCalled();
 allowed=true;let finish!:(v:StoredStudioProject)=>void;
 api.get.mockReturnValueOnce(new Promise(resolve=>{finish=resolve}));
 let pending!:Promise<unknown>;
 act(()=>{pending=h.result.current.adoptHostRevision('p','r1','r2',canAdopt)});
 await waitFor(()=>expect(api.get).toHaveBeenCalledOnce());allowed=false;
 await act(async()=>{finish(api.host('r2'));await expect(pending).rejects.toThrow('保留本地')});
 expect(update).not.toHaveBeenCalled();expect(api.save).not.toHaveBeenCalled();
 await act(async()=>{await expect(h.result.current.flush()).resolves.toBe(false)});
 expect(api.save).toHaveBeenCalledWith(expect.objectContaining({expectedVersion:1,project:api.original}));
 allowed=true;await act(async()=>{await h.result.current.adoptHostRevision('p','r1','r2',canAdopt)});
 expect(update).toHaveBeenCalledWith(expect.objectContaining({headRevision:'r2'}));
});

it('does not resubmit an already rejected CAS version, and allows the adopted version',async()=>{
 const api=setup();api.save.mockRejectedValue(Error('PROJECT_CONFLICT'));
 const h=renderHook(()=>useProjectDatabase(api.original,api.bridge,vi.fn(),{suspended:true}));await waitFor(()=>expect(h.result.current.status).toBe('ready'));
 const candidate={...api.original,title:'scene draft'};
 for(let i=0;i<2;i++)await act(async()=>{await expect(h.result.current.persist(candidate,false,{guard:()=>true,backup:true})).rejects.toThrow('PROJECT_CONFLICT')});
 expect(api.save).toHaveBeenCalledTimes(1);expect(readDrafts().drafts.some(d=>d.project.title==='scene draft')).toBe(true);
 api.host('r2');await act(async()=>{await h.result.current.adoptHostRevision('p','r1','r2')});
 await act(async()=>{await expect(h.result.current.persist(candidate)).rejects.toThrow('PROJECT_CONFLICT')});expect(api.save).toHaveBeenCalledTimes(2);
});

it('publishes an acknowledged scene before queued old flushes can reuse its new CAS',async()=>{
 const api=setup();let release!:(r:StoredStudioProject)=>void;
 api.save.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}));
 const h=renderHook(()=>{const [value,setValue]=useState(api.original);return {value,db:useProjectDatabase(value,api.bridge,vi.fn(),{suspended:true,onUpdate:setValue}),setValue}});
 await waitFor(()=>expect(h.result.current.db.status).toBe('ready'));
 const next={...api.original,title:'saved scene',headRevision:'r2'};let first!:Promise<unknown>,stale!:Promise<unknown>;
 act(()=>{first=h.result.current.db.persist(next,false,{guard:()=>true,backup:true,commit:record=>h.result.current.setValue(record.project)});stale=h.result.current.db.persist(api.original)});
 const staleResult=stale.catch(error=>error);await waitFor(()=>expect(api.save).toHaveBeenCalledOnce());
 await act(async()=>{release({project:next,version:2,savedAt:next.updatedAt});await first;expect(await staleResult).toBeInstanceOf(Error)});
 expect(api.save).toHaveBeenCalledTimes(1);expect(h.result.current.value).toEqual(next);
 await act(async()=>{await h.result.current.db.flush(false)});expect(api.save).toHaveBeenCalledTimes(1);
});
