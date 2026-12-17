import {
  createSkillCenter,
  createSkillCenterFromSnapshot,
  type SkillCenter,
  type SkillCenterPublishResult,
  type SkillCenterSnapshot
} from "./skillCenter";
import { createSkillChainLedger, type SkillChainRecord } from "./skillChain";
import { createSkillRegistry, hashSkillPackage, type SkillPackage, type SkillPermission, type SkillRisk } from "./skills";
import { createSkillFederationBundle } from "./skillFederation";

export type UnifiedTaskStatus =
  | "queued"
  | "running"
  | "waiting_permission"
  | "waiting_dependency"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export type UnifiedTaskPriority = "low" | "normal" | "high" | "urgent";

export type UnifiedTaskInput = {
  title: string;
  intent: string;
  priority?: UnifiedTaskPriority;
  createdBy: string;
  parentTaskId?: string;
  context?: Record<string, unknown>;
};

export type UnifiedTask = UnifiedTaskInput & {
  id: string;
  status: UnifiedTaskStatus;
  priority: UnifiedTaskPriority;
  createdAt: string;
  updatedAt: string;
  assignedAgentId?: string;
  result?: unknown;
  error?: string;
  waitingReason?: string;
};

export type TaskTransitionEvent =
  | "start"
  | "await_permission"
  | "await_dependency"
  | "requeue"
  | "resume"
  | "pause"
  | "complete"
  | "fail"
  | "cancel";

export type TaskTransitionMeta = {
  agentId?: string;
  reason?: string;
  result?: unknown;
  error?: string;
};

export type TaskStateMachine = {
  create(input: UnifiedTaskInput): UnifiedTask;
  transition(taskId: string, event: TaskTransitionEvent, meta?: TaskTransitionMeta): UnifiedTask;
  get(taskId: string): UnifiedTask | undefined;
  list(): UnifiedTask[];
  snapshot(): TaskStateMachineSnapshot;
};

export type TaskStateMachineSnapshot = {
  tasks: UnifiedTask[];
};

export type TaskStateMachineOptions = {
  now?: () => string;
  id?: () => string;
  seedTasks?: UnifiedTask[];
};

const TASK_TERMINAL_STATUSES = new Set<UnifiedTaskStatus>(["completed", "failed", "cancelled"]);

function cloneTask(task: UnifiedTask): UnifiedTask {
  return {
    ...task,
    context: task.context ? { ...task.context } : undefined
  };
}

function createTaskId(): string {
  return `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function assertTransitionAllowed(task: UnifiedTask, event: TaskTransitionEvent): void {
  if (TASK_TERMINAL_STATUSES.has(task.status)) {
    throw new Error(`Cannot transition terminal task ${task.id} with event ${event}.`);
  }

  const allowedByStatus: Record<UnifiedTaskStatus, TaskTransitionEvent[]> = {
    queued: ["start", "cancel"],
    running: ["await_permission", "await_dependency", "requeue", "pause", "complete", "fail", "cancel"],
    waiting_permission: ["resume", "fail", "cancel"],
    waiting_dependency: ["resume", "fail", "cancel"],
    paused: ["resume", "fail", "cancel"],
    completed: [],
    failed: [],
    cancelled: []
  };

  if (!allowedByStatus[task.status].includes(event)) {
    throw new Error(`Cannot transition task ${task.id} from ${task.status} with event ${event}.`);
  }
}

export function createTaskStateMachine(options: TaskStateMachineOptions = {}): TaskStateMachine {
  const tasksById = new Map((options.seedTasks ?? []).map(task => [task.id, cloneTask(task)]));
  const now = options.now ?? (() => new Date().toISOString());
  const id = options.id ?? createTaskId;

  function getTask(taskId: string): UnifiedTask {
    const task = tasksById.get(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} was not found.`);
    }
    return task;
  }

  return {
    create(input) {
      const timestamp = now();
      const task: UnifiedTask = {
        ...input,
        id: id(),
        priority: input.priority ?? "normal",
        status: "queued",
        createdAt: timestamp,
        updatedAt: timestamp,
        context: input.context ? { ...input.context } : undefined
      };
      tasksById.set(task.id, task);
      return cloneTask(task);
    },

    transition(taskId, event, meta = {}) {
      const task = getTask(taskId);
      assertTransitionAllowed(task, event);

      const nextStatusByEvent: Record<TaskTransitionEvent, UnifiedTaskStatus> = {
        start: "running",
        await_permission: "waiting_permission",
        await_dependency: "waiting_dependency",
        requeue: "queued",
        resume: "running",
        pause: "paused",
        complete: "completed",
        fail: "failed",
        cancel: "cancelled"
      };

      task.status = nextStatusByEvent[event];
      task.updatedAt = now();
      if (event === "requeue") {
        delete task.assignedAgentId;
      } else if (meta.agentId) {
        task.assignedAgentId = meta.agentId;
      }
      task.waitingReason = event === "await_permission" || event === "await_dependency" ? meta.reason : undefined;
      task.result = event === "complete" ? meta.result : task.result;
      task.error = event === "fail" ? meta.error ?? meta.reason : task.error;
      return cloneTask(task);
    },

    get(taskId) {
      const task = tasksById.get(taskId);
      return task ? cloneTask(task) : undefined;
    },

    list() {
      return [...tasksById.values()].map(cloneTask);
    },

    snapshot() {
      return {
        tasks: [...tasksById.values()].map(cloneTask)
      };
    }
  };
}

