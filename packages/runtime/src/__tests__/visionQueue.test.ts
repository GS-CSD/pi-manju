import { describe, expect, it, vi } from "vitest";
import { createVisionQueue, type VisionQueueTask } from "../visionQueue";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((innerResolve, innerReject) => {
    resolve = innerResolve;
    reject = innerReject;
  });

  return { promise, resolve, reject };
}

function task(overrides: Partial<VisionQueueTask<string>> = {}): VisionQueueTask<string> {
  return {
    id: overrides.id ?? "vision_1",
    source: overrides.source ?? "screen",
    priority: overrides.priority ?? "background",
    submittedAtMs: overrides.submittedAtMs ?? 1_000,
    staleFrameTtlMs: overrides.staleFrameTtlMs,
    maxLatencyMs: overrides.maxLatencyMs,
    payload: overrides.payload ?? "frame"
  };
}

describe("createVisionQueue", () => {
  it("runs only the configured number of vision tasks in parallel", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const third = deferred<string>();
    const worker = vi.fn((item: VisionQueueTask<string>) => {
      if (item.id === "vision_1") {
        return first.promise;
      }

      if (item.id === "vision_2") {
        return second.promise;
      }

      return third.promise;
    });
    const queue = createVisionQueue<string, string>({
      maxParallel: 2,
      worker
    });

    const results = [
      queue.enqueue(task({ id: "vision_1" })),
      queue.enqueue(task({ id: "vision_2" })),
      queue.enqueue(task({ id: "vision_3" }))
    ];

    expect(worker).toHaveBeenCalledTimes(2);
    expect(queue.snapshot()).toMatchObject({
      running: 2,
      queued: 1
    });

    first.resolve("first");
    await expect(results[0]).resolves.toBe("first");

    expect(worker).toHaveBeenCalledTimes(3);
    second.resolve("second");
    third.resolve("third");
    await expect(Promise.all(results)).resolves.toEqual(["first", "second", "third"]);
  });

  it("keeps only the newest queued background frame when latest-only mode is enabled", async () => {
    const running = deferred<string>();
    const worker = vi.fn((item: VisionQueueTask<string>) => {
      if (item.id === "vision_1") {
        return running.promise;
      }

      return Promise.resolve(item.id);
    });
    const queue = createVisionQueue<string, string>({
      maxParallel: 1,
      dropPolicy: "latest_only",
      worker
    });

    const first = queue.enqueue(task({ id: "vision_1", priority: "background" }));
    const oldQueued = queue.enqueue(task({ id: "vision_2", priority: "background", submittedAtMs: 1_001 }));
    const newestQueued = queue.enqueue(task({ id: "vision_3", priority: "background", submittedAtMs: 1_002 }));

    await expect(oldQueued).rejects.toMatchObject({
      code: "dropped"
    });
    expect(queue.snapshot()).toMatchObject({
      running: 1,
      queued: 1,
      dropped: 1
    });

    running.resolve("vision_1");
    await expect(first).resolves.toBe("vision_1");
    await expect(newestQueued).resolves.toBe("vision_3");
    expect(worker).toHaveBeenCalledTimes(2);
  });

  it("prioritizes user-triggered frames over background frames", async () => {
    const running = deferred<string>();
    const worker = vi.fn((item: VisionQueueTask<string>) => {
      if (item.id === "vision_1") {
        return running.promise;
      }

      return Promise.resolve(item.id);
    });
    const queue = createVisionQueue<string, string>({
      maxParallel: 1,
      worker
    });

    const first = queue.enqueue(task({ id: "vision_1", priority: "background" }));
    const background = queue.enqueue(task({ id: "vision_2", priority: "background" }));
    const userTriggered = queue.enqueue(task({ id: "vision_3", priority: "user" }));

    running.resolve("vision_1");
    await expect(first).resolves.toBe("vision_1");
    await expect(userTriggered).resolves.toBe("vision_3");
    await expect(background).resolves.toBe("vision_2");
    expect(worker.mock.calls.map(call => call[0].id)).toEqual(["vision_1", "vision_3", "vision_2"]);
  });

  it("rejects stale queued frames before they reach the worker", async () => {
    const running = deferred<string>();
    let now = 1_000;
    const worker = vi.fn((item: VisionQueueTask<string>) => {
      if (item.id === "vision_1") {
        return running.promise;
      }

      return Promise.resolve(item.id);
    });
    const queue = createVisionQueue<string, string>({
      maxParallel: 1,
      now: () => now,
      worker
    });

    const first = queue.enqueue(task({ id: "vision_1", submittedAtMs: 1_000 }));
    const stale = queue.enqueue(task({ id: "vision_2", submittedAtMs: 1_000, staleFrameTtlMs: 100 }));
    const fresh = queue.enqueue(task({ id: "vision_3", submittedAtMs: 1_000, staleFrameTtlMs: 1_000 }));

    now = 1_200;
    running.resolve("vision_1");

    await expect(first).resolves.toBe("vision_1");
    await expect(stale).rejects.toMatchObject({
      code: "stale"
    });
    await expect(fresh).resolves.toBe("vision_3");
    expect(worker.mock.calls.map(call => call[0].id)).toEqual(["vision_1", "vision_3"]);
  });

  it("times out slow model work and frees the slot for the next frame", async () => {
    vi.useFakeTimers();
    const slow = deferred<string>();
    const worker = vi.fn((item: VisionQueueTask<string>) => {
      if (item.id === "vision_1") {
        return slow.promise;
      }

      return Promise.resolve(item.id);
    });
    const queue = createVisionQueue<string, string>({
      maxParallel: 1,
      worker
    });

    const timedOut = queue.enqueue(task({ id: "vision_1", maxLatencyMs: 50 }));
    const next = queue.enqueue(task({ id: "vision_2" }));
    const timedOutExpectation = expect(timedOut).rejects.toMatchObject({
      code: "timeout"
    });

    await vi.advanceTimersByTimeAsync(51);
    await timedOutExpectation;
    await expect(next).resolves.toBe("vision_2");
    expect(queue.snapshot()).toMatchObject({
      running: 0,
      queued: 0,
      timedOut: 1
    });

    vi.useRealTimers();
  });
});
