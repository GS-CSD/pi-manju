import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type CanvasWorkflowRun, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { VIDEO_STUDIO_JOB_SCHEMA_VERSION, type VideoStudioJob } from '@jarvis/runtime/videoStudio/jobs';
import { createCanvasWorkflowService } from '../canvas/workflow/canvasWorkflowService';

const start = '2026-09-08T00:00:00.000Z';
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function input(id: string, ...approvedNodeIds: string[]) {
  const project = createEmptyVideoProject({ id, title: id, prompt: 'test', createdAt: start, initialRevisionId: 'r' });
  for (const nodeId of approvedNodeIds) project.graph.nodes.push({
    id: nodeId, title: nodeId, capabilityId: 'image.generate', capabilityVersion: '1', position: { x: 0, y: 0 },
    inputs: {}, params: { prompt: nodeId }, status: 'draft', approval: 'required', outputAssetIds: [],
    providerBinding: { connectionId: 'relay', modelId: 'image', operationId: 'image.generate' },
  });
  return { project, approvedNodeIds };
}

function job(projectId: string, nodeId: string, status: VideoStudioJob['status'] = 'succeeded'): VideoStudioJob {
  const id = `job_${projectId}_${nodeId}`;
  return {
    schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION, id, projectId, revisionId: 'r', nodeId, status,
    capabilityId: 'image.generate', connectionId: 'relay', manifestId: 'm', manifestVersion: 1,
    connectionFingerprint: 'c', manifestFingerprint: 'm', operationId: 'image.generate', modelId: 'image',
    inputHash: 'h', idempotencyKey: id, attempts: 1, retryCount: 0, createdAt: start, updatedAt: new Date().toISOString(),
    requestSummary: { operationId: 'image.generate', method: 'POST', origin: 'https://example.test', path: '/images', bodyFields: [] },
    outputs: status === 'succeeded' ? [{ uri: `https://example.test/${id}.png` }] : [],
    ...(status === 'running' ? { remoteTaskId: `remote_${id}` } : {}),
    ...(status === 'succeeded' ? {} : { nextPollAt: new Date(Date.now() + 1000).toISOString() }),
  };
}

function setup(maxActiveNodes = 2) {
  const submitNode = vi.fn(async (p: VideoProject, id: string) => job(p.id, id, 'running'));
  const pollJob = vi.fn(async (id: string) => job('p', id.slice('job_p_'.length)));
  const resumeNode = vi.fn(async (_id: string, p: VideoProject, node: string) => job(p.id, node));
  const service = createCanvasWorkflowService({
    execution: { submitNode, pollJob, resumeNode }, validateNode: async () => {},
    maxSubmitting: 1, maxPolling: 1, scheduling: { maxActiveNodes, maxPerConnection: 4, maxPerWorkflow: 4 },
  });
  const read = async (id: string) => (await service.getWorkflow(id))!;
  return { service, submitNode, pollJob, resumeNode, read };
}

function policy(run: CanvasWorkflowRun) {
  return { type: 'policy' as const, runId: run.id, projectId: run.projectId, baseRevision: run.baseRevision,
    sequence: run.sequence!, connectionId: 'relay', perMinute: 30, adaptive: false };
}

