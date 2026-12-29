import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkflowDelays } from '../canvas/workflow/workflowDelays';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('shares one timer and drains all due waits including ties', async () => {
  const delays = new WorkflowDelays(Date.now);
  const done: number[] = [];
  const waits = [90, 20, 70, 20, 40, 50, 10].map(ms =>
    delays.wait(ms, new AbortController().signal).then(() => done.push(ms)));
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(20);
  expect(done).toEqual([10, 20, 20]);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(70);
  await Promise.all(waits);
  expect(done).toEqual([10, 20, 20, 40, 50, 70, 90]);
  expect(vi.getTimerCount()).toBe(0);
});

it('resolves cancellations and removes stale wakeups immediately', async () => {
  const now = vi.fn(() => Date.now());
  const delays = new WorkflowDelays(now);
  const controllers = [10, 60, 20, 80, 90, 30, 40].map(() => new AbortController());
  const waits = [10, 60, 20, 80, 90, 30, 40].map((ms, i) => delays.wait(ms, controllers[i].signal));
  for (const i of [3, 0, 2]) {
    controllers[i].abort();
    await expect(waits[i]).resolves.toBeUndefined();
  }
  now.mockClear();
  await vi.advanceTimersByTimeAsync(29);
  expect(now).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
  controllers.forEach(controller => controller.abort());
  await Promise.all(waits);
  await delays.wait(100, controllers[0].signal);
  await delays.wait(0, new AbortController().signal);
  expect(vi.getTimerCount()).toBe(0);
});

it('chunks oversized delays without waking early or spinning', async () => {
  const max = 0x7fffffff;
  const done = vi.fn();
  const signal = new AbortController().signal;
  const remove = vi.spyOn(signal, 'removeEventListener');
  const wait = new WorkflowDelays(Date.now).wait(max + 12.5, signal).then(done);
  await vi.advanceTimersByTimeAsync(max + 12);
  expect(done).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  await wait;
  expect(remove).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