export type QueueTaskInput = UnifiedTaskInput & {
  runAfterMs?: number;
};

export type LongRunningTaskQueueOptions = {
  machine?: TaskStateMachine;
  nowMs?: () => number;
  leaseMs?: number;
  snapshot?: LongRunningTaskQueueSnapshot;
};

export type LongRunningTaskQueue = {
  enqueue(input: QueueTaskInput): UnifiedTask;
  leaseDue(limit: number, workerId: string): UnifiedTask[];
  ack(taskId: string, status: "completed" | "failed" | "cancelled", result?: unknown): UnifiedTask;
  snapshot(): LongRunningTaskQueueSnapshot;
};

export type TaskLease = {
  taskId: string;
  workerId: string;
  expiresAtMs: number;
};

export type LongRunningTaskQueueSnapshot = {
  tasks: UnifiedTask[];
  leases: TaskLease[];
  runAfter: Record<string, number>;
};

export function createLongRunningTaskQueue(options: LongRunningTaskQueueOptions = {}): LongRunningTaskQueue {
  const machine = options.machine ?? createTaskStateMachine({ seedTasks: options.snapshot?.tasks });
  const nowMs = options.nowMs ?? Date.now;
  const leaseMs = Math.max(1, Math.floor(options.leaseMs ?? 30_000));
  const runAfterByTaskId = new Map<string, number>(
    Object.entries(options.snapshot?.runAfter ?? {}).map(([taskId, runAfterMs]) => [
      taskId,
      Number.isFinite(runAfterMs) ? runAfterMs : 0
    ])
  );
  const leasesByTaskId = new Map<string, { workerId: string; expiresAtMs: number }>(
    (options.snapshot?.leases ?? []).map(lease => [
      lease.taskId,
      {
        workerId: lease.workerId,
        expiresAtMs: Number.isFinite(lease.expiresAtMs) ? lease.expiresAtMs : 0
      }
    ])
  );

  function createLease(taskId: string, workerId: string): void {
    leasesByTaskId.set(taskId, {
      workerId,
      expiresAtMs: nowMs() + leaseMs
    });
  }

  return {
    enqueue(input) {
      const task = machine.create(input);
      runAfterByTaskId.set(task.id, input.runAfterMs ?? nowMs());
      return task;
    },

    leaseDue(limit, workerId) {
      const leased: UnifiedTask[] = [];
      for (const task of machine.list()) {
        if (leased.length >= limit) {
          break;
        }
        if ((runAfterByTaskId.get(task.id) ?? 0) > nowMs()) {
          continue;
        }

        const lease = leasesByTaskId.get(task.id);
        const activeLease = lease && lease.expiresAtMs > nowMs();
        if (activeLease) {
          continue;
        }

        if (task.status !== "queued" && task.status !== "running") {
          continue;
        }

        if (task.status === "running") {
          machine.transition(task.id, "requeue", { reason: "Lease expired before acknowledgement." });
        }

        createLease(task.id, workerId);
        leased.push(machine.transition(task.id, "start", { agentId: workerId }));
      }
      return leased;
    },

    ack(taskId, status, result) {
      leasesByTaskId.delete(taskId);
      if (status === "completed") {
        return machine.transition(taskId, "complete", { result });
      }
      if (status === "cancelled") {
        return machine.transition(taskId, "cancel", { result });
      }
      return machine.transition(taskId, "fail", { error: typeof result === "string" ? result : "Task failed." });
    },

    snapshot() {
      return {
        tasks: machine.snapshot().tasks,
        leases: [...leasesByTaskId.entries()].map(([taskId, lease]) => ({ taskId, ...lease })),
        runAfter: Object.fromEntries(runAfterByTaskId.entries())
      };
    }
  };
}