describe('workflow resource pools', () => {
  beforeEach(() => { vi.useFakeTimers({ now: Date.parse(start) }); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('reuses the submit permit on receipt but reserves remote capacity until completion', async () => {
    const { service, submitNode, read } = setup();
    submitNode.mockImplementationOnce(async (p, id) => { await delay(100); return job(p.id, id, 'running'); });
    const run = await service.startWorkflow(input('p', 'a', 'b', 'c'));
    await tick(99);
    expect(submitNode).toHaveBeenCalledOnce();
    expect((await read(run.id)).queue?.slots.submitting).toBe(1);
    await tick(1);
    expect(submitNode.mock.calls.map(([, id]) => id)).toEqual(['a', 'b']);
    expect((await read(run.id)).queue?.slots).toMatchObject({ submitting: 0, remote: 2, maxRemote: 2 });
    await tick(999);
    expect(submitNode).toHaveBeenCalledTimes(2);
    await service.observeJob(job('p', 'a'));
    await tick();
    expect(submitNode).toHaveBeenCalledTimes(3);
    expect((await read(run.id)).activeNodeIds).toEqual(['b', 'c']);
    await tick(1000);
    expect((await read(run.id)).status).toBe('succeeded');
  });

  it('gives a private connection a turn despite a continuously contested pool', async () => {
    const { service, submitNode } = setup(1);
    const privateWork = input('private', 'solo');
    privateWork.project.graph.nodes[0].providerBinding!.connectionId = 'other';
    submitNode.mockImplementation(async (p, id) => {
      await delay(10);
      return { ...job(p.id, id), connectionId: p.graph.nodes[0].providerBinding!.connectionId };
    });
    const ids = Array.from({ length: 12 }, (_, index) => 'n' + index);
    await Promise.all([input('p', ...ids), input('q', ...ids), privateWork].map(batch => service.startWorkflow(batch)));
    await tick(300);
    const order = submitNode.mock.calls.map(([p]) => p.id);
    expect(order).toHaveLength(25);
    expect(new Set(order.slice(0, 4))).toEqual(new Set(['p', 'q', 'private']));
  });

  it('queues simultaneous polls behind a single query permit', async () => {
    const { service, pollJob, read } = setup();
    pollJob.mockImplementation(async id => { await delay(100); return job('p', id.slice('job_p_'.length)); });
    const run = await service.startWorkflow(input('p', 'a', 'b'));
    await tick(1099);
    expect(pollJob).toHaveBeenCalledOnce();
    expect((await read(run.id)).queue?.slots).toMatchObject({ polling: 1, remote: 2, submitting: 0 });
    await tick(1);
    expect(pollJob.mock.calls.map(([id])=>id).sort()).toEqual(['job_p_a', 'job_p_b']);
    await tick(100);
    expect((await read(run.id)).status).toBe('succeeded');
  });

  it('publishes a new sequence for the other project sharing a changed connection policy', async () => {
    const { service, read } = setup();
    const a = await service.startWorkflow(input('p', 'a'));
    const b = await service.startWorkflow(input('q', 'b'));
    await tick();
    const before = await read(b.id);
    const listener = vi.fn();
    service.subscribeWorkflow(listener);
    await service.controlWorkflow(policy(await read(a.id)));
    const after = await read(b.id);
    expect(after.queue?.connections[0]).toMatchObject({ connectionId: 'relay', perMinute: 30 });
    expect(after.sequence).toBeGreaterThan(before.sequence!);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ runId: b.id, sequence: after.sequence }));
    await expect(service.controlWorkflow(policy(before))).rejects.toThrow('版本');
    await service.stopWorkflow(a.id);
    await service.stopWorkflow(b.id);
    await tick();
  });

  it('releases a paused producer’s 429 cooldown for other projects without replaying the paused task', async () => {
    const { service, submitNode, resumeNode, read } = setup();
    submitNode.mockImplementationOnce(async () => ({ ...job('p', 'a', 'retrying'), diagnostics: { httpStatus: 429 } }));
    const run = await service.startWorkflow(input('p', 'a'));
    await tick();
    const { sequence, baseRevision } = await read(run.id);
    await service.controlWorkflow({ type: 'pause', projectId: 'p', runId: run.id, sequence: sequence!, baseRevision });
    const other = await service.startWorkflow(input('q', 'b'));
    await tick(999);
    expect(submitNode).toHaveBeenCalledOnce();
    await tick(1);
    expect(submitNode.mock.calls.map(([p]) => p.id)).toEqual(['p', 'q']);
    expect(resumeNode).not.toHaveBeenCalled();
    expect((await read(run.id)).queue?.slots.remote).toBe(1);
    await service.stopWorkflow(run.id);
    await service.stopWorkflow(other.id);
    await tick();
  });

  it('charges a fresh connection token for a safe retry before admitting the next node', async () => {
    const { service, submitNode, resumeNode, read } = setup(1);
    submitNode.mockImplementation(async (p, id) => {
      if (id === 'a') await delay(100); // Install the policy before b consumes the initial token.
      return job(p.id, id, id === 'b' ? 'retrying' : 'succeeded');
    });
    const run = await service.startWorkflow(input('p', 'a', 'b', 'c'));
    await tick();
    await service.controlWorkflow(policy(await read(run.id)));
    await tick(2099);
    expect(submitNode).toHaveBeenCalledTimes(2);
    expect(resumeNode).not.toHaveBeenCalled();
    await tick(1);
    expect(resumeNode.mock.calls.map(([id, , node]) => [id, node])).toEqual([['job_p_b', 'b']]);
    await tick(1999);
    expect(submitNode).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(submitNode.mock.calls.map(([, id]) => id)).toEqual(['a', 'b', 'c']);
    expect((await read(run.id)).status).toBe('succeeded');
  });

  it.each(['running', 'retrying'] as const)('keeps the original deadline on duplicate %s events', async status => {
    const { service, submitNode, pollJob, resumeNode, read } = setup();
    const receipt = job('p', 'a', status);
    submitNode.mockResolvedValue(receipt);
    const run = await service.startWorkflow(input('p', 'a'));
    await tick(500);
    await service.observeJob(structuredClone(receipt));
    await service.observeJob(structuredClone(receipt));
    await tick(499);
    expect(pollJob).not.toHaveBeenCalled();
    expect(resumeNode).not.toHaveBeenCalled();
    await tick(1);
    expect(pollJob).toHaveBeenCalledTimes(status === 'running' ? 1 : 0);
    expect(resumeNode).toHaveBeenCalledTimes(status === 'retrying' ? 1 : 0);
    expect((await read(run.id)).status).toBe('succeeded');
  });
});

