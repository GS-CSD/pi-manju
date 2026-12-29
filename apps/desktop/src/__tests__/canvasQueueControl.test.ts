import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type CanvasWorkflowRun, type VideoProject,
  type WorkflowQueueCommand, type WorkflowQueueSnapshot } from "@jarvis/runtime/videoStudio/browser";
import { VIDEO_STUDIO_JOB_SCHEMA_VERSION, type VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { createCanvasWorkflowService } from "../canvas/workflow/canvasWorkflowService";

const NOW = "2026-09-08T00:00:00.000Z";
const later = (ms: number) => new Date(Date.now() + ms).toISOString();

function input(approvedNodeIds: string[]) {
  const project = createEmptyVideoProject({ id: "p", title: "Queue", prompt: "test", createdAt: NOW, initialRevisionId: "r" });
  project.graph.nodes = approvedNodeIds.map(id => ({
    id, title: id, capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 },
    inputs: {}, params: { prompt: id }, status: "draft", approval: "required", outputAssetIds: [],
    providerBinding: { connectionId: "relay", modelId: "image", operationId: "image.generate" },
  }));
  return { project, approvedNodeIds };
}

function job(nodeId: string, status: VideoStudioJob["status"] = "succeeded"): VideoStudioJob {
  const id = `job_${nodeId}`;
  return { schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION, id, projectId: "p", revisionId: "r", nodeId,
    capabilityId: "image.generate", connectionId: "relay", manifestId: "m", manifestVersion: 1, connectionFingerprint: "c",
    manifestFingerprint: "m", operationId: "image.generate", modelId: "image", status, inputHash: "h", idempotencyKey: id,
    requestSummary: { operationId: "image.generate", method: "POST", origin: "https://example.com", path: "/images", bodyFields: [] },
    attempts: 1, retryCount: 0, outputs: status === "succeeded" ? [{ uri: `https://example.com/${id}.png` }] : [],
    createdAt: NOW, updatedAt: NOW };
}

function target(run: CanvasWorkflowRun) {
  return { runId: run.id, projectId: run.projectId, baseRevision: run.baseRevision, sequence: run.sequence! };
}

function connection(queue: WorkflowQueueSnapshot) {
  return queue.connections.find(row => row.connectionId === "relay")!;
}

async function setup(ids = ["a", "b", "c"], maxDurationMs = 180_000) {
  let release!: (result: VideoStudioJob) => void;
  const first = new Promise<VideoStudioJob>(resolve => { release = resolve; });
  const submitNode = vi.fn(async (_project: VideoProject, id: string) => job(id)).mockReturnValueOnce(first);
  const pollJob = vi.fn(async (_id: string) => job("a"));
  const resumeNode = vi.fn(async () => job("a"));
  const loadJob = vi.fn(async (_id: string): Promise<VideoStudioJob | undefined> => undefined);
  const service = createCanvasWorkflowService({ execution: { submitNode, pollJob, resumeNode }, loadJob,
    validateNode: async () => {}, nowMs: () => Date.now(), maxDurationMs,
    scheduling: { maxPerWorkflow: 1, maxPerConnection: 2, maxActiveNodes: 2 },
    store: { load: async () => [], save: async () => {} } });
  const started = await service.startWorkflow(input(ids));
  const current = async () => (await service.getWorkflow(started.id))!;
  const control = (command: WorkflowQueueCommand) => service.controlWorkflow(command);
  const submitted = () => submitNode.mock.calls.map(([, id]) => id);
  await setImmediate();
  expect(submitted()).toEqual(["a"]);
  return { service, started, current, control, submitted, release, pollJob, resumeNode, loadJob };
}

