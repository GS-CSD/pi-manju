import { expect, it } from 'vitest';
import { workflowCapacity, type CanvasWorkflowRun } from '../videoStudio/workflow';
import type { VideoStudioJob } from '../videoStudio/jobs';

const limits = { maxActiveNodes: 6, maxPerWorkflow: 4, maxPerConnection: 4 };
function snapshot(connectionId: string, due?: number): CanvasWorkflowRun {
  const job = { connectionId, status: 'retrying', diagnostics: { httpStatus: 429 },
    nextPollAt: new Date(due ?? 0).toISOString() } as VideoStudioJob;
  return {
    id: `${connectionId}-${due}`, projectId: `${connectionId}-${due}`, baseRevision: 'r', status: 'paused',
    plan: { executeNodeIds: ['n'], reusedNodeIds: [], blockers: [] },
    project: { graph: { nodes: [{ id: 'n', providerBinding: { connectionId } }] } } as CanvasWorkflowRun['project'],
    jobs: due === undefined ? {} : { n: job }, activeNodeId: 'n', completedNodeIds: []
  };
}

it('wakes at the first effective connection release, retaining every unresolved job', () => {
  const runs = [snapshot('a', 300), snapshot('a', 100), snapshot('b', 200)];
  runs[1].activeNodeId = undefined;
  runs[1].activeNodeIds = [];
  const slots = workflowCapacity(runs, limits, 0);
  expect(slots.nextRelease).toBe(200);
  expect(slots.reserve('p', 'c')).toBe(true);
  const later = workflowCapacity(runs, limits, 200);
  expect(later.reserve('p', 'a')).toBe(false);
  expect(later.reserve('p', 'b')).toBe(true);
  expect(later.nextRelease).toBe(300);
  const released = workflowCapacity(runs, limits, 300);
  expect(released.reserve('p', 'a')).toBe(true);
  expect(released.reserve('p', 'a')).toBe(true);
  expect(released.reserve('p', 'a')).toBe(false);
  expect(released.reserve('p', undefined)).toBe(true);
  expect(released.full()).toBe(true);
});

it('waits for a live retry worker even when a stopped sibling has a deadline', () => {
  const live = snapshot('a', 100);
  live.status = 'running';
  const slots = workflowCapacity([snapshot('a', 200), live], limits, 150);
  expect(slots.nextRelease).toBe(Infinity);
  expect(slots.blockedBy('p', 'a')).toBe('连接限流');
});

it('retains unknown dispatch intents but not stale completed markers after shutdown', () => {
  const run = snapshot('a');
  const single = { ...limits, maxActiveNodes: 1 };
  expect(workflowCapacity([run], single).full()).toBe(true);
  run.jobs.n = { status: 'succeeded', connectionId: 'a' } as VideoStudioJob;
  run.completedNodeIds.push('n');
  expect(workflowCapacity([run], single).full()).toBe(false);
});

it('shares the Codex ceiling across accounts and serializes LibTV per canvas', () => {
  const slots = workflowCapacity([snapshot('codex-image-a'), snapshot('codex-image-b')], limits);
  expect(slots.reserve('p', 'codex-image-c')).toBe(false);
  const connection = 'libtv-cli-' + 'a'.repeat(24);
  expect(slots.reserve('p', connection)).toBe(true);
  expect(slots.reserve('p', connection)).toBe(false);
  expect(slots.reserve('q', connection)).toBe(true);
});
