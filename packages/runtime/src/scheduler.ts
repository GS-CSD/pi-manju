export type AgentRole =
  | "root"
  | "research"
  | "desktop"
  | "browser"
  | "code"
  | "image"
  | "verifier"
  | "memory"
  | "voice"
  | "mobile";

export type TaskComplexity = "light" | "medium" | "complex" | "large";
export type CircuitState = "closed" | "open" | "half_open";
export type SchedulerCapability = "chat" | "research" | "browser" | "desktop" | "code" | "verify" | "memory" | "voice" | "mobile" | "synthesis";

export type SchedulerAgentDefinition = {
  id: string;
  role: AgentRole;
  capabilities: SchedulerCapability[];
  fallbackRole?: AgentRole;
  priority?: number;
};

export type SchedulerTask = {
  id: string;
  title: string;
  requiredCapabilities: SchedulerCapability[];
  complexity: TaskComplexity;
};

export type AgentAssignment = {
  taskId: string;
  agentId: string;
  role: AgentRole;
  attempt: number;
  degradedFrom?: string;
  circuitProbe?: boolean;
};

export type SchedulerDecision = {
  taskId: string;
  assignments: AgentAssignment[];
  degraded: boolean;
};

export type AgentHealth = {
  circuit: CircuitState;
  consecutiveFailures: number;
  openedAtMs: number | null;
  lastError?: string;
};

export type AgentResultInput = {
  taskId: string;
  agentId: string;
  ok: boolean;
  retryable?: boolean;
  error?: string;
};

export type AgentExecutionResult = {
  nextAction: "complete" | "retry" | "fail";
  nextAssignment?: AgentAssignment;
  retryDelayMs?: number;
  circuitOpened?: boolean;
};

export type AgentSchedulerOptions = {
  agents: SchedulerAgentDefinition[];
  maxAttempts?: number;
  baseRetryDelayMs?: number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
  now?: () => number;
};

export type AgentScheduler = {
  plan(task: SchedulerTask): SchedulerDecision;
  recordResult(result: AgentResultInput): AgentExecutionResult;
  agentHealth(agentId: string): AgentHealth | undefined;
  setNow(now: () => number): void;
};

const DEFAULT_MAX_ATTEMPTS = 2;
const DEFAULT_BASE_RETRY_DELAY_MS = 250;
const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 3;
const DEFAULT_CIRCUIT_COOLDOWN_MS = 30_000;

const COMPLEXITY_PARALLELISM: Record<TaskComplexity, number> = {
  light: 1,
  medium: 2,
  complex: 4,
  large: 6
};

