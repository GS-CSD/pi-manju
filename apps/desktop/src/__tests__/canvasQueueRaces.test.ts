import { setImmediate } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, resolveCanvasAgentInputs, type CanvasWorkflowRun, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { VIDEO_STUDIO_JOB_SCHEMA_VERSION, type VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { createCanvasWorkflowService } from "../canvas/workflow/canvasWorkflowService";

const NOW = "2026-09-08T00:00:00.000Z";
function input(parents = ["a"]) {
  const project = createEmptyVideoProject({ id: "p", title: "Queue", prompt: "test", createdAt: NOW, initialRevisionId: "r" });
  const approvedNodeIds = [...parents, "join"];
  project.graph.nodes = approvedNodeIds.map(id => ({
    id, title: id, capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 },
    inputs: {}, params: { prompt: id }, status: "draft", approval: "required", outputAssetIds: [],
    providerBinding: { connectionId: "relay", modelId: "image", operationId: "image.generate" },
  }));
  project.graph.edges = parents.map(sourceNodeId => ({ id: `${sourceNodeId}-join`, sourceNodeId,
    sourcePortId: "image", targetNodeId: "join", targetPortId: "reference" }));
  return { project, approvedNodeIds };
}

function job(nodeId: string, status: VideoStudioJob["status"] = "succeeded", id = `job_${nodeId}`): VideoStudioJob {
  return { schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION, id, projectId: "p", revisionId: "r", nodeId,
    capabilityId: "image.generate", connectionId: "relay", manifestId: "m", manifestVersion: 1, connectionFingerprint: "c",
    manifestFingerprint: "m", operationId: "image.generate", modelId: "image", status, inputHash: "h", idempotencyKey: id,
    requestSummary: { operationId: "image.generate", method: "POST", origin: "https://example.com", path: "/images", bodyFields: [] },
    attempts: 1, retryCount: 0, outputs: status === "succeeded" ? [{ uri: `https://example.com/${id}.png` }] : [],
    createdAt: NOW, updatedAt: NOW };
}

function gate<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function setup(beforeCommit?: (runs: CanvasWorkflowRun[]) => Promise<void>) {
  const commits: CanvasWorkflowRun[][] = [];
  const save = vi.fn(async (runs: CanvasWorkflowRun[]) => {
    const snapshot = structuredClone(runs);
    await beforeCommit?.(snapshot);
    commits.push(snapshot);
  });
  const submitNode = vi.fn(async (_project: VideoProject, id: string) => job(id));
  const pollJob = vi.fn(async (_id: string) => job("a"));
  const resumeNode = vi.fn(async () => job("a"));
  const wait = vi.fn((_ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  }));
  const service = createCanvasWorkflowService({ execution: { submitNode, pollJob, resumeNode }, wait,
    nowMs: () => Date.parse(NOW), validateNode: async () => {}, store: { load: async () => [], save },
    scheduling: { maxPerConnection: 2, maxPerWorkflow: 2, maxActiveNodes: 2 } });
  const submitted = () => submitNode.mock.calls.map(([, id]) => id);
  // Check the journal, not getWorkflow: reconciliation on read could mask a paused run.
  const settled = async (id: string) => {
    await vi.waitFor(() => expect(service.isProjectActive("p")).toBe(false));
    await setImmediate();
    return commits.at(-1)!.find(run => run.id === id)!;
  };
  return { service, submitNode, submitted, pollJob, resumeNode, wait, save, commits, settled };
}

