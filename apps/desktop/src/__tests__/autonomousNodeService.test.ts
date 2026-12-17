import { describe, expect, it, vi } from "vitest";
import { createAutonomousNodeService, parseAutonomousRun } from "../agent/autonomous/autonomousNodeService";
import type { AutonomousNodeRun } from "../agent/autonomous/autonomousNodeTypes";

function record(id = "auto_1"): AutonomousNodeRun {
  return { id, projectId: id, nodeId: "n", revisionId: "r", status: "running", phase: "planning", goal: "goal", createdAt: 1, updatedAt: 1, sequence: 1,
    policy: { maxRounds: 2, maxToolCalls: 2, maxTokens: 32768, maxDurationMs: 60000, maxCostMicros: 1000, controllerCallCostMicros: 10, generationCostMicros: 100 },
    ledger: { rounds: 1, toolCalls: 0, reservedTokens: 8192, reportedTokens: 0, reservedCostMicros: 10 }, costBasis: "approved_reservation",
    pendingEffect: "controller", jobs: [], generationInputs: [], history: [] };
}

describe("autonomous node recovery", () => {
  it("loads all records before persisting recovery and never restarts model calls", async () => {
    const saved: AutonomousNodeRun[][] = []; const prepare = vi.fn(); const execute = vi.fn();
    const service = createAutonomousNodeService({ store: { load: async () => [record(), record("auto_2")], save: async runs => { saved.push(structuredClone(runs)); } }, prepare, execute, isProjectBusy: () => false });
    await service.ready();
    expect(saved.every(runs => runs.length === 2)).toBe(true);
    expect((await service.get("auto_1"))?.status).toBe("paused");
    expect(service.isProjectBusy("auto_1")).toBe(true);
    expect(prepare).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
  });
  it("rejects corrupt records instead of discarding unknown tasks", async () => {
    const service = createAutonomousNodeService({ store: { load: async () => [{ ...record(), jobs: [{ id: "bad" }] } as never], save: vi.fn() }, prepare: vi.fn(), execute: vi.fn(), isProjectBusy: () => false });
    await expect(service.ready()).rejects.toThrow();
    expect(() => parseAutonomousRun({ ...record(), policy: { ...record().policy, maxRounds: 100 } })).toThrow();
  });
  it("fails closed after storage errors", async () => {
    const service = createAutonomousNodeService({ store: { load: async () => [record()], save: async () => { throw new Error("disk unavailable"); } }, prepare: vi.fn(), execute: vi.fn(), isProjectBusy: () => false });
    await expect(service.ready()).rejects.toThrow(); expect(service.isProjectBusy("any-project")).toBe(true);
  });
  it("discards retired learning fields without losing pending task state", () => {
    const parsed = parseAutonomousRun({ ...record(), genome: { legacy: true }, comparisonContext: { legacy: true }, learningRecordIds: ["old-record"] });
    expect(parsed).toEqual(record());
    expect(() => parseAutonomousRun({ ...record(), unexpected: true })).toThrow();
  });
});
