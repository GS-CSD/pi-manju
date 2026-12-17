import { useEffect, useRef } from 'react';

/** Consume a round only after its refreshed viewport is ready and capture actually starts. */
export function useSceneReviewTrigger(trigger: number, ready: boolean, review: () => Promise<void>) {
  const consumed = useRef(0);
  const latest = useRef(review);
  latest.current = review;
  useEffect(() => {
    if (!trigger) { consumed.current = 0; return; }
    if (trigger === consumed.current || !ready) return;
    let first = 0, second = 0;
    first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        consumed.current = trigger;
        void latest.current();
      });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [trigger, ready]);
}