export function createAgentScheduler(options: AgentSchedulerOptions): AgentScheduler {
  const agents = [...options.agents];
  const healthByAgentId = new Map<string, AgentHealth>();
  const attemptsByTaskAndAgent = new Map<string, number>();
  let now = options.now ?? Date.now;

  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS;
  const circuitFailureThreshold = options.circuitFailureThreshold ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD;
  const circuitCooldownMs = options.circuitCooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS;

  for (const agent of agents) {
    healthByAgentId.set(agent.id, {
      circuit: "closed",
      consecutiveFailures: 0,
      openedAtMs: null
    });
  }

  function attemptKey(taskId: string, agentId: string): string {
    return `${taskId}:${agentId}`;
  }

  function currentAttempt(taskId: string, agentId: string): number {
    return attemptsByTaskAndAgent.get(attemptKey(taskId, agentId)) ?? 1;
  }

  function setAttempt(taskId: string, agentId: string, attempt: number): void {
    attemptsByTaskAndAgent.set(attemptKey(taskId, agentId), attempt);
  }

  function healthFor(agentId: string): AgentHealth {
    const health = healthByAgentId.get(agentId);
    if (health) {
      return health;
    }

    const nextHealth: AgentHealth = {
      circuit: "closed",
      consecutiveFailures: 0,
      openedAtMs: null
    };
    healthByAgentId.set(agentId, nextHealth);
    return nextHealth;
  }

  function circuitAllowsAssignment(agentId: string): { allowed: boolean; probe: boolean } {
    const health = healthFor(agentId);

    if (health.circuit === "closed") {
      return { allowed: true, probe: false };
    }

    if (health.circuit === "half_open") {
      return { allowed: true, probe: true };
    }

    const openedAtMs = health.openedAtMs ?? 0;
    if (now() - openedAtMs >= circuitCooldownMs) {
      health.circuit = "half_open";
      return { allowed: true, probe: true };
    }

    return { allowed: false, probe: false };
  }

  function scoreAgent(task: SchedulerTask, candidate: SchedulerAgentDefinition): number {
    const capabilityMatches = task.requiredCapabilities.filter(capability => candidate.capabilities.includes(capability)).length;
    const priority = candidate.priority ?? 0;
    return capabilityMatches * 100 + priority;
  }

  function isCapable(task: SchedulerTask, candidate: SchedulerAgentDefinition): boolean {
    return task.requiredCapabilities.every(capability => candidate.capabilities.includes(capability));
  }

  function buildAssignment(
    task: SchedulerTask,
    candidate: SchedulerAgentDefinition,
    degradedFrom?: string,
    circuitProbe?: boolean
  ): AgentAssignment {
    return {
      taskId: task.id,
      agentId: candidate.id,
      role: candidate.role,
      attempt: currentAttempt(task.id, candidate.id),
      degradedFrom,
      circuitProbe: circuitProbe || undefined
    };
  }

  function fallbackCandidates(task: SchedulerTask, unavailableAgents: SchedulerAgentDefinition[]): AgentAssignment[] {
    const assignments: AgentAssignment[] = [];

    for (const unavailableAgent of unavailableAgents) {
      if (!unavailableAgent.fallbackRole) {
        continue;
      }

      const fallback = agents.find(candidate => {
        const circuit = circuitAllowsAssignment(candidate.id);
        return candidate.role === unavailableAgent.fallbackRole && circuit.allowed && isCapable(task, candidate);
      });

      if (fallback && !assignments.some(assignment => assignment.agentId === fallback.id)) {
        assignments.push(buildAssignment(task, fallback, unavailableAgent.id));
      }
    }

    return assignments;
  }

  function plan(task: SchedulerTask): SchedulerDecision {
    const desiredParallelism = COMPLEXITY_PARALLELISM[task.complexity];
    const capableAgents = agents
      .filter(candidate => isCapable(task, candidate))
      .sort((left, right) => scoreAgent(task, right) - scoreAgent(task, left));

    const unavailableAgents: SchedulerAgentDefinition[] = [];
    const assignments: AgentAssignment[] = [];

    for (const candidate of capableAgents) {
      const circuit = circuitAllowsAssignment(candidate.id);
      if (!circuit.allowed) {
        unavailableAgents.push(candidate);
        continue;
      }

      const degradedFrom = unavailableAgents.find(unavailableAgent => unavailableAgent.fallbackRole === candidate.role)?.id;
      assignments.push(buildAssignment(task, candidate, degradedFrom, circuit.probe));
      if (assignments.length >= desiredParallelism) {
        break;
      }
    }

    if (assignments.length > 0) {
      return {
        taskId: task.id,
        assignments,
        degraded: assignments.some(assignment => Boolean(assignment.degradedFrom))
      };
    }

    const degradedAssignments = fallbackCandidates(task, unavailableAgents).slice(0, desiredParallelism);
    return {
      taskId: task.id,
      assignments: degradedAssignments,
      degraded: degradedAssignments.length > 0
    };
  }

  function openCircuit(agentId: string, error?: string): void {
    const health = healthFor(agentId);
    health.circuit = "open";
    health.openedAtMs = now();
    health.lastError = error;
  }

  function closeCircuit(agentId: string): void {
    const health = healthFor(agentId);
    health.circuit = "closed";
    health.consecutiveFailures = 0;
    health.openedAtMs = null;
    delete health.lastError;
  }

  function recordResult(result: AgentResultInput): AgentExecutionResult {
    const health = healthFor(result.agentId);

    if (result.ok) {
      closeCircuit(result.agentId);
      return {
        nextAction: "complete"
      };
    }

    health.consecutiveFailures += 1;
    health.lastError = result.error;

    const circuitOpened = health.consecutiveFailures >= circuitFailureThreshold;
    if (circuitOpened) {
      openCircuit(result.agentId, result.error);
    }

    const attempt = currentAttempt(result.taskId, result.agentId);
    const canRetry = Boolean(result.retryable) && attempt < maxAttempts && !circuitOpened;
    if (!canRetry) {
      return {
        nextAction: "fail",
        circuitOpened
      };
    }

    const nextAttempt = attempt + 1;
    setAttempt(result.taskId, result.agentId, nextAttempt);

    const agent = agents.find(candidate => candidate.id === result.agentId);
    if (!agent) {
      return {
        nextAction: "fail",
        circuitOpened
      };
    }

    return {
      nextAction: "retry",
      retryDelayMs: baseRetryDelayMs * 2 ** (nextAttempt - 2),
      circuitOpened,
      nextAssignment: {
        taskId: result.taskId,
        agentId: result.agentId,
        role: agent.role,
        attempt: nextAttempt
      }
    };
  }

  return {
    plan,
    recordResult,

    agentHealth(agentId) {
      const health = healthByAgentId.get(agentId);
      return health ? { ...health } : undefined;
    },

    setNow(nextNow) {
      now = nextNow;
    }
  };
}