describe("canvas queue control", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => { vi.useRealTimers(); });

  it("keeps polling the original job while paused and dispatches only new work on resume", async () => {
    const { started, current, control, submitted, release, pollJob, resumeNode } = await setup(["a", "b"]);
    expect(started.queue).toMatchObject({ paused: false, now: Date.parse(NOW) });
    release({ ...job("a", "running"), remoteTaskId: "remote_a", nextPollAt: later(1_000) });
    await setImmediate();
    const paused = await control({ ...target(await current()), type: "pause" });
    expect(paused.queue?.paused).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(pollJob).toHaveBeenCalledWith("job_a", expect.any(AbortSignal));
    const run = await current();
    expect(run.queue?.paused).toBe(true);
    expect(run.completedNodeIds).toContain("a");
    expect(submitted()).toEqual(["a"]);
    await control({ ...target(run), type: "resume" });
    await setImmediate();
    expect(submitted()).toEqual(["a", "b"]);
    expect(resumeNode).not.toHaveBeenCalled();
    expect((await current()).status).toBe("succeeded");
  });

  it("dispatches a promoted ready node ahead of its peers", async () => {
    const { current, control, submitted, release } = await setup();
    await control({ ...target(await current()), type: "priority", nodeId: "c", priority: 5 });
    expect((await current()).queue?.nodes.find(n => n.nodeId === "c")?.priority).toBe(5);
    release(job("a"));
    await setImmediate();
    expect(submitted()).toEqual(["a", "c", "b"]);
  });

  it("rejects mismatched project, revision and stale sequence without changing dispatch", async () => {
    const { current, control, submitted, release } = await setup();
    const original = target(await current());
    await expect(control({ ...original, projectId: "other", type: "pause" })).rejects.toThrow();
    await expect(control({ ...original, baseRevision: "other", type: "pause" })).rejects.toThrow();
    const paused = await control({ ...original, type: "pause" });
    await expect(control({ ...original, type: "resume" })).rejects.toThrow();
    expect((await current()).queue?.paused).toBe(true);
    await control({ ...target(paused), type: "resume" });
    release(job("a"));
    await setImmediate();
    expect(submitted()).toEqual(["a", "b", "c"]);
  });

  it("starts a newly enabled bucket full even after a submission, then waits for refill", async () => {
    const { current, control, submitted, release } = await setup();
    await control({ ...target(await current()), type: "policy", connectionId: "relay", perMinute: 1, adaptive: true });
    expect(connection((await current()).queue!)).toMatchObject({ perMinute: 1, adaptive: true });
    release(job("a"));
    await setImmediate();
    expect(submitted()).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(submitted()).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(submitted()).toEqual(["a", "b", "c"]);
  });

  it("backs off an adaptive connection after a 429", async () => {
    const { service, current, control, submitted, release } = await setup();
    const policy = await control({ ...target(await current()), type: "policy", connectionId: "relay", perMinute: 60, adaptive: true });
    const before = connection(policy.queue!);
    release({ ...job("a", "retrying"), diagnostics: { httpStatus: 429 }, nextPollAt: later(10_000) });
    await setImmediate();
    const run = await current();
    const after = connection(run.queue!);
    expect(after.limit < before.limit || after.state === "open" || (after.cooldownUntil ?? 0) > Date.now()).toBe(true);
    expect(submitted()).toEqual(["a"]);
    await service.stopWorkflow(run.id);
    await setImmediate();
  });

  it.each([true, false])("reconciles only the stopped original job (remote receipt: %s)", async remote => {
    const { service, started, current, control, submitted, release, pollJob, resumeNode, loadJob } = await setup();
    release(remote ? { ...job("a", "running"), remoteTaskId: "remote_a" } : job("a", "retrying"));
    await setImmediate();
    await service.stopWorkflow(started.id);
    await setImmediate();
    const stopped = await current();
    expect(stopped.status).toBe("stopped");
    expect(service.isProjectActive("p")).toBe(false);
    expect(service.hasUnresolvedProject("p")).toBe(true);
    // getWorkflow can itself reload inactive jobs. Only expose the result to the command.
    loadJob.mockClear();
    if (!remote) loadJob.mockResolvedValue(job("a"));
    const result = await control({ ...target(stopped), type: "reconcile" });
    await setImmediate();
    if (remote) expect(pollJob).toHaveBeenCalledWith("job_a");
    else {
      expect(loadJob).toHaveBeenCalledWith("job_a");
      expect(pollJob).not.toHaveBeenCalled();
    }
    expect(result.jobs.a).toMatchObject({ id: "job_a", status: "succeeded" });
    expect(service.isProjectActive("p")).toBe(false);
    expect(resumeNode).not.toHaveBeenCalled();
    expect(submitted()).toEqual(["a"]);
  });

  it("does not dispatch after the workflow deadline while waiting for a token", async () => {
    const { service, current, control, submitted, release } = await setup(["a", "b", "c"], 5_000);
    await control({ ...target(await current()), type: "policy", connectionId: "relay", perMinute: 1, adaptive: false });
    release(job("a"));
    await setImmediate();
    expect(submitted()).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.isProjectActive("p")).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(submitted()).toEqual(["a", "b"]);
  });
});
