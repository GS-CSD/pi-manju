import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createFullSceneAutomation } from '../canvas/scene/fullSceneAutomation';
import { createNodeAgentTaskRuntime, nodeAgentTaskSchema, nodeAgentTaskStartSchema } from '../canvas/execution/nodeAgentTaskRuntime';
import type { NodeAgentScopedExecution, NodeAgentTaskAdapter, NodeAgentTaskRuntimeOptions } from '../canvas/execution/nodeAgentTaskTypes';
import type { StoredStudioProject } from '../projectDatabase';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { vi.useRealTimers(); for (const fn of cleanup.splice(0).reverse()) await fn(); });
const deferred = <T = void>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
const signal = () => new AbortController().signal;
const reply = { text: 'done', configured: true as const, engine: 'pi' as const, provider: 'provider', model: 'model', toolCalls: 0 };
const input = { projectId: 'p', nodeId: 'n', baseRevision: 'r', engine: 'pi' as const, model: { provider: 'provider', id: 'model' }, policy: { maxToolCalls: 4, maxRepairs: 2, maxDurationMs: 60_000 } };
const extendedSchema = nodeAgentTaskSchema.extend({ lastJob: z.object({ id: z.string(), status: z.string() }).strict().optional(), generations: z.number().int().optional(), evidenceScope: z.string().optional() }).strict();
type Task = z.output<typeof extendedSchema>;
async function fixture(driver: (e: NodeAgentScopedExecution) => Promise<typeof reply> = async () => reply) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'node-task-core-')));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  let stored: StoredStudioProject = { project: createEmptyVideoProject({ id: 'p', title: 'task', prompt: 'original', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' }), version: 1, savedAt: new Date().toISOString() };
  const options: NodeAgentTaskRuntimeOptions = {
    directory, getProject: vi.fn(async () => structuredClone(stored)),
    saveProject: vi.fn(async args => { stored = { project: args.project, version: stored.version + 1, savedAt: new Date().toISOString() }; return structuredClone(stored); }),
    isAgentBusy: () => false, cancelAsk: vi.fn(), runAgent: vi.fn(async (_input, execution) => driver(execution)), assertProjectIdle: vi.fn(async () => {})
  };
  const runtime = createNodeAgentTaskRuntime(options);
  const adapter: NodeAgentTaskAdapter<typeof input, Task, {}> = {
    kind: 'node', parseStart: raw => nodeAgentTaskStartSchema.parse(raw) as typeof input,
    taskSchema: extendedSchema, tools: [{ name: 'complete', label: 'complete', policy: 'read', availability: 'ready', parameters: { type: 'object', properties: {}, additionalProperties: false } }], request: 'one scoped session',
    fingerprint: project => JSON.stringify(project), prepare: vi.fn(async () => ({ state: {} })),
    execute: vi.fn(async context => { context.task.status = 'completed'; context.task.evidenceScope = 'real job'; await context.event('NODE_AGENT_TASK_COMPLETED', 'finished'); return { status: 'completed' }; }),
    stopEffects: vi.fn(async () => {}), recover: vi.fn(async () => {})
  };
  runtime.register(adapter);
  const journal = (id: string) => join(directory, 'p', '.automation', `${id}.json`);
  async function settled(id: string) { for (let i = 0; i < 300; i++) { const task = await runtime.get({ projectId: 'p', taskId: id }); if (!runtime.isBusy()) return task!; await new Promise(r => setTimeout(r, 5)); } throw Error('not settled'); }
  return { directory, options, runtime, adapter, journal, settled };
}
async function complete(e: NodeAgentScopedExecution) { await e.beforeModelRequest(1, signal()); return e.execute('complete', {}, signal(), { modelRound: 1 }); }

describe('shared node Agent task runtime', () => {
  it('shares the reservation across adapter kinds AND projects before the first await', async () => {
    const gate = deferred();
    const f = await fixture(async e => { await gate.promise; await complete(e); return reply; });
    f.runtime.register({ ...f.adapter, kind: 'blender' });
    const first = f.runtime.start('node', input);
    await expect(f.runtime.start('blender', { ...input, projectId: 'other' })).rejects.toThrow('NODE_AGENT_TASK_BUSY');
    const task = await first; gate.resolve(); await f.settled(task.id);
    expect(f.options.runAgent).toHaveBeenCalledTimes(1);
    expect(f.options.assertProjectIdle).toHaveBeenCalledWith('p');
  });
  it('registers the real Blender facade into the same registry and excludes ordinary node sessions', async () => {
    const entered = deferred(), returned = deferred();
    const f = await fixture(async e => { entered.resolve(); await returned.promise; await complete(e); return reply; });
    const blender = createFullSceneAutomation({ ...f.options, sharedRuntime: f.runtime, scenes: { start: vi.fn(), get: vi.fn(), cancel: vi.fn(), capture: vi.fn(), startMovie: vi.fn(), getMovie: vi.fn(), cancelMovie: vi.fn() } });
    const task = await f.runtime.start('node', input); await entered.promise;
    expect(blender.isBusy()).toBe(true);
    await expect(blender.start({ ...input, planHash: 'a'.repeat(64), confirmedExecution: true, confirmedImageInput: true, confirmedAutoApply: true, renderConstraints: { engine: 'CYCLES', samples: 64, device: 'CPU' } })).rejects.toThrow('FULL_SCENE_AUTOMATION_BUSY');
    await expect(blender.cancel({ projectId: 'p', nodeId: 'n', taskId: task.id })).rejects.toThrow('FULL_SCENE_AUTOMATION_INVALID_TARGET');
    expect(f.options.cancelAsk).not.toHaveBeenCalled();
    returned.resolve(); expect(await f.settled(task.id)).toMatchObject({ kind: 'node', status: 'completed' });
    expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('checks original execution reservations under the shared reservation and releases on failure', async () => {
    const f = await fixture(); const gate = deferred();
    f.options.assertProjectIdle = vi.fn(async () => { expect(f.runtime.isBusy()).toBe(true); await gate.promise; throw Error('existing paid job'); });
    const task = f.runtime.start('node', input); gate.resolve();
    await expect(task).rejects.toThrow('existing paid job');
    expect(f.adapter.prepare).not.toHaveBeenCalled(); expect(f.runtime.isBusy()).toBe(false); expect(f.options.runAgent).not.toHaveBeenCalled();
  });
  it.each(['completed', 'needs_attention'] as const)('persists local %s preparation without starting a paid session', async status => {
    const f = await fixture();
    f.adapter.prepare = async () => ({ state: {}, task: { status, generations: 0, evidenceScope: 'manual authored/imported result' } });
    const task = await f.runtime.start('node', input) as Task;
    expect(task).toMatchObject({ kind: 'node', status, phase: 'finished', settling: false, modelCalls: 0, generations: 0 });
    expect(f.options.runAgent).not.toHaveBeenCalled(); expect(f.runtime.isBusy()).toBe(false);
    expect(JSON.parse(await readFile(f.journal(task.id), 'utf8')).evidenceScope).toBe('manual authored/imported result');
  });
  it('persists a model reservation BEFORE outbound work and uses a single scoped native ask', async () => {
    let f!: Awaited<ReturnType<typeof fixture>>;
    f = await fixture(async e => {
      await e.beforeModelRequest(1, signal());
      const task = await f.runtime.get({ projectId: 'p' });
      const journal = JSON.parse(await readFile(f.journal(task!.id), 'utf8'));
      expect(journal).toMatchObject({ modelCalls: 1, toolCalls: 0 });
      await e.execute('complete', {}, signal(), { modelRound: 1 }); return reply;
    });
    const task = await f.runtime.start('node', input);
    expect(await f.settled(task.id)).toMatchObject({ status: 'completed', toolCalls: 1, modelCalls: 1, settling: false });
    expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('keeps settling and the global lock after complete until actual native return, then invalidates a changed route', async () => {
    const completed = deferred(), returned = deferred();
    const f = await fixture(async e => { await complete(e); completed.resolve(); await returned.promise; return { ...reply, model: 'wrong' }; });
    const task = await f.runtime.start('node', input); await completed.promise;
    expect(await f.runtime.get({ projectId: 'p' })).toMatchObject({ status: 'completed', settling: true });
    expect(f.runtime.isBusy()).toBe(true);
    returned.resolve();
    expect(await f.settled(task.id)).toMatchObject({ status: 'needs_attention', error: 'NODE_AGENT_TASK_MODEL_CHANGED', settling: false });
  });
  it('keeps the shared reservation after the ask promise returns while its actual worker is still exiting', async () => {
    let workerAlive = false;
    const f = await fixture(async e => { await complete(e); workerAlive = true; return reply; });
    f.options.isAgentBusy = () => workerAlive;
    const task = await f.runtime.start('node', input);
    try {
      await vi.waitFor(() => expect(workerAlive).toBe(true));
      await new Promise(resolve => setTimeout(resolve, 60));
      expect(await f.runtime.get({ projectId: 'p', taskId: task.id })).toMatchObject({ status: 'completed', settling: true });
      expect(f.runtime.isBusy()).toBe(true);
    } finally { workerAlive = false; }
    expect(await f.settled(task.id)).toMatchObject({ status: 'completed', settling: false });
  });
  it('keeps the reservation and redacts failures if an adapter cannot establish actual drain', async () => {
    const f = await fixture(async e => { await complete(e); return reply; });
    f.adapter.drainEffects = async () => { throw Error('/private/untrusted-drain-diagnostic'); };
    const task = await f.runtime.start('node', input);
    await vi.waitFor(async () => expect(await f.runtime.get({ projectId: 'p', taskId: task.id })).toMatchObject({ status: 'needs_attention', error: 'NODE_AGENT_TASK_DRAIN_FAILED', settling: true }));
    expect(f.runtime.isBusy()).toBe(true);
    expect(JSON.stringify(await f.runtime.get({ projectId: 'p', taskId: task.id }))).not.toContain('/private');
    // The runtime deliberately stays locked; wait for its final failure journal
    // before removing this test's directory rather than racing an atomic rename.
    await vi.waitFor(async () => expect(JSON.parse(await readFile(f.journal(task.id),'utf8'))).toMatchObject({error:'NODE_AGENT_TASK_DRAIN_FAILED'}));
  });
  it('keeps the lock after cancellation until the actual native session drains', async () => {
    const entered = deferred(), returned = deferred();
    const f = await fixture(async () => { entered.resolve(); await returned.promise; return reply; });
    const task = await f.runtime.start('node', input); await entered.promise;
    const cancelled = await f.runtime.cancel({ projectId: 'p', nodeId: 'n', taskId: task.id });
    expect(cancelled).toMatchObject({ status: 'cancelled', settling: true }); expect(f.runtime.isBusy()).toBe(true);
    expect(f.options.cancelAsk).toHaveBeenCalledWith(task.id);
    returned.resolve(); expect(await f.settled(task.id)).toMatchObject({ status: 'cancelled', settling: false });
  });
  it('records a successful CAS revision even if cancel won the response race', async () => {
    const saving = deferred(), saved = deferred(), nativeReturned = deferred();
    const f = await fixture(async e => { await complete(e).catch(() => {}); await nativeReturned.promise; return reply; });
    f.adapter.execute = async context => {
      const stored = await context.current();
      const committed = await context.saveProject({ project: { ...stored.project, headRevision: 'committed' }, expectedVersion: stored.version });
      saving.resolve(); await saved.promise;
      context.updateStored(committed); context.task.lastJob = { id: 'accepted-job', status: 'succeeded' }; context.task.generations = 1;
      await context.event('NODE_AGENT_TASK_RESULT_APPLIED'); context.live(); return {};
    };
    const task = await f.runtime.start('node', input); await saving.promise;
    await f.runtime.cancel({ projectId: 'p', nodeId: 'n', taskId: task.id }); saved.resolve();
    // Native return and serialized effect settlement are independent gates.
    nativeReturned.resolve();
    expect(await f.settled(task.id)).toMatchObject({ status: 'cancelled', currentRevision: 'committed', generations: 1, lastJob: { id: 'accepted-job', status: 'succeeded' } });
  });
  it('allows terminal handoff without converting it to cancellation', async () => {
    const f = await fixture(async e => { await complete(e); return reply; });
    f.adapter.execute = async context => { context.task.status = 'needs_attention'; context.task.evidenceScope = 'browser manual step'; await context.event('NODE_AGENT_TASK_HANDOFF', 'finished'); return { status: 'needs_attention' }; };
    const task = await f.runtime.start('node', input);
    expect(await f.settled(task.id)).toMatchObject({ status: 'needs_attention', evidenceScope: 'browser manual step' });
    expect((await f.runtime.get({ projectId: 'p' }))?.error).toBeUndefined();
  });
  it('cancels a delayed native session after terminal handoff without overwriting its accepted facts', async () => {
    const handedOff = deferred(), returned = deferred();
    const f = await fixture(async e => { await complete(e); handedOff.resolve(); await returned.promise; return reply; });
    f.adapter.execute = async context => { context.task.status = 'needs_attention'; context.task.evidenceScope = 'accepted manual handoff'; await context.event('NODE_AGENT_TASK_HANDOFF', 'finished'); return { status: 'needs_attention' }; };
    const task = await f.runtime.start('node', input); await handedOff.promise;
    const cancelled = await f.runtime.cancel({ projectId: 'p', nodeId: 'n', taskId: task.id });
    expect(cancelled).toMatchObject({ status: 'needs_attention', settling: true, evidenceScope: 'accepted manual handoff' });
    expect(cancelled?.error).toBeUndefined(); expect(f.options.cancelAsk).toHaveBeenCalledWith(task.id); expect(f.adapter.stopEffects).toHaveBeenCalledTimes(1); expect(f.runtime.isBusy()).toBe(true);
    returned.resolve(); expect(await f.settled(task.id)).toMatchObject({ status: 'needs_attention', settling: false, evidenceScope: 'accepted manual handoff' });
  });
  it.each(['completed', 'needs_attention'] as const)('deadline cancels %s native draining while preserving terminal facts', async status => {
    const terminal = deferred(), returned = deferred();
    const f = await fixture(async e => { await complete(e); terminal.resolve(); await returned.promise; return reply; });
    f.adapter.execute = async context => { context.task.status = status; context.task.evidenceScope = 'accepted fact'; await context.event('NODE_AGENT_TASK_HANDOFF', 'finished'); return { status }; };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const task = await f.runtime.start('node', input); await terminal.promise;
    await vi.advanceTimersByTimeAsync(input.policy.maxDurationMs);
    expect(f.options.cancelAsk).toHaveBeenCalledWith(task.id); expect(f.adapter.stopEffects).toHaveBeenCalledTimes(1);
    expect(await f.runtime.get({ projectId: 'p' })).toMatchObject({ status, settling: true, evidenceScope: 'accepted fact' });
    expect(f.runtime.isBusy()).toBe(true);
    returned.resolve(); vi.useRealTimers();
    const result = await f.settled(task.id); expect(result).toMatchObject({ status, settling: false, evidenceScope: 'accepted fact' }); expect(result.error).toBeUndefined();
  });
  it('recovers adapter facts once, without restoring a session or replaying effects', async () => {
    const f = await fixture();
    f.adapter.prepare = async () => ({ state: {}, task: { status: 'completed', lastJob: { id: 'job', status: 'succeeded' }, generations: 1 } });
    const task = await f.runtime.start('node', input);
    const recovered = createNodeAgentTaskRuntime(f.options); recovered.register(f.adapter);
    const result = await recovered.get({ projectId: 'p', taskId: task.id }) as Task;
    expect(result).toMatchObject({ lastJob: { id: 'job' }, generations: 1 }); expect(f.adapter.recover).toHaveBeenCalledTimes(1);
    await recovered.get({ projectId: 'p' }); expect(f.adapter.recover).toHaveBeenCalledTimes(1); expect(f.options.runAgent).not.toHaveBeenCalled();
  });
  it('defaults legacy journals to blender and interrupts without replaying the original session', async () => {
    const f = await fixture(); f.adapter.prepare = async () => ({ state: {}, task: { status: 'completed' } });
    const task = await f.runtime.start('node', input), raw = JSON.parse(await readFile(f.journal(task.id), 'utf8'));
    delete raw.kind; delete raw.modelCalls; raw.status = 'running'; raw.settling = true;
    await writeFile(f.journal(task.id), JSON.stringify(raw));
    const recovered = createNodeAgentTaskRuntime(f.options); recovered.register({ ...f.adapter, kind: 'blender', errorPrefix: 'FULL_SCENE_AUTOMATION_' });
    expect(await recovered.get({ projectId: 'p' })).toMatchObject({ kind: 'blender', status: 'needs_attention', settling: false, modelCalls: 0, error: 'FULL_SCENE_AUTOMATION_INTERRUPTED' });
    expect(f.options.runAgent).not.toHaveBeenCalled();
  });
  it.each(['NODE_AGENT_TASK_RESULT_APPLIED', 'FULL_SCENE_AUTOMATION_REPAIR_APPLIED'])('accepts safe mixed history code %s but rejects arbitrary journal strings', async safeCode => {
    const f = await fixture(); f.adapter.prepare = async () => ({ state: {}, task: { status: 'completed' } });
    const task = await f.runtime.start('node', input); const raw = JSON.parse(await readFile(f.journal(task.id), 'utf8'));
    raw.history = [{ at: new Date().toISOString(), phase: 'finished', code: safeCode }];
    await writeFile(f.journal(task.id), JSON.stringify(raw));
    const load = async () => { const core = createNodeAgentTaskRuntime(f.options); core.register(f.adapter); return core.get({ projectId: 'p' }); };
    expect((await load())?.history[0].code).toBe(safeCode);
    raw.history[0].code = 'provider secret https://unsafe'; await writeFile(f.journal(task.id), JSON.stringify(raw));
    await expect(load()).rejects.toThrow();
  });
  it('requires a trusted reserved model round and enforces an explicit independent model budget', async () => {
    const f = await fixture(async e => {
      expect(await e.execute('complete', {}, signal(), { modelRound: 1 })).toMatchObject({ error: 'NODE_AGENT_TASK_MODEL_ROUND_UNRESERVED' });
      await e.beforeModelRequest(1, signal()); await e.beforeModelRequest(2, signal());
      await expect(e.beforeModelRequest(3, signal())).rejects.toThrow('NODE_AGENT_TASK_MODEL_BUDGET'); return reply;
    });
    const task = await f.runtime.start('node', { ...input, policy: { ...input.policy, maxToolCalls: 1, maxModelCalls: 2 } });
    expect(await f.settled(task.id)).toMatchObject({ status: 'needs_attention', modelCalls: 2, error: 'NODE_AGENT_TASK_MODEL_BUDGET' });
    expect(f.adapter.execute).not.toHaveBeenCalled();
  });
});
