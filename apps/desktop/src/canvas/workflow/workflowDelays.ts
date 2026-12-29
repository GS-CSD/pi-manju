type Waiter = {
  at: number;
  index: number;
  finish: () => void;
};

const MAX_TIMER_MS = 0x7fffffff;

export class WorkflowDelays {
  private readonly heap: Waiter[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  wait(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted || !(ms > 0)) return Promise.resolve();
    return new Promise<void>(resolve => {
      const abort = () => {
        const first = item.index === 0;
        this.remove(item);
        if (first) this.arm();
      };
      const item: Waiter = {
        at: this.now() + ms,
        index: this.heap.length,
        finish: () => {
          signal.removeEventListener('abort', abort);
          resolve();
        }
      };
      signal.addEventListener('abort', abort, { once: true });
      this.heap.push(item);
      this.up(item);
      if (item.index === 0) this.arm();
    });
  }

  private arm() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    const first = this.heap[0];
    if (!first || first.at === Infinity) return;
    const remaining = Math.ceil(first.at - this.now());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const now = this.now();
      while (this.heap.length && this.heap[0].at <= now) this.remove(this.heap[0]);
      this.arm();
    }, Math.max(1, Math.min(MAX_TIMER_MS, remaining)));
  }

  private place(item: Waiter, index: number) {
    this.heap[index] = item;
    item.index = index;
  }

  private up(item: Waiter) {
    let index = item.index;
    while (index > 0) {
      const parent = this.heap[(index - 1) >>> 1];
      if (parent.at <= item.at) break;
      const previous = parent.index;
      this.place(parent, index);
      index = previous;
    }
    this.place(item, index);
  }

  private remove(item: Waiter) {
    const last = this.heap.pop()!;
    if (last !== item) {
      let index = item.index;
      // An arbitrary cancellation can move the replacement either way.
      while (2 * index + 1 < this.heap.length) {
        const left = 2 * index + 1;
        const right = this.heap[left + 1];
        const child = right && right.at < this.heap[left].at ? right : this.heap[left];
        if (child.at >= last.at) break;
        const previous = child.index;
        this.place(child, index);
        index = previous;
      }
      last.index = index;
      this.up(last);
    }
    item.finish();
  }
}
