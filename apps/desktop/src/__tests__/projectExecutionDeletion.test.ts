import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { createEmptyVideoProject, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import { createJsonCanvasWorkflowStore, type CanvasWorkflowStore } from "../canvas/workflow/canvasWorkflowStore";
import { VIDEO_STUDIO_JOB_SCHEMA_VERSION, type VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { createJsonVideoStudioJobStore, createMemoryVideoStudioJobStore, createVideoStudioExecutionService, type VideoStudioJobStore } from "../videoStudioExecutionService";
import { createMemoryVideoStudioProviderStore } from "../videoStudioService";
import { createAutonomousRunStore } from "../agent/autonomous/autonomousNodeService";
import type { AutonomousNodeRun } from "../agent/autonomous/autonomousNodeTypes";
import { createMemorySecretStore } from "../videoStudioSecrets";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function directory() { const dir = await mkdtemp(path.join(tmpdir(), "project-execution-delete-")); directories.push(dir); return dir; }
function job(id: string, projectId = "p", status: VideoStudioJob["status"] = "succeeded"): VideoStudioJob {
  return { schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION, id, projectId, revisionId: "r", nodeId: "n", capabilityId: "image.generate",
    connectionId: "relay", manifestId: "m", manifestVersion: 1, connectionFingerprint: "c".repeat(64), manifestFingerprint: "a".repeat(64), operationId: "image.generate", modelId: "image", status,
    inputHash: "b".repeat(64), idempotencyKey: id, requestSummary: { operationId: "image.generate", method: "POST", origin: "https://example.com", path: "/images", bodyFields: [] },
    attempts: 1, retryCount: 0, outputs: [{ uri: `file:///shared/${id}.png` }], createdAt: "2026-09-08T00:00:00.000Z", updatedAt: "2026-09-08T00:00:00.000Z" };
}
function service(jobs: VideoStudioJobStore, outputDirectory: string, workflows?: CanvasWorkflowStore) {
  return createVideoStudioExecutionService({ jobs, outputDirectory, workflows, fetchImpl: fetch, providerStore: createMemoryVideoStudioProviderStore(), secrets: createMemorySecretStore() });
}
it.each(["memory", "json"])("removes only settled project history from %s and survives reload", async kind => {
  const dir = await directory();
  const jobs = kind === "json" ? createJsonVideoStudioJobStore(path.join(dir, "jobs")) : createMemoryVideoStudioJobStore();
  await jobs.save(job("removed")); await jobs.save(job("retained", "other"));
  const execution = service(jobs, dir);
  await expect(execution.assertProjectDeletable("p")).resolves.toBeUndefined();
  expect(await execution.otherProjectReferences("p")).toContain("file:///shared/retained.png");
  await execution.deleteProjectHistory("p");
  await jobs.save(job("later", "other"));
  const reloaded = service(kind === "json" ? createJsonVideoStudioJobStore(path.join(dir, "jobs")) : jobs, dir);
  expect(await reloaded.listJobs("p")).toEqual([]);
  expect(await reloaded.listJobs("other")).toHaveLength(2);
});
it.each(["queued", "running", "paused", "retrying", "submitting"] as const)("blocks %s tasks even beyond the public list limit", async status => {
  const jobs = createMemoryVideoStudioJobStore([...Array.from({ length: 101 }, (_, i) => job(`done_${i}`)), job("unresolved")]);
  const list = jobs.list!;
  jobs.list = async () => (await list()).map(item => item.id === "unresolved" ? { ...item, status } : item);
  const execution = service(jobs, await directory());
  await expect(execution.deleteProjectHistory("p")).rejects.toThrow();
  expect(await jobs.list!()).toHaveLength(102);
});
it("fails closed when enumeration or deletion is unsupported", async () => {
  const jobs = createMemoryVideoStudioJobStore();
  const execution = service({ load: jobs.load, save: jobs.save }, await directory());
  await expect(execution.assertProjectDeletable("p")).rejects.toThrow();
});
it("purges workflow maps without resurrecting history on later saves", async () => {
  const dir = await directory(); const store = createJsonCanvasWorkflowStore(path.join(dir, "workflows.json"));
  function run(projectId: string): CanvasWorkflowRun {
    return { id: `flow_${projectId}`, projectId, baseRevision: "r", status: "succeeded", plan: { executeNodeIds: [], reusedNodeIds: [], blockers: [] }, jobs: {}, completedNodeIds: [],
      project: createEmptyVideoProject({ id: projectId, title: "Project", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" }) };
  }
  await store.save([run("p"), run("other")]);
  const execution = service(createMemoryVideoStudioJobStore(), dir, store);
  await execution.deleteProjectHistory("p");
  expect(await execution.getWorkflow("flow_p")).toBeUndefined();
  await execution.stopWorkflow("flow_other");
  expect((await store.load()).map(run => run.projectId)).toEqual(["other"]);
});
function autonomous(projectId: string, pending = false): AutonomousNodeRun {
  return { id: `auto_${projectId}`, projectId, nodeId: "n", revisionId: "r", status: "stopped", phase: "finished", goal: "goal", createdAt: 1, updatedAt: 1, sequence: 1,
    policy: { maxRounds: 2, maxToolCalls: 2, maxTokens: 32768, maxDurationMs: 60000, maxCostMicros: 1000, controllerCallCostMicros: 10, generationCostMicros: 100 },
    ledger: { rounds: 1, toolCalls: 0, reservedTokens: 8192, reportedTokens: 0, reservedCostMicros: 10 }, costBasis: "approved_reservation", jobs: [], generationInputs: [], history: [],
    ...(pending ? { pendingEffect: "controller" as const } : {}) };
}
it("purges autonomous maps before subsequent saves and preserves unrelated records", async () => {
  const dir = await directory(); const store = createAutonomousRunStore(path.join(dir, "autonomous-nodes.json"));
  await store.save([autonomous("p"), autonomous("other")]);
  const execution = service(createMemoryVideoStudioJobStore(), dir);
  await execution.deleteProjectHistory("p");
  expect(await execution.listAutonomousNodes("p")).toEqual([]);
  await execution.stopAutonomousNode("auto_other");
  expect((await store.load()).map(run => run.projectId)).toEqual(["other"]);
});
it("retains pending autonomous side effects after restart", async () => {
  const dir = await directory(); const store = createAutonomousRunStore(path.join(dir, "autonomous-nodes.json"));
  await store.save([autonomous("p", true)]);
  await expect(service(createMemoryVideoStudioJobStore(), dir).deleteProjectHistory("p")).rejects.toThrow();
  expect(await store.load()).toHaveLength(1);
});
it("does not follow journal symlinks", async () => {
  const dir = await directory(); const jobs = createJsonVideoStudioJobStore(dir);
  await jobs.save(job("outside"));
  await symlink(path.join(dir, "outside.json"), path.join(dir, "link.json"));
  await expect(service(jobs, dir).deleteProjectHistory("p")).rejects.toThrow();
  expect(await jobs.load("outside")).toBeDefined();
});
