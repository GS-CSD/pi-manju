import { describe, expect, it } from "vitest";
import {
  createAgentScheduler,
  type AgentExecutionResult,
  type AgentRole,
  type SchedulerAgentDefinition,
  type SchedulerTask
} from "../scheduler";

function agent(
  id: string,
  role: AgentRole,
  capabilities: SchedulerAgentDefinition["capabilities"],
  fallbackRole?: AgentRole
): SchedulerAgentDefinition {
  return {
    id,
    role,
    capabilities,
    fallbackRole
  };
}

function task(overrides: Partial<SchedulerTask> = {}): SchedulerTask {
  return {
    id: "task_1",
    title: "Investigate AI news",
    requiredCapabilities: ["research"],
    complexity: "medium",
    ...overrides
  };
}

describe("createAgentScheduler", () => {
  it("dispatches medium tasks to a bounded parallel worker set", () => {
    const scheduler = createAgentScheduler({
      agents: [
        agent("root_1", "root", ["chat", "synthesis"]),
        agent("research_1", "research", ["research"]),
        agent("browser_1", "browser", ["research", "browser"]),
        agent("verifier_1", "verifier", ["verify"])
      ]
    });

    const decision = scheduler.plan(task());

    expect(decision.assignments.map(assignment => assignment.agentId)).toEqual(["research_1", "browser_1"]);
    expect(decision.assignments.every(assignment => assignment.attempt === 1)).toBe(true);
  });

  it("retries retryable failures on the same agent before opening the circuit", () => {
    const scheduler = createAgentScheduler({
      agents: [agent("research_1", "research", ["research"])],
      maxAttempts: 3,
      circuitFailureThreshold: 3
    });

    let result: AgentExecutionResult = scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: false,
      retryable: true,
      error: "fetch failed"
    });

    expect(result.nextAction).toBe("retry");
    expect(result.retryDelayMs).toBe(250);
    expect(result.nextAssignment).toMatchObject({
      agentId: "research_1",
      attempt: 2
    });

    result = scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: false,
      retryable: true,
      error: "fetch failed again"
    });

    expect(result.nextAction).toBe("retry");
    expect(result.retryDelayMs).toBe(500);
    expect(result.nextAssignment).toMatchObject({
      agentId: "research_1",
      attempt: 3
    });
    expect(scheduler.agentHealth("research_1")?.circuit).toBe("closed");
  });

  it("opens the circuit after repeated retryable failures", () => {
    const scheduler = createAgentScheduler({
      agents: [agent("research_1", "research", ["research"])],
      maxAttempts: 2,
      circuitFailureThreshold: 2
    });

    scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: false,
      retryable: true,
      error: "timeout"
    });
    const result = scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: false,
      retryable: true,
      error: "timeout"
    });

    expect(result.nextAction).toBe("fail");
    expect(result.circuitOpened).toBe(true);
    expect(scheduler.agentHealth("research_1")?.circuit).toBe("open");
  });

  it("degrades to a fallback role when the primary circuit is open", () => {
    const scheduler = createAgentScheduler({
      agents: [
        agent("research_1", "research", ["research"], "root"),
        agent("root_1", "root", ["research", "chat"])
      ],
      circuitFailureThreshold: 1
    });

    scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: false,
      retryable: true,
      error: "provider overloaded"
    });

    const decision = scheduler.plan(task());

    expect(decision.assignments).toEqual([
      expect.objectContaining({
        agentId: "root_1",
        role: "root",
        degradedFrom: "research_1"
      })
    ]);
    expect(decision.degraded).toBe(true);
  });

  it("moves an open circuit to half-open after the cooldown for a probe assignment", () => {
    const scheduler = createAgentScheduler({
      agents: [
        agent("research_1", "research", ["research"], "root"),
        agent("root_1", "root", ["research", "chat"])
      ],
      circuitFailureThreshold: 1,
      circuitCooldownMs: 1_000,
      now: () => 10_000
    });

    scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: false,
      retryable: true,
      error: "timeout"
    });
    expect(scheduler.agentHealth("research_1")?.circuit).toBe("open");

    scheduler.setNow(() => 11_001);
    const decision = scheduler.plan(task());

    expect(decision.assignments[0]).toMatchObject({
      agentId: "research_1",
      circuitProbe: true
    });
    expect(scheduler.agentHealth("research_1")?.circuit).toBe("half_open");
  });

  it("closes a half-open circuit after a successful probe", () => {
    const scheduler = createAgentScheduler({
      agents: [
        agent("research_1", "research", ["research"], "root"),
        agent("root_1", "root", ["research", "chat"])
      ],
      circuitFailureThreshold: 1,
      circuitCooldownMs: 1_000,
      now: () => 10_000
    });

    scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: false,
      retryable: true,
      error: "timeout"
    });
    scheduler.setNow(() => 11_001);
    scheduler.plan(task());

    const result = scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_1",
      ok: true
    });

    expect(result.nextAction).toBe("complete");
    expect(scheduler.agentHealth("research_1")).toMatchObject({
      circuit: "closed",
      consecutiveFailures: 0
    });
  });
});
