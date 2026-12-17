import { describe, expect, it, vi } from "vitest";
import { runAutonomousNodeLoop } from "../agent/autonomous/autonomousNodeLoop";
import type { AutonomousNodeRun } from "../agent/autonomous/autonomousNodeTypes";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

function run(): AutonomousNodeRun {
  return { id: "auto_test", projectId: "p", nodeId: "n", revisionId: "r", status: "running", phase: "planning",
    goal: "Create an image", createdAt: 0, updatedAt: 0, sequence: 0,
    policy: { maxRounds: 2, maxToolCalls: 2, maxTokens: 32000, maxDurationMs: 60000,
      maxCostMicros: 10000, controllerCallCostMicros: 100, generationCostMicros: 1000 },
    ledger: { rounds: 0, toolCalls: 0, reservedTokens: 0, reportedTokens: 0, reservedCostMicros: 0 },
    costBasis: "approved_reservation", history: [], jobs: [], generationInputs: [] };
}
const job = (status: VideoStudioJob["status"] = "succeeded") => ({ id: "job1", nodeId: "n", projectId: "p", status,
  outputs: status === "succeeded" ? [{ uri: "https://assets.example/result.png" }] : [] } as VideoStudioJob);
function setup(state = run()) {
  const snapshots: AutonomousNodeRun[] = [];
  const controller = vi.fn().mockResolvedValueOnce({ value: { toolId: "image", prompt: "silver robot", rationale: "match goal" }, totalTokens: 50 })
    .mockResolvedValueOnce({ value: { verdict: "accept", feedback: "output metadata present" }, totalTokens: 40 });
  const execute = vi.fn().mockResolvedValue(job());
  const deps = { tools: [{ id: "image", modelId: "m", capabilityId: "image.generate" }], controller, execute,
    persist: vi.fn(async () => { snapshots.push(structuredClone(state)); }), signal: new AbortController().signal,
    now: () => 1, controllerTokenReservation: 4096, evaluationHasMediaEvidence: false };
  return { state, snapshots, deps, controller, execute };
}
describe("autonomous node loop", () => {
  it("reserves and persists before model/tool calls; cannot invent media-quality acceptance", async () => {
    const f = setup();
    f.execute.mockImplementation(async () => {
      expect(f.snapshots.at(-1)?.pendingEffect).toBe("generation");
      expect(f.snapshots.at(-1)?.ledger.toolCalls).toBe(1);
      return job();
    });
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.state.status).toBe("review_required");
    expect(f.state.ledger).toMatchObject({ toolCalls: 1, reportedTokens: 90, reservedCostMicros: 1200 });
    expect(f.state.jobs).toHaveLength(1);
  });
  it("rejects a tool outside the approved allowlist before execution", async () => {
    const f = setup(); f.controller.mockReset().mockResolvedValue({ value: { toolId: "shell", prompt: "x", rationale: "x" }, totalTokens: 1 });
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.execute).not.toHaveBeenCalled(); expect(f.state.status).toBe("failed");
  });
  it("halts at the reservation budget before any paid call", async () => {
    const f = setup(); f.state.policy.maxCostMicros = 50;
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.controller).not.toHaveBeenCalled(); expect(f.state.status).toBe("paused");
  });
  it("does not rerun unknown provider submissions", async () => {
    const f = setup(); f.execute.mockResolvedValue(job("paused"));
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.controller).toHaveBeenCalledTimes(1); expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.state.status).toBe("paused"); expect(f.state.jobs[0].id).toBe("job1");
  });
  it("allows bounded replanning with feedback after a known successful result", async () => {
    const f = setup(); f.controller.mockReset()
      .mockResolvedValueOnce({ value: { toolId: "image", prompt: "first", rationale: "plan" }, totalTokens: 1 })
      .mockResolvedValueOnce({ value: { verdict: "revise", feedback: "need another composition" }, totalTokens: 1 })
      .mockResolvedValueOnce({ value: { toolId: "image", prompt: "second", rationale: "address feedback" }, totalTokens: 1 })
      .mockResolvedValueOnce({ value: { verdict: "accept", feedback: "matches" }, totalTokens: 1 });
    f.deps.evaluationHasMediaEvidence = true;
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.execute).toHaveBeenCalledTimes(2); expect(f.state.status).toBe("succeeded");
    expect(f.controller.mock.calls[2][0].history.some((entry: { summary: string }) => entry.summary.includes("composition"))).toBe(true);
  });
  it("stops after an in-flight call settles without dispatching another", async () => {
    const f = setup(); const stop = new AbortController(); f.deps.signal = stop.signal;
    f.execute.mockImplementation(async () => { stop.abort(); return job(); });
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.state.status).toBe("stopped"); expect(f.state.jobs).toHaveLength(1);
    expect(f.controller).toHaveBeenCalledTimes(1);
  });
  it("storage failure prevents dispatch", async () => {
    const f = setup(); f.deps.persist.mockRejectedValue(new Error("disk full"));
    await expect(runAutonomousNodeLoop(f.state, f.deps)).rejects.toThrow();
    expect(f.controller).not.toHaveBeenCalled(); expect(f.execute).not.toHaveBeenCalled();
  });
  it("does not reuse media evidence from an earlier round", async () => {
    const f = setup(); f.controller.mockReset()
      .mockResolvedValueOnce({ value: { toolId: "image", prompt: "first", rationale: "plan" }, totalTokens: 1 })
      .mockResolvedValueOnce({ value: { verdict: "revise", feedback: "visible defect" }, totalTokens: 1, mediaEvidence: true })
      .mockResolvedValueOnce({ value: { toolId: "image", prompt: "second", rationale: "fix" }, totalTokens: 1 })
      .mockResolvedValueOnce({ value: { verdict: "accept", feedback: "cannot actually see result" }, totalTokens: 1, mediaEvidence: false });
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.state.status).toBe("review_required");
  });
  it.each([undefined, -1, 99999])("halts if usage is unavailable or exceeds reservation: %s", async totalTokens => {
    const f = setup(); f.controller.mockReset().mockResolvedValue({ value: { toolId: "image", prompt: "x", rationale: "x" }, totalTokens });
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.state.status).toBe("paused"); expect(f.execute).not.toHaveBeenCalled();
    expect(f.state.ledger.reservedCostMicros).toBe(100);
  });
  it("rechecks deadline after controller response", async () => {
    const f = setup(); let now = 1; f.deps.now = () => now;
    f.controller.mockReset().mockImplementation(async () => { now = 60001; return { value: { toolId: "image", prompt: "x", rationale: "x" }, totalTokens: 1 }; });
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.state.status).toBe("paused"); expect(f.execute).not.toHaveBeenCalled();
  });
  it("caps rework rounds and generations", async () => {
    const f = setup(); f.state.policy.maxToolCalls = 1; f.deps.evaluationHasMediaEvidence = true;
    f.controller.mockReset().mockResolvedValueOnce({ value: { toolId: "image", prompt: "x", rationale: "x" }, totalTokens: 1 })
      .mockResolvedValueOnce({ value: { verdict: "revise", feedback: "fix" }, totalTokens: 1 })
      .mockResolvedValueOnce({ value: { toolId: "image", prompt: "y", rationale: "fix" }, totalTokens: 1 });
    await runAutonomousNodeLoop(f.state, f.deps);
    expect(f.execute).toHaveBeenCalledTimes(1); expect(f.state.status).toBe("review_required");
  });
});
