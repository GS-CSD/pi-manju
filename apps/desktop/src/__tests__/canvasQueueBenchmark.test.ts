import { expect, it } from "vitest";
import { createEmptyVideoProject, type StudioNode } from "@jarvis/runtime/videoStudio/browser";
import { VIDEO_STUDIO_JOB_SCHEMA_VERSION, type VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { createCanvasWorkflowService } from "../canvas/workflow/canvasWorkflowService";

const epoch = "2026-09-08T00:00:00.000Z";
const scheduling = { maxActiveNodes: 4, maxPerWorkflow: 2, maxPerConnection: 1 };
const projects = ["p0", "p1", "p2", "p3"];
const drain = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture(id: string) {
  const project = createEmptyVideoProject({ id, title: id, prompt: "queue", createdAt: epoch, initialRevisionId: "r" });
  // Put a long blocked prefix ahead of both independent lanes. No graph dependencies.
  project.graph.nodes = Array.from({ length: 24 }, (_, i): StudioNode => {
    const connectionId = i < 12 ? "hot" : `${i % 2 ? "slow" : "fast"}_${id}`;
    const nodeId = `${id}_n${i}`;
    return { id: nodeId, title: nodeId, capabilityId: "image.generate", capabilityVersion: "1",
      position: { x: i, y: 0 }, inputs: {}, params: { prompt: nodeId }, status: "draft", approval: "required",
      outputAssetIds: [], providerBinding: { connectionId, modelId: "image", operationId: "image.generate" } };
  });
  return { project, approvedNodeIds: project.graph.nodes.map(node => node.id) };
}

function receipt(projectId: string, nodeId: string, connectionId: string): VideoStudioJob {
  return { schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION, id: `job_${nodeId}`, projectId, revisionId: "r", nodeId,
    capabilityId: "image.generate", connectionId, manifestId: "m", manifestVersion: 1, connectionFingerprint: "c",
    manifestFingerprint: "m", operationId: "image.generate", modelId: "image", status: "queued", inputHash: "h",
    idempotencyKey: nodeId, remoteTaskId: `remote_${nodeId}`, attempts: 1, retryCount: 0, outputs: [],
    requestSummary: { operationId: "image.generate", method: "POST", origin: "https://queue.invalid", path: "/images", bodyFields: [] },
    createdAt: epoch, updatedAt: epoch };
}

it.each([1, 5])("replays four canvas queues with %i running notifications per job", async copies => {
  const inputs = projects.map(fixture);
  const expected = inputs.flatMap(input => input.approvedNodeIds);
  const starts: { projectId: string; nodeId: string; connectionId: string; tick: number }[] = [];
  const active = new Set<{ job: VideoStudioJob; due: number; notified: boolean }>();
  const connectionPeaks: Record<string, number> = {};
  let tick = 0, peak = 0, projectPeak = 0, bypass = 0;
  let saves = 0, events = 0, waits = 0, notifications = 0, runningSaves = 0, runningEvents = 0;
  const unexpected = async (): Promise<never> => { throw new Error("Only push notifications should finish jobs"); };
  const service = createCanvasWorkflowService({
    scheduling, validateNode: async () => {}, nowMs: () => Date.parse(epoch) + tick * 10,
    store: { load: async () => [], save: async () => { saves++; } },
    wait: (_, signal) => {
      waits++;
      return new Promise<void>(resolve => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    },
    execution: {
      pollJob: unexpected, resumeNode: unexpected,
      async submitNode(project, nodeId) {
        const connectionId = project.graph.nodes.find(node => node.id === nodeId)!.providerBinding!.connectionId;
        const projectId = project.id;
        const job = receipt(projectId, nodeId, connectionId);
        starts.push({ projectId, nodeId, connectionId, tick });
        const duration = connectionId === "hot" ? 3 : connectionId.startsWith("fast") ? 1 : 5;
        active.add({ job, due: tick + duration, notified: false });
        const jobs = [...active].map(item => item.job);
        peak = Math.max(peak, jobs.length);
        projectPeak = Math.max(projectPeak, jobs.filter(j => j.projectId === projectId).length);
        connectionPeaks[connectionId] = Math.max(connectionPeaks[connectionId] ?? 0, jobs.filter(j => j.connectionId === connectionId).length);
        return job;
      },
    },
  });
  service.subscribeWorkflow(() => { events++; });
  const runs = await Promise.all(inputs.map(input => service.startWorkflow(input)));
  await drain();
  // Drain microtasks before moving logical time. Release simultaneous completions together.
  while (active.size && tick < expected.length * 5) {
    const before = { saves, events };
    for (const item of active) {
      if (item.notified) continue;
      item.notified = true;
      for (let i = 0; i < copies; i++) {
        await service.observeJob({ ...item.job, status: "running" });
        notifications++;
      }
    }
    await drain();
    runningSaves += saves - before.saves;
    runningEvents += events - before.events;
    tick = Math.min(...[...active].map(item => item.due));
    const due = [...active].filter(item => item.due === tick);
    for (const item of due) active.delete(item);
    if ([...active].some(item => item.job.connectionId === "hot")) bypass += due.length;
    await Promise.all(due.map(({ job }) => service.observeJob({ ...job, status: "succeeded",
      outputs: [{ uri: `https://queue.invalid/${job.nodeId}.png` }] })));
    await drain();
  }
  const submitted = starts.map(start => start.nodeId);
  const hot = starts.filter(start => start.connectionId === "hot");
  const fairness = projects.map(projectId => {
    const mine = starts.filter(start => start.projectId === projectId);
    const turns = hot.flatMap((start, index) => start.projectId === projectId ? [index] : []);
    return { projectId, firstTick: mine[0]?.tick, lastTick: mine.at(-1)?.tick, firstHotTurn: turns[0],
      maxSkippedHotTurns: Math.max(...turns.map((turn, i) => turn - (turns[i - 1] ?? -1) - 1)) };
  });
  console.log("canvas-queue", JSON.stringify({ node: process.version, scheduling, copies, notifications,
    submits: submitted.length, duplicates: submitted.length - new Set(submitted).size, peak, projectPeak,
    connectionPeaks, tick, independentCompletionsWhileHotBlocked: bypass, fairness, saves, events, waits, runningSaves, runningEvents }));
  expect(active.size).toBe(0);
  expect(submitted.sort()).toEqual(expected.sort());
  expect(peak).toBeLessThanOrEqual(scheduling.maxActiveNodes);
  expect(projectPeak).toBeLessThanOrEqual(scheduling.maxPerWorkflow);
  expect(Math.max(...Object.values(connectionPeaks))).toBeLessThanOrEqual(scheduling.maxPerConnection);
  expect(bypass).toBeGreaterThan(0);
  for (const run of runs) {
    const final = await service.getWorkflow(run.id);
    expect(final?.status).toBe("succeeded");
    expect(final?.completedNodeIds.slice().sort()).toEqual(run.plan.executeNodeIds.slice().sort());
  }
}, 30_000);