describe("canvas queue races", () => {
  it.each(["running", "retrying", "exception"] as const)("keeps observer success across a late poll: %s", async late => {
    const { service, submitNode, submitted, pollJob, resumeNode, wait, settled } = setup();
    const poll = gate<VideoStudioJob>();
    submitNode.mockResolvedValueOnce(job("a", "running"));
    wait.mockResolvedValueOnce(undefined);
    pollJob.mockReturnValueOnce(poll.promise);
    const run = await service.startWorkflow(input());
    try {
      await vi.waitFor(() => expect(pollJob).toHaveBeenCalledWith("job_a",expect.any(AbortSignal)));
      await service.observeJob(job("a"));
      if (late === "exception") poll.reject(new Error("stale poll disconnected"));
      else poll.resolve(job("a", late));
      const result = await settled(run.id);
      expect(result.jobs.a.status).toBe("succeeded");
      expect(result.status).toBe("succeeded");
      expect(submitted()).toEqual(["a", "join"]);
      expect(resolveCanvasAgentInputs(submitNode.mock.calls[1][0], "join").reference[0]).toMatchObject({ id: "job_a_output_1" });
      expect(pollJob).toHaveBeenCalledOnce();
      expect(resumeNode).not.toHaveBeenCalled();
    } finally { poll.resolve(job("a")); await service.stopWorkflow(run.id); }
  });

  it("ignores an unrelated submitting event while the intent is still being saved", async () => {
    const disk = gate();
    let blocked = false;
    const { service, submitted, commits, settled } = setup(async ([run]) => {
      if (run.activeNodeIds?.includes("a") && !run.jobs.a) { blocked = true; await disk.promise; }
    });
    const run = await service.startWorkflow(input());
    try {
      await vi.waitFor(() => expect(blocked).toBe(true));
      expect(submitted()).toEqual([]);
      // observeJob itself may await the blocked journal. Release before awaiting it.
      const observed = service.observeJob(job("a", "submitting", "unrelated"));
      await setImmediate();
      disk.resolve();
      await observed;
      const result = await settled(run.id);
      expect(commits.some(([row]) => row.jobs.a?.id === "unrelated")).toBe(false);
      expect(result.jobs.a.id).toBe("job_a");
      expect(result.status).toBe("succeeded");
    } finally { disk.resolve(); await service.stopWorkflow(run.id); }
  });

  it("allows explicit reapproval without attaching an earlier run's late receipt", async () => {
    const { service, submitNode, submitted, commits, settled } = setup();
    const first = await service.startWorkflow(input([]));
    expect((await settled(first.id)).status).toBe("succeeded");
    const next = gate<VideoStudioJob>();
    submitNode.mockReturnValueOnce(next.promise);
    const second = await service.startWorkflow(input([]));
    try {
      await vi.waitFor(() => expect(submitted()).toEqual(["join", "join"]));
      await service.observeJob(job("join", "submitting"));
      await service.observeJob(job("join", "submitting", "new_job"));
      next.resolve(job("join", "succeeded", "new_job"));
      const result = await settled(second.id);
      expect(commits.flat().some(row => row.id === second.id && row.jobs.join?.id === "job_join")).toBe(false);
      expect(result.jobs.join.id).toBe("new_job");
      expect(result.status).toBe("succeeded");
      expect(submitted()).toEqual(["join", "join"]);
    } finally { next.resolve(job("join", "succeeded", "new_job")); await service.stopWorkflow(second.id); }
  });

  it.each(["running", "retrying"] as const)("duplicate %s notices neither write nor interrupt the wait", async status => {
    const { service, submitNode, submitted, pollJob, resumeNode, wait, save, settled } = setup();
    const pending = { ...job("a", status), nextPollAt: new Date(Date.parse(NOW) + 60_000).toISOString() };
    submitNode.mockResolvedValueOnce(pending);
    const run = await service.startWorkflow(input());
    try {
      await vi.waitFor(() => expect(wait).toHaveBeenCalled());
      const writes = save.mock.calls.length;
      const waits = wait.mock.calls.length;
      const signal = wait.mock.calls.at(-1)![1];
      for (let i = 0; i < 2; i++) await service.observeJob(structuredClone(pending));
      await setImmediate();
      expect.soft(save).toHaveBeenCalledTimes(writes);
      expect.soft(signal.aborted).toBe(false);
      expect.soft(wait).toHaveBeenCalledTimes(waits);
      await service.observeJob(job("a"));
      expect((await settled(run.id)).status).toBe("succeeded");
      expect(submitted()).toEqual(["a", "join"]);
      expect(pollJob).not.toHaveBeenCalled();
      expect(resumeNode).not.toHaveBeenCalled();
    } finally { await service.stopWorkflow(run.id); }
  });

  it.each([false, true])("gates fan-in on durable completion of both parents (write failure: %s)", async fail => {
    const disk = gate();
    let blocked = false;
    const { service, submitNode, submitted, commits, settled } = setup(async ([run]) => {
      if (["a", "b"].every(id => run.completedNodeIds.includes(id))) {
        blocked = true;
        await disk.promise;
        if (fail) throw new Error("disk full");
      }
    });
    const last = gate<VideoStudioJob>();
    let durableAtJoin: string[] | undefined;
    submitNode.mockImplementation(async (_project, id) => {
      if (id === "b") return last.promise;
      if (id === "join") durableAtJoin = [...commits.at(-1)![0].completedNodeIds];
      return job(id);
    });
    const run = await service.startWorkflow(input(["a", "b"]));
    try {
      await vi.waitFor(() => expect(commits.at(-1)?.[0].completedNodeIds).toContain("a"));
      expect(submitted().sort()).toEqual(["a", "b"]);
      last.resolve(job("b"));
      await vi.waitFor(() => expect(blocked).toBe(true));
      await setImmediate();
      expect(submitted().sort()).toEqual(["a", "b"]);
      disk.resolve();
      const result = await settled(run.id);
      if (fail) {
        const other = input([]);
        other.project.id = "other";
        await expect(service.startWorkflow(other)).rejects.toThrow();
        await setImmediate();
        expect(submitted().sort()).toEqual(["a", "b"]);
      } else {
        expect(durableAtJoin?.sort()).toEqual(["a", "b"]);
        expect(submitted().sort()).toEqual(["a", "b", "join"]);
        expect(result.status).toBe("succeeded");
      }
    } finally { last.resolve(job("b")); disk.resolve(); if (service.isProjectActive("p")) await service.stopWorkflow(run.id); }
  });
});
