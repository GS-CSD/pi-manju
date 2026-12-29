import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { VIDEO_STUDIO_JOB_SCHEMA_VERSION, type VideoStudioJob } from '@jarvis/runtime/videoStudio/jobs';
import { createCanvasWorkflowService } from '../canvas/workflow/canvasWorkflowService';

const epoch = Date.parse('2026-09-08T00:00:00Z');
const iso = () => new Date(Date.now()).toISOString();
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const empty = {
  attempts: 0, retries: 0, rateLimited: 0, success: 0, failed: 0, cancelled: 0, perMinute: 0,
  executionMs: { n: 0 }, queueMs: { n: 0 }, connections: [], issues: [],
  live: { nodes: [], connections: [], slots: { remote: 0, submitting: 0, polling: 0 } },
};

function job(projectId: string, nodeId: string, status: VideoStudioJob['status']): VideoStudioJob {
  const id = `job_${projectId}_${nodeId}`;
  return {
    schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION, id, projectId, nodeId, revisionId: 'r', status,
    capabilityId: 'image.generate', connectionId: nodeId, manifestId: 'm', manifestVersion: 1,
    connectionFingerprint: 'c', manifestFingerprint: 'm', operationId: 'image.generate', modelId: 'image',
    inputHash: 'h', idempotencyKey: id, attempts: 1, retryCount: 0, createdAt: iso(), updatedAt: iso(),
    requestSummary: { operationId: 'image.generate', method: 'POST', origin: 'https://example.invalid', path: '/images', bodyFields: [] },
    outputs: status === 'succeeded' ? [{ uri: `https://example.invalid/${id}.png` }] : [],
  };
}

function setup() {
  const execution = {
    submitNode: vi.fn<() => Promise<VideoStudioJob>>(),
    resumeNode: vi.fn<() => Promise<VideoStudioJob>>(),
    pollJob: vi.fn<(id: string) => Promise<VideoStudioJob>>(),
  };
  const service = createCanvasWorkflowService({
    execution, validateNode: async () => {}, nowMs: () => Date.now(), scheduling: { maxPerWorkflow: 1 },
  });
  async function start(projectId = 'p', ids = ['a']) {
    const project = createEmptyVideoProject({ id: projectId, title: 'Flow', prompt: 'test', createdAt: iso(), initialRevisionId: 'r' });
    project.graph.nodes = ids.map((id): StudioNode => ({
      id, title: id, capabilityId: 'image.generate', capabilityVersion: '1', position: { x: 0, y: 0 },
      inputs: {}, params: { prompt: id }, status: 'draft', approval: 'required', outputAssetIds: [],
      providerBinding: { connectionId: id, modelId: 'image', operationId: 'image.generate' },
    }));
    const run = await service.startWorkflow({ project, approvedNodeIds: ids });
    await tick();
    return run.id;
  }
  const report = (projectId = 'p', minutes: 1 | 5 | 15 | 60 = 1, connectionId?: string) =>
    service.getWorkflowPerformance({ projectId, minutes, ...(connectionId && { connectionId }) });
  return { service, execution, start, report };
}

function pendingJob() {
  let resolve!: (job: VideoStudioJob) => void;
  const promise = new Promise<VideoStudioJob>(done => { resolve = done; });
  return { promise, resolve };
}

