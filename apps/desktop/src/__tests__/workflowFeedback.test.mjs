import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkflowFeedback } from '../canvas/workflow/workflowFeedback.ts';

// The public API accepts a fake millisecond clock directly. No provider or DB imports.
const ok = { connectionId: 'a', modelId: 'm', operationId: 'op', status: 'succeeded', outputs: [{ uri: 'fixture:result' }] };
const failed = { ...ok, status: 'failed', outputs: [] };

test('one initial token, connection isolation, absolute wake and no idle burst', () => {
  const f = new WorkflowFeedback(2);
  for (const rate of [-1, 1.5, 601, NaN]) assert.throws(() => f.configure('a', rate, false, 0), RangeError);
  f.configure('a', 7, false, 100);
  assert.equal(f.take('a', 100, 2), false);
  assert.equal(f.take('a', 100, 1), true);
  assert.equal(f.take('a', 100, 0), false);
  assert.equal(f.take('b', 100, 0), true);
  f.configure('a', 7, false, 200);
  assert.equal(f.inspect('a', 200).cooldownUntil, 8672);
  assert.equal(f.take('a', 8671, 0), false);
  assert.equal(f.take('a', 8672, 0), true);
  assert.equal(f.take('a', 100000, 0), true);
  assert.equal(f.take('a', 100000, 0), false);
  f.configure('a', 0, false, 100000);
  assert.equal(f.take('a', 100000, 1), true);
});

test('AIMD, circuit and single drained probe; all outcomes release the reservation', () => {
  const f = new WorkflowFeedback(8);
  let now = 100;
  f.configure('a', 0, true, now);
  for (const limit of [4, 2, 1]) {
    assert.ok(f.take('a', now, 0));
    f.finish('a', now, failed, 10);
    assert.equal(f.inspect('a', now).limit, limit);
  }
  for (const receipt of [failed, undefined, { ...ok, status: 'cancelled' }, ok]) {
    const view = f.inspect('a', now);
    if (view.state === 'open') {
      assert.equal(view.cooldownUntil, now + 30000);
      assert.equal(f.take('a', view.cooldownUntil - 1, 0), false);
      now = view.cooldownUntil;
    }
    assert.equal(f.inspect('a', now).state, 'half-open');
    assert.equal(f.take('a', now, 1), false);
    assert.ok(f.take('a', now, 0));
    assert.equal(f.take('a', now, 0), false);
    f.finish('a', now, receipt, 10);
    if (receipt === failed) assert.equal(f.inspect('a', now).state, 'open');
  }
  assert.equal(f.inspect('a', now).state, 'closed');
  assert.equal(f.inspect('a', now).limit, 2);
  for (let i = 0; i < 10; i++) f.finish('a', now, ok, 1);
  assert.equal(f.inspect('a', now).limit, 8);
});

test('only the original probe can settle a half-open connection or spend its retry', () => {
  const f = new WorkflowFeedback(4);
  f.configure('a', 0, true, 0);
  for (let i = 0; i < 3; i++) f.finish('a', i, failed, 10, 'other');
  assert.ok(f.takeRetry('a', 31000, 'probe'));
  f.finish('a', 31001, ok, 2, 'late');
  assert.equal(f.inspect('a', 31001).state, 'half-open');
  assert.equal(f.takeRetry('a', 31001, 'other'), false);
  f.finish('a', 31002, ok, 2, 'probe');
  assert.equal(f.inspect('a', 31002).state, 'closed');
});

test('later token deadline dominates breaker; disabling adaptation preserves rate', () => {
  const f = new WorkflowFeedback(4);
  f.configure('a', 1, true, 0);
  for (const now of [0, 60000, 120000]) {
    assert.ok(f.take('a', now, 0));
    f.finish('a', now, failed, 1);
  }
  assert.equal(f.inspect('a', 120000).cooldownUntil, 180000);
  f.configure('a', 1, false, 120000);
  assert.equal(f.inspect('a', 120000).state, 'closed');
  assert.equal(f.inspect('a', 120000).limit, 4);
  assert.equal(f.take('a', 179999, 0), false);
});

test('EWMA counts only matching valid completions and isolates tuple keys', () => {
  const f = new WorkflowFeedback(1);
  for (const patch of [{ outputs: [] }, { connectionId: 'b' }, { status: 'running' }, { status: 'cancelled' },
    { status: 'failed' }, { error: {} }, { textCheckpoint: { complete: false } }, { modelId: 'other' }, { operationId: 'other' }]) {
    f.finish('a', 0, { ...ok, ...patch }, 999);
  }
  for (const ms of [NaN, Infinity, -1, 0, 100, 200]) f.finish('a', 0, ok, ms);
  assert.equal(f.estimate('a', 'm', 'op'), undefined);
  f.finish('a', 0, ok, 225);
  assert.equal(f.estimate('a', 'm', 'op'), 150);
  assert.equal(f.estimate('b', 'm', 'op'), undefined);
});

test('LRU touches estimates, evicts only sample series, never gates', () => {
  const f = new WorkflowFeedback(2);
  f.configure('a', 600, true, 0);
  assert.ok(f.take('a', 0, 0));
  f.finish('a', 0, failed, 1);
  const before = f.inspect('a', 0);
  const add = connectionId => {
    for (let i = 0; i < 3; i++) f.finish(connectionId, 0, { ...ok, connectionId }, 5);
  };
  for (let i = 0; i < 256; i++) add(String(i));
  assert.equal(f.estimate('0', 'm', 'op'), 5);
  add('256');
  assert.equal(f.estimate('0', 'm', 'op'), 5);
  assert.equal(f.estimate('1', 'm', 'op'), undefined);
  assert.deepEqual(f.inspect('a', 0), before);
  assert.equal(f.take('a', 99, 0), false);
});
