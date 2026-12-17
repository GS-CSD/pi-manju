import { describe, expect, it } from "vitest";
import {
  createAgentContextProtocol,
  createLongRunningTaskQueue,
  createPermissionCenter,
  createSkillReleasePipeline,
  createTaskStateMachine
} from "../agentOps";
import type { SkillPackage } from "../skills";

function skill(overrides: Partial<SkillPackage> = {}): SkillPackage {
  return {
    id: "apple_image_skill",
    name: "Apple image skill",
    version: "1.0.0",
    description: "Generate an apple image safely.",
    risk: "low",
    permissions: ["model.image"],
    inputs: [{ name: "prompt", type: "string", required: true, description: "Image prompt" }],
    outputs: [{ name: "image", type: "image", required: true, description: "Generated image" }],
    workflow: [{ id: "generate", title: "Generate", capability: "model.image", description: "Generate image" }],
    verification: [{ id: "artifact", description: "Must return an image artifact." }],
    metadata: {
      authorNodeId: "node_a",
      createdAt: "2026-05-26T00:00:00.000Z"
    },
    ...overrides
  };
}

describe("agent operations core", () => {
  it("moves tasks through a unified lifecycle with guarded transitions", () => {
    const machine = createTaskStateMachine({ now: () => "2026-05-26T00:00:00.000Z" });
    const task = machine.create({
      title: "Generate apple image",
      intent: "image_generation_task",
      priority: "normal",
      createdBy: "root_agent"
    });

    expect(task.status).toBe("queued");
    expect(machine.transition(task.id, "start", { agentId: "image_agent" }).status).toBe("running");
    expect(machine.transition(task.id, "await_permission", { reason: "model.image" }).status).toBe("waiting_permission");
    expect(machine.transition(task.id, "resume").status).toBe("running");
    expect(machine.transition(task.id, "complete", { result: { artifactCount: 1 } }).status).toBe("completed");
    expect(() => machine.transition(task.id, "fail", { error: "too late" })).toThrow(/Cannot transition/);
  });

  it("persists long-running tasks and leases due work without duplicating active leases", () => {
    let currentMs = 10_000;
    const machine = createTaskStateMachine({ now: () => "2026-05-26T00:00:00.000Z" });
    const queue = createLongRunningTaskQueue({
      machine,
      nowMs: () => currentMs,
      leaseMs: 5_000
    });
    const task = queue.enqueue({
      title: "Daily skill verification",
      intent: "skill_verification_task",
      priority: "high",
      runAfterMs: 9_000,
      createdBy: "verifier_agent"
    });

    const leased = queue.leaseDue(1, "worker_a");
    expect(leased.map(item => item.id)).toEqual([task.id]);
    expect(queue.leaseDue(1, "worker_b")).toEqual([]);

    currentMs = 15_001;
    const recovered = queue.leaseDue(1, "worker_b");
    expect(recovered).toMatchObject([
      {
        id: task.id,
        status: "running",
        assignedAgentId: "worker_b"
      }
    ]);

    queue.ack(task.id, "completed", { verified: true });
    expect(queue.snapshot().tasks[0]).toMatchObject({
      id: task.id,
      status: "completed"
    });
  });

  it("restores long-running task queue snapshots after process restart", () => {
    const queue = createLongRunningTaskQueue({
      nowMs: () => 10_000,
      leaseMs: 5_000
    });
    const task = queue.enqueue({
      title: "Render long video",
      intent: "media_workflow_task",
      runAfterMs: 12_000,
      createdBy: "media_agent"
    });

    const restored = createLongRunningTaskQueue({
      snapshot: queue.snapshot(),
      nowMs: () => 12_001,
      leaseMs: 5_000
    });

    expect(restored.leaseDue(1, "worker_after_restart")).toMatchObject([
      {
        id: task.id,
        status: "running",
        assignedAgentId: "worker_after_restart"
      }
    ]);
  });

  it("shares typed context packets across agents with TTL and dedupe keys", () => {
    const protocol = createAgentContextProtocol({ nowMs: () => 1_000 });

    protocol.publish({
      fromAgentId: "research_agent",
      toAgentId: "verifier_agent",
      taskId: "task_1",
      kind: "evidence",
      dedupeKey: "source:a",
      ttlMs: 500,
      payload: { url: "https://example.com/a" }
    });
    protocol.publish({
      fromAgentId: "research_agent",
      toAgentId: "verifier_agent",
      taskId: "task_1",
      kind: "evidence",
      dedupeKey: "source:a",
      ttlMs: 500,
      payload: { url: "https://example.com/a-duplicate" }
    });

    expect(protocol.readForAgent("verifier_agent", "task_1")).toHaveLength(1);
    protocol.setNowMs(() => 1_501);
    expect(protocol.readForAgent("verifier_agent", "task_1")).toEqual([]);
  });

  it("routes risky actions through a permission approval center", () => {
    const center = createPermissionCenter({ now: () => "2026-05-26T00:00:00.000Z" });
    const request = center.request({
      taskId: "task_1",
      agentId: "desktop_agent",
      action: "filesystem.write",
      risk: "high",
      summary: "Create a local file",
      resource: "C:/repo/output.txt"
    });

    expect(request.status).toBe("pending");
    expect(center.canExecute(request.id)).toBe(false);
    expect(center.resolve(request.id, "approved", { decidedBy: "operator" })).toMatchObject({
      status: "approved",
      decidedBy: "operator"
    });
    expect(center.canExecute(request.id)).toBe(true);
  });

  it("verifies skill packages before publishing to the skill center", async () => {
    const pipeline = createSkillReleasePipeline({ now: () => "2026-05-26T00:00:00.000Z" });
    const result = await pipeline.submit({
      skill: skill(),
      sourceNodeId: "node_a",
      checks: [
        { id: "unit", ok: true, detail: "Unit tests passed" },
        { id: "artifact", ok: true, detail: "Image artifact verified" }
      ]
    });

    expect(result.status).toBe("published");
    expect(result.release.verificationStatus).toBe("verified");
    const publishedEntry = pipeline.center.list()[0];
    expect(publishedEntry).toMatchObject({
      skillId: "apple_image_skill",
      sourceNodeId: "node_a"
    });
    expect(pipeline.snapshot().center.bundles.some(bundle => bundle.packageHash === publishedEntry.packageHash)).toBe(true);

    const rejected = await pipeline.submit({
      skill: skill({ id: "unsafe_skill", permissions: ["filesystem.write"], risk: "high" }),
      sourceNodeId: "node_b",
      checks: [{ id: "unit", ok: false, detail: "Missing sandbox test" }]
    });

    expect(rejected.status).toBe("rejected");
    expect(rejected.release.verificationStatus).toBe("failed");
  });
});