export type AgentContextKind = "goal" | "plan" | "evidence" | "tool_result" | "memory" | "constraint" | "handoff" | "error";

export type AgentContextPacket = {
  id: string;
  taskId: string;
  fromAgentId: string;
  toAgentId?: string;
  kind: AgentContextKind;
  payload: unknown;
  dedupeKey?: string;
  ttlMs?: number;
  createdAtMs: number;
};

export type AgentContextInput = Omit<AgentContextPacket, "id" | "createdAtMs">;

export type AgentContextProtocol = {
  publish(input: AgentContextInput): AgentContextPacket;
  readForAgent(agentId: string, taskId?: string): AgentContextPacket[];
  setNowMs(now: () => number): void;
  snapshot(): AgentContextSnapshot;
};

export type AgentContextSnapshot = {
  packets: AgentContextPacket[];
};

export function createAgentContextProtocol(
  options: { nowMs?: () => number; id?: () => string; snapshot?: AgentContextSnapshot } = {}
): AgentContextProtocol {
  const packets: AgentContextPacket[] = (options.snapshot?.packets ?? []).map(packet => ({ ...packet }));
  let nowMs = options.nowMs ?? Date.now;
  const id = options.id ?? (() => `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  function isExpired(packet: AgentContextPacket): boolean {
    return typeof packet.ttlMs === "number" && packet.createdAtMs + packet.ttlMs <= nowMs();
  }

  return {
    publish(input) {
      if (input.dedupeKey) {
        const duplicate = packets.find(
          packet =>
            packet.taskId === input.taskId &&
            packet.toAgentId === input.toAgentId &&
            packet.kind === input.kind &&
            packet.dedupeKey === input.dedupeKey &&
            !isExpired(packet)
        );
        if (duplicate) {
          return { ...duplicate };
        }
      }

      const packet: AgentContextPacket = {
        ...input,
        id: id(),
        createdAtMs: nowMs()
      };
      packets.push(packet);
      return { ...packet };
    },

    readForAgent(agentId, taskId) {
      return packets
        .filter(packet => !isExpired(packet))
        .filter(packet => !taskId || packet.taskId === taskId)
        .filter(packet => !packet.toAgentId || packet.toAgentId === agentId)
        .map(packet => ({ ...packet }));
    },

    setNowMs(nextNow) {
      nowMs = nextNow;
    },

    snapshot() {
      return {
        packets: packets.filter(packet => !isExpired(packet)).map(packet => ({ ...packet }))
      };
    }
  };
}

export type PermissionAction = SkillPermission | "shell.run" | "skill.install" | "workflow.publish";
export type PermissionDecision = "approved" | "denied";
export type PermissionStatus = "pending" | PermissionDecision | "expired";

export type PermissionRequest = {
  id: string;
  taskId: string;
  agentId: string;
  action: PermissionAction;
  risk: SkillRisk;
  summary: string;
  resource?: string;
  status: PermissionStatus;
  requestedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  reason?: string;
};

export type PermissionCenter = {
  request(input: Omit<PermissionRequest, "id" | "status" | "requestedAt">): PermissionRequest;
  resolve(id: string, decision: PermissionDecision, meta: { decidedBy: string; reason?: string }): PermissionRequest;
  canExecute(id: string): boolean;
  pending(): PermissionRequest[];
  get(id: string): PermissionRequest | undefined;
  snapshot(): PermissionCenterSnapshot;
};

export type PermissionCenterSnapshot = {
  requests: PermissionRequest[];
};

export function createPermissionCenter(
  options: { now?: () => string; id?: () => string; snapshot?: PermissionCenterSnapshot } = {}
): PermissionCenter {
  const requestsById = new Map((options.snapshot?.requests ?? []).map(request => [request.id, { ...request }]));
  const now = options.now ?? (() => new Date().toISOString());
  const id = options.id ?? (() => `perm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  function clone(request: PermissionRequest): PermissionRequest {
    return { ...request };
  }

  return {
    request(input) {
      const request: PermissionRequest = {
        ...input,
        id: id(),
        status: "pending",
        requestedAt: now()
      };
      requestsById.set(request.id, request);
      return clone(request);
    },

    resolve(id, decision, meta) {
      const request = requestsById.get(id);
      if (!request) {
        throw new Error(`Permission request ${id} was not found.`);
      }
      if (request.status !== "pending") {
        throw new Error(`Permission request ${id} is already ${request.status}.`);
      }
      request.status = decision;
      request.decidedAt = now();
      request.decidedBy = meta.decidedBy;
      request.reason = meta.reason;
      return clone(request);
    },

    canExecute(id) {
      return requestsById.get(id)?.status === "approved";
    },

    pending() {
      return [...requestsById.values()].filter(request => request.status === "pending").map(clone);
    },

    get(id) {
      const request = requestsById.get(id);
      return request ? clone(request) : undefined;
    },

    snapshot() {
      return {
        requests: [...requestsById.values()].map(clone)
      };
    }
  };
}

export type SkillVerificationCheck = {
  id: string;
  ok: boolean;
  detail: string;
};

export type SkillRelease = {
  id: string;
  skillId: string;
  version: string;
  packageHash: string;
  sourceNodeId: string;
  verificationStatus: "verified" | "failed";
  checks: SkillVerificationCheck[];
  submittedAt: string;
  chainRecord?: SkillChainRecord;
};

export type SkillReleasePipelineResult = {
  status: "published" | "rejected";
  release: SkillRelease;
  publishResult?: SkillCenterPublishResult;
};

export type SkillReleasePipeline = {
  submit(input: { skill: SkillPackage; sourceNodeId: string; checks: SkillVerificationCheck[] }): Promise<SkillReleasePipelineResult>;
  releases(): SkillRelease[];
  center: SkillCenter;
  snapshot(): SkillReleasePipelineSnapshot;
};

export type SkillReleasePipelineSnapshot = {
  releases: SkillRelease[];
  center: SkillCenterSnapshot;
};

export function createSkillReleasePipeline(
  options: { now?: () => string; center?: SkillCenter; snapshot?: SkillReleasePipelineSnapshot } = {}
): SkillReleasePipeline {
  const now = options.now ?? (() => new Date().toISOString());
  const center = options.center ?? (options.snapshot?.center ? createSkillCenterFromSnapshot(options.snapshot.center) : createSkillCenter(now));
  const releases: SkillRelease[] = (options.snapshot?.releases ?? []).map(release => ({
    ...release,
    checks: release.checks.map(check => ({ ...check })),
    chainRecord: release.chainRecord
      ? {
          ...release.chainRecord,
          dependencyHashes: [...release.chainRecord.dependencyHashes]
        }
      : undefined
  }));

  return {
    center,

    async submit({ skill, sourceNodeId, checks }) {
      const packageHash = await hashSkillPackage(skill);
      const verificationStatus = checks.length > 0 && checks.every(check => check.ok) ? "verified" : "failed";
      const release: SkillRelease = {
        id: `release_${packageHash.slice(7, 19)}`,
        skillId: skill.id,
        version: skill.version,
        packageHash,
        sourceNodeId,
        verificationStatus,
        checks: checks.map(check => ({ ...check })),
        submittedAt: now()
      };

      if (verificationStatus === "failed") {
        releases.push(release);
        return {
          status: "rejected",
          release: { ...release, checks: release.checks.map(check => ({ ...check })) }
        };
      }

      const registry = createSkillRegistry(now);
      const ledger = createSkillChainLedger(now);
      const record = await registry.register(skill);
      registry.setTrust(skill.id, "verified");
      const chainRecord = await ledger.append({
        skillId: skill.id,
        version: skill.version,
        packageHash: record.hash,
        creatorNodeId: sourceNodeId,
        status: "verified",
        risk: skill.risk,
        trustScore: 1,
        dependencyHashes: [],
      });
      const bundle = await createSkillFederationBundle({
        skill,
        sourceNodeId,
        exportedAt: now()
      });
      const publishResult = await center.publish(bundle);
      release.chainRecord = chainRecord;
      releases.push(release);

      return {
        status: "published",
        release: {
          ...release,
          checks: release.checks.map(check => ({ ...check }))
        },
        publishResult
      };
    },

    releases() {
      return releases.map(release => ({
        ...release,
        checks: release.checks.map(check => ({ ...check }))
      }));
    },

    snapshot() {
      return {
        center: center.snapshot(),
        releases: releases.map(release => ({
          ...release,
          checks: release.checks.map(check => ({ ...check })),
          chainRecord: release.chainRecord
            ? {
                ...release.chainRecord,
                dependencyHashes: [...release.chainRecord.dependencyHashes]
              }
            : undefined
        }))
      };
    }
  };
}
