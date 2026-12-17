export type VisionTaskSource = "screen" | "camera" | "image";
export type VisionTaskPriority = "user" | "interactive" | "background";
export type VisionDropPolicy = "queue_all" | "latest_only";
export type VisionQueueErrorCode = "dropped" | "stale" | "timeout" | "worker_failed";

export type VisionQueueTask<TPayload> = {
  id: string;
  source: VisionTaskSource;
  priority: VisionTaskPriority;
  submittedAtMs: number;
  payload: TPayload;
  staleFrameTtlMs?: number;
  maxLatencyMs?: number;
};

export type VisionQueueError = Error & {
  code: VisionQueueErrorCode;
  taskId: string;
};

export type VisionQueueSnapshot = {
  running: number;
  queued: number;
  completed: number;
  dropped: number;
  stale: number;
  timedOut: number;
  failed: number;
};

export type VisionQueueOptions<TPayload, TResult> = {
  maxParallel: number;
  dropPolicy?: VisionDropPolicy;
  now?: () => number;
  worker(task: VisionQueueTask<TPayload>): Promise<TResult> | TResult;
};

export type VisionQueue<TPayload, TResult> = {
  enqueue(task: VisionQueueTask<TPayload>): Promise<TResult>;
  snapshot(): VisionQueueSnapshot;
};

type QueueEntry<TPayload, TResult> = {
  task: VisionQueueTask<TPayload>;
  resolve(value: TResult): void;
  reject(error: VisionQueueError): void;
};

const PRIORITY_SCORE: Record<VisionTaskPriority, number> = {
  user: 3,
  interactive: 2,
  background: 1
};

function queueError(code: VisionQueueErrorCode, taskId: string, message: string): VisionQueueError {
  const error = new Error(message) as VisionQueueError;
  error.code = code;
  error.taskId = taskId;
  return error;
}

function isStale<TPayload>(task: VisionQueueTask<TPayload>, now: () => number): boolean {
  return typeof task.staleFrameTtlMs === "number" && now() - task.submittedAtMs > task.staleFrameTtlMs;
}

function sortQueue<TPayload, TResult>(queue: Array<QueueEntry<TPayload, TResult>>): void {
  queue.sort((left, right) => {
    const priorityDelta = PRIORITY_SCORE[right.task.priority] - PRIORITY_SCORE[left.task.priority];
    if (priorityDelta !== 0) {
      return priorityDelta;
    }

    return left.task.submittedAtMs - right.task.submittedAtMs;
  });
}

export function createVisionQueue<TPayload, TResult>(
  options: VisionQueueOptions<TPayload, TResult>
): VisionQueue<TPayload, TResult> {
  const maxParallel = Math.max(1, Math.floor(options.maxParallel));
  const dropPolicy = options.dropPolicy ?? "queue_all";
  const now = options.now ?? Date.now;
  const queued: Array<QueueEntry<TPayload, TResult>> = [];
  const stats: VisionQueueSnapshot = {
    running: 0,
    queued: 0,
    completed: 0,
    dropped: 0,
    stale: 0,
    timedOut: 0,
    failed: 0
  };

  function syncQueuedCount(): void {
    stats.queued = queued.length;
  }

  function rejectEntry(entry: QueueEntry<TPayload, TResult>, code: VisionQueueErrorCode): void {
    if (code === "dropped") {
      stats.dropped += 1;
    } else if (code === "stale") {
      stats.stale += 1;
    } else if (code === "timeout") {
      stats.timedOut += 1;
    } else {
      stats.failed += 1;
    }

    entry.reject(queueError(code, entry.task.id, `Vision task ${entry.task.id} ${code}.`));
  }

  function dropQueuedBackgroundFrames(nextTask: VisionQueueTask<TPayload>): void {
    if (dropPolicy !== "latest_only" || nextTask.priority !== "background") {
      return;
    }

    for (let index = queued.length - 1; index >= 0; index -= 1) {
      const entry = queued[index];
      if (entry.task.priority !== "background" || entry.task.source !== nextTask.source) {
        continue;
      }

      queued.splice(index, 1);
      rejectEntry(entry, "dropped");
    }
    syncQueuedCount();
  }

  function nextFreshEntry(): QueueEntry<TPayload, TResult> | undefined {
    sortQueue(queued);

    while (queued.length > 0) {
      const entry = queued.shift();
      if (!entry) {
        break;
      }

      if (isStale(entry.task, now)) {
        rejectEntry(entry, "stale");
        continue;
      }

      syncQueuedCount();
      return entry;
    }

    syncQueuedCount();
    return undefined;
  }

  function runEntry(entry: QueueEntry<TPayload, TResult>): void {
    stats.running += 1;

    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (callback: () => void): void => {
      if (settled) {
        return;
      }

      settled = true;
      if (timeout) {
        clearTimeout(timeout);
      }
      stats.running -= 1;
      callback();
      drain();
    };

    if (typeof entry.task.maxLatencyMs === "number") {
      timeout = setTimeout(() => {
        finish(() => {
          stats.timedOut += 1;
          entry.reject(queueError("timeout", entry.task.id, `Vision task ${entry.task.id} timed out.`));
        });
      }, entry.task.maxLatencyMs);
    }

    let workerResult: Promise<TResult> | TResult;
    try {
      workerResult = options.worker(entry.task);
    } catch (error) {
      finish(() => {
        stats.failed += 1;
        const wrapped = queueError(
          "worker_failed",
          entry.task.id,
          error instanceof Error ? error.message : String(error)
        );
        entry.reject(wrapped);
      });
      return;
    }

    Promise.resolve(workerResult)
      .then(result => {
        finish(() => {
          stats.completed += 1;
          entry.resolve(result);
        });
      })
      .catch(error => {
        finish(() => {
          stats.failed += 1;
          const wrapped = queueError(
            "worker_failed",
            entry.task.id,
            error instanceof Error ? error.message : String(error)
          );
          entry.reject(wrapped);
        });
      });
  }

  function drain(): void {
    while (stats.running < maxParallel) {
      const entry = nextFreshEntry();
      if (!entry) {
        return;
      }

      runEntry(entry);
    }
  }

  return {
    enqueue(task) {
      return new Promise<TResult>((resolve, reject) => {
        const entry: QueueEntry<TPayload, TResult> = {
          task,
          resolve,
          reject
        };

        if (isStale(task, now)) {
          rejectEntry(entry, "stale");
          return;
        }

        dropQueuedBackgroundFrames(task);
        queued.push(entry);
        syncQueuedCount();
        drain();
      });
    },

    snapshot() {
      return {
        ...stats,
        queued: queued.length
      };
    }
  };
}
