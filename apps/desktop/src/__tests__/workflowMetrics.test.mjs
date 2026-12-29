import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkflowMetrics } from '../canvas/workflow/workflowMetrics.ts';

function fixture(id = 'r', projectId = 'p', connectionId = 'c') {
  const job = { id: 'job', nodeId: 'n', projectId, connectionId, status: 'running', attempts: 1, retryCount: 0,
    requestSummary: { path: '/private/token' }, error: { message: 'secret' } };
  return { id, projectId, jobs: { n: job }, project: { graph: { nodes: [{ id: 'n', providerBinding: { connectionId } }] } } };
}

test('only explicit dispatch and retry count; duplicate snapshots and finishes are idempotent', () => {
  const m = new WorkflowMetrics(0), run = fixture(), job = run.jobs.n;
  delete run.jobs.n;
  m.ready(run, 'n', 0);
  m.ready(run, 'n', 4);
  m.dispatch(run, 'n', 10);
  m.dispatch(run, 'n', 11);
  run.jobs.n = job;
  Object.assign(job, { status: 'retrying', diagnostics: { httpStatus: 429 }, retryCount: 1 });
  m.observe(run, job, 15);
  m.observe(run, { ...job, attempts: 50, updatedAt: 'later' }, 16);
  m.retry(run, 'n', 20);
  m.observe(run, { ...job, retryCount: 2 }, 22);
  job.status = 'failed';
  m.finish(run, 'n', 30);
  m.release(run.id);
  m.finish(run, 'n', 31);
  const report = m.report('p', 5, 'c', 32);
  assert.deepEqual(report, { startedAt: 0, truncated: false, success: 0, failed: 1, cancelled: 0,
    attempts: 2, retries: 1, rateLimited: 2, perMinute: .2, connections: ['c'],
    queueMs: { n: 1, p50: 10, p95: 10 }, executionMs: { n: 1, p50: 20, p95: 20 },
    issues: [[30, 'failed'], [22, 'HTTP 429'], [15, 'HTTP 429']].map(([at, reason]) =>
      ({ at, reason, nodeId: 'n', connectionId: 'c' })) });
});

test('unresolved jobs survive release; missing timestamps never synthesize samples', () => {
  const m = new WorkflowMetrics(0), run = fixture();
  m.dispatch(run, 'n', 2);
  run.status = 'failed';
  m.finish(run, 'n', 5);
  m.release(run.id);
  assert.equal(m.report('p', 1, undefined, 6).perMinute, 0);
  run.jobs.n.status = 'cancelled';
  m.finish(run, 'n', 100);
  run.id = 'restored';
  run.jobs.n.status = 'succeeded';
  m.finish(run, 'n', 101);
  const r = m.report('p', 1, undefined, 102);
  assert.deepEqual(r.queueMs, { n: 0 });
  assert.deepEqual(r.executionMs, { n: 1, p50: 98, p95: 98 });
  assert.equal(r.cancelled, 1);
  assert.equal(r.success, 1);
  assert.equal(r.attempts, 1);
});

test('window, project and connection isolation with deterministic percentiles', () => {
  const m = new WorkflowMetrics(0), now = 3600000;
  for (const [i, age] of [59, 14, 4, 0].entries()) {
    const run = fixture(String(i), 'p', i % 2 ? 'b' : 'a');
    const at = now - age * 60000;
    m.dispatch(run, 'n', at - i);
    run.jobs.n.status = 'succeeded';
    m.finish(run, 'n', at);
  }
  const other = fixture('3', 'other', 'z');
  m.dispatch(other, 'n', now);
  for (const [i, minutes] of [1, 5, 15, 60].entries()) {
    assert.equal(m.report('p', minutes, undefined, now).perMinute, (i + 1) / minutes);
  }
  assert.deepEqual(m.report('p', 60, undefined, now).executionMs, { n: 4, p50: 1, p95: 3 });
  assert.equal(m.report('p', 60, 'b', now).success, 2);
  assert.equal(m.report('p', 60, undefined, now * 2 + 1).success, 0);
  m.removeProject('p');
  assert.deepEqual(m.report('p', 60, undefined, now).connections, []);
  assert.equal(m.report('other', 1, 'z', now).attempts, 1);
});

test('bounded history marks affected windows only', () => {
  const m = new WorkflowMetrics(0), run = fixture();
  for (let i = 0; i < 20000; i++) m.retry(run, 'n', i);
  const r = m.report('p', 1, undefined, 20000);
  assert.equal(r.truncated, true);
  assert.ok(r.attempts > 0 && r.attempts < 20000);
  assert.equal(m.report('p', 1, undefined, 90000).truncated, false);
  assert.equal(m.report('other', 1, undefined, 20000).truncated, false);
});
