import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useSceneReviewTrigger } from '../videoStudio/modeling/useSceneReviewTrigger';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function frames() {
  let next = 0; const pending = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { pending.set(++next, fn); return next; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
  return () => act(() => { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach(fn => fn(0)); });
}
it('retains a scheduled capture when parent render replaces callbacks, and sends the latest callback once', () => {
  const tick = frames(), old = vi.fn(async () => {}), latest = vi.fn(async () => {});
  const { rerender } = renderHook(({ callback }) => useSceneReviewTrigger(1, true, callback), { initialProps: { callback: old } });
  tick(); rerender({ callback: latest }); tick(); tick();
  expect(old).not.toHaveBeenCalled(); expect(latest).toHaveBeenCalledOnce();
});
it('waits for the rebuilt viewport and consumes each round only after capture, including a restarted loop', () => {
  const tick = frames(), review = vi.fn(async () => {});
  const { rerender, unmount } = renderHook(({ trigger, ready }) => useSceneReviewTrigger(trigger, ready, review), { initialProps: { trigger: 1, ready: true } });
  tick(); rerender({ trigger: 1, ready: false }); tick(); expect(review).not.toHaveBeenCalled();
  rerender({ trigger: 1, ready: true }); tick(); tick(); expect(review).toHaveBeenCalledTimes(1);
  rerender({ trigger: 2, ready: false }); tick(); expect(review).toHaveBeenCalledTimes(1);
  rerender({ trigger: 2, ready: true }); tick(); tick(); expect(review).toHaveBeenCalledTimes(2);
  rerender({ trigger: 0, ready: true }); rerender({ trigger: 1, ready: true }); tick(); tick(); expect(review).toHaveBeenCalledTimes(3);
  rerender({ trigger: 2, ready: true }); tick(); unmount(); tick(); expect(review).toHaveBeenCalledTimes(3);
});