it('coalesces original task reads, caps queries, and releases the slot even after a transport error',async()=>{
  const {WorkflowScheduler}=await import('../canvas/workflow/workflowScheduler');
  const scheduler=new WorkflowScheduler(new Map(),{maxActiveNodes:2,maxPerConnection:1,maxPerWorkflow:2},Date.now,1,1);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let active=0,peak=0;
  const call=vi.fn(async()=>{
    peak=Math.max(peak,++active);
    await gate;active--;
    return job('p','a');
  });
  const first=scheduler.directPoll('a',call);
  const duplicate=scheduler.directPoll('a',call);
  const rejected=scheduler.directQuery(async()=>{throw Error('offline');});
  const next=scheduler.directPoll('b',call);
  expect(call).toHaveBeenCalledOnce();
  release();
  await expect(rejected).rejects.toThrow('offline');
  await Promise.all([first,duplicate,next]);
  expect(call).toHaveBeenCalledTimes(2);
  expect(peak).toBe(1);
  expect(scheduler.queries.active.size).toBe(0);
});

it('keeps unknown submissions reserved, accepts only terminal receipts for release, and respects request credit',async()=>{
  const {WorkflowScheduler}=await import('../canvas/workflow/workflowScheduler');
  let time=100;
  const scheduler=new WorkflowScheduler(new Map(),{maxActiveNodes:2,maxPerConnection:1,maxPerWorkflow:2},()=>time);
  const old={...job('p','a','paused'),pauseReason:'submission_outcome_unknown' as const};
  scheduler.restoreDirect([old]);
  const next=vi.fn(async()=>job('q','b'));
  await expect(scheduler.directSubmit('q','b','relay',next)).rejects.toThrow('并发');
  scheduler.directReceipt({...old,projectId:'q',status:'cancelled'});
  await expect(scheduler.directSubmit('q','b','relay',next)).rejects.toThrow('并发');
  expect(next).not.toHaveBeenCalled();
  scheduler.directReceipt({...old,status:'cancelled'});
  scheduler.feedback.configure('relay',60,false,time);
  await scheduler.directSubmit('q','b','relay',next);
  await expect(scheduler.directSubmit('q','b','relay',next)).rejects.toThrow('限流');
  time+=1000;
  await scheduler.directSubmit('q','b','relay',next);
  expect(next).toHaveBeenCalledTimes(2);
});