describe('canvas workflow performance', () => {
  beforeEach(() => { vi.useFakeTimers({ now: epoch }); });
  afterEach(() => { vi.useRealTimers(); });

  it('does not invent activity or latency before dispatch', async () => {
    const { service, execution, report } = setup();
    await service.observeJob(job('p', 'a', 'succeeded'));
    const result = await report('p', 60, 'a');
    expect(result).toMatchObject({ ...empty, projectId: 'p', startedAt: epoch, now: epoch, truncated: false });
    expect(result.queueMs).toEqual({ n: 0 });
    expect(result.executionMs).toEqual({ n: 0 });
    expect(execution.submitNode).not.toHaveBeenCalled();
  });

  it('reports the scheduler queue, measured waits and outcomes by connection and event window', async () => {
    const { service, execution, start, report } = setup();
    const first = pendingJob(), second = pendingJob();
    execution.submitNode.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const id = await start('p', ['a', 'b']);
    const active = await report();
    expect(active.live).toEqual((await service.getWorkflow(id))?.queue);
    expect(active).toMatchObject({ attempts: 1, executionMs: { n: 0 }, connections: ['a', 'b'], live: {
      nodes: [{ nodeId: 'a', phase: 'submitting' }, { nodeId: 'b', phase: 'ready' }],
      slots: { remote: 1, submitting: 1, polling: 0 },
    } });
    expect((await report('p', 1, 'b')).live).toMatchObject({ nodes: [{ nodeId: 'b', phase: 'ready' }],
      connections: [{ connectionId: 'b' }], slots: { remote: 0, submitting: 0 } });
    await tick(100);
    first.resolve(job('p', 'a', 'succeeded'));
    await tick();
    expect(await report()).toMatchObject({ attempts: 2, success: 1, executionMs: { n: 1, p50: 100, p95: 100 } });
    await tick(400);
    second.resolve(job('p', 'b', 'failed'));
    await tick();
    expect(await report()).toMatchObject({ attempts: 2, success: 1, failed: 1, perMinute: 2,
      queueMs: { n: 2, p50: 0, p95: 100 }, executionMs: { n: 2, p50: 100, p95: 400 }, live: empty.live,
      issues: [{ nodeId: 'b', connectionId: 'b', reason: 'failed', at: epoch + 500 }] });
    expect(await report('p', 1, 'a')).toMatchObject({ attempts: 1, success: 1, failed: 0, issues: [], executionMs: { n: 1, p95: 100 } });
    expect(await report('p', 1, 'b')).toMatchObject({ attempts: 1, success: 0, failed: 1, queueMs: { n: 1, p50: 100 } });
    await tick(60_000);
    expect(await report()).toMatchObject({ attempts: 0, success: 0, failed: 1, executionMs: { n: 1, p50: 400 } });
    await tick(1);
    expect(await report()).toMatchObject(empty);
    expect(await report('p', 5)).toMatchObject({ attempts: 2, success: 1, failed: 1, perMinute: 0.4 });
  });

  it('counts one real retry, not repeated 429 receipts or polling the remote task', async () => {
    const { service, execution, start, report } = setup();
    const limited = { ...job('p', 'a', 'retrying'), retryCount: 1, diagnostics: { httpStatus: 429 } };
    const poll = pendingJob();
    execution.submitNode.mockResolvedValue(limited);
    execution.resumeNode.mockImplementation(async () => ({ ...job('p', 'a', 'running'), attempts: 2, retryCount: 1, remoteTaskId: 'remote' }));
    execution.pollJob.mockReturnValue(poll.promise);
    await start();
    await service.observeJob(limited);
    await tick(10);
    await service.observeJob({ ...limited, updatedAt: iso() });
    await tick();
    expect(await report()).toMatchObject({ attempts: 1, retries: 0, rateLimited: 1, live: { nodes: [{ phase: 'cooldown' }] } });
    await tick(1000);
    expect(execution.resumeNode).toHaveBeenCalledTimes(1);
    expect((await report()).live.nodes).toMatchObject([{ phase: 'remote' }]);
    await tick(1000);
    expect(execution.pollJob).toHaveBeenCalledWith(limited.id, expect.any(AbortSignal));
    expect(await report()).toMatchObject({ attempts: 2, retries: 1, rateLimited: 1, live: {
      nodes: [{ phase: 'polling' }], slots: { polling: 1, submitting: 0, remote: 1 } } });
    const done = { ...job('p', 'a', 'succeeded'), attempts: 3, retryCount: 1, remoteTaskId: 'remote' };
    await service.observeJob(done);
    poll.resolve(done);
    await tick();
    await service.observeJob(done);
    expect(await report()).toMatchObject({ attempts: 2, retries: 1, rateLimited: 1, success: 1,
      queueMs: { n: 1 }, executionMs: { n: 1, p50: 2010 }, issues: [{ reason: 'HTTP 429', at: epoch }] });
    expect(execution.submitNode).toHaveBeenCalledTimes(1);
    expect(execution.pollJob).toHaveBeenCalledTimes(1);
  });

  it('does not recount restored completions and counts a newly reconciled result only once', async () => {
    const { service, execution, start } = setup();
    const remote = { ...job('p', 'b', 'running'), remoteTaskId: 'remote' };
    execution.submitNode.mockResolvedValueOnce(job('p', 'a', 'succeeded')).mockResolvedValueOnce(remote);
    const id = await start('p', ['a', 'b']);
    await service.stopWorkflow(id);
    await tick();
    const snapshot = (await service.getWorkflow(id))!;
    delete snapshot.queue;
    let latest = remote;
    const restored = createCanvasWorkflowService({
      execution, validateNode: async () => {}, store: { load: async () => [snapshot], save: async () => {} },
      loadJob: async key => key === remote.id ? latest : snapshot.jobs.a,
    });
    const query = () => restored.getWorkflowPerformance({ projectId: 'p', minutes: 1 });
    await restored.ready();
    const current = (await restored.getWorkflow(id))!;
    execution.pollJob.mockResolvedValueOnce(remote);
    await restored.controlWorkflow({ type: 'reconcile', projectId: 'p', runId: id, baseRevision: 'r', sequence: current.sequence! });
    expect(await query()).toMatchObject({ success: 0, attempts: 0, live: { slots: { remote: 1 } } });
    latest = { ...job('p', 'b', 'succeeded'), remoteTaskId: 'remote', attempts: 2 };
    await restored.getWorkflow(id);
    await restored.getWorkflow(id);
    expect(await query()).toMatchObject({ success: 1, attempts: 0, executionMs: { n: 0 }, live: empty.live });
    expect(execution.submitNode).toHaveBeenCalledTimes(2);
  });

  it('keeps stopped remote work unresolved until queried and deletes only its project history', async () => {
    const { service, execution, start, report } = setup();
    const remote = { ...job('p', 'a', 'running'), remoteTaskId: 'remote' };
    execution.submitNode.mockResolvedValueOnce(remote).mockResolvedValueOnce(job('other', 'a', 'succeeded'));
    const id = await start();
    await service.stopWorkflow(id);
    await tick();
    await start('other');
    const other = await report('other');
    expect(other).toMatchObject({ attempts: 1, success: 1, live: empty.live });
    expect(await report()).toMatchObject({ attempts: 1, success: 0, cancelled: 0, executionMs: { n: 0 },
      live: { nodes: [{ nodeId: 'a', phase: 'unresolved' }], slots: { remote: 1 } } });
    await expect(service.deleteProjectHistory('p')).rejects.toThrow();
    await tick(300);
    const run = (await service.getWorkflow(id))!;
    execution.pollJob.mockResolvedValue({ ...remote, status: 'cancelled', updatedAt: iso() });
    await service.controlWorkflow({ type: 'reconcile', projectId: 'p', runId: id, baseRevision: run.baseRevision, sequence: run.sequence! });
    expect(execution.pollJob).toHaveBeenCalledWith(remote.id);
    expect(execution.submitNode).toHaveBeenCalledTimes(2);
    expect(execution.resumeNode).not.toHaveBeenCalled();
    expect(await report()).toMatchObject({ attempts: 1, retries: 0, cancelled: 1, executionMs: { n: 1, p95: 300 }, live: empty.live });
    const before = await report('other');
    await service.deleteProjectHistory('p');
    await service.observeJob({ ...remote, status: 'failed', updatedAt: iso() });
    expect(await service.getWorkflow(id)).toBeUndefined();
    expect(await report()).toMatchObject(empty);
    expect(await report('other')).toEqual(before);
  });
});
