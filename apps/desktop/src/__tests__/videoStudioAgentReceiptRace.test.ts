import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createOpenAiCompatibleProviderManifest, PROVIDER_CONNECTION_SCHEMA_VERSION } from "@jarvis/runtime/videoStudio/providerHub";
import { createMemoryVideoStudioJobStore, createVideoStudioExecutionService } from "../videoStudioExecutionService";
import { createMemoryVideoStudioProviderStore } from "../videoStudioService";
import { createMemorySecretStore } from "../videoStudioSecrets";

it.each(["cancel", "resume"])("does not roll back %s when the first Agent trace arrives late", async (action) => {
  const outputDirectory = await mkdtemp(path.join(tmpdir(), "studio-agent-race-"));
  let now = "2026-07-10T00:00:00.000Z";
  const manifest = createOpenAiCompatibleProviderManifest();
  const providerStore = createMemoryVideoStudioProviderStore({ version: 1, manifests: [manifest],
    connections: [{ schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION, id: "relay", name: "Mock",
      baseUrl: "https://mock.invalid/v1", approvedOrigins: ["https://mock.invalid"], secretRef: "secret:mock",
      manifestId: manifest.id, allowPrivateNetwork: false, fixedHeaders: {}, fixedQuery: {}, discoveryMode: "remote" }],
    models: [{ connectionId: "relay", remoteId: "image", displayName: "Image", rawMetadata: {}, discoveredAt: now,
      capabilities: [{ id: "image.generate", verified: true, source: "manifest", operationId: "image.generate" }] }]
  });
  const project = createEmptyVideoProject({ id: "project", title: "Test", prompt: "Test", createdAt: now, initialRevisionId: "rev" });
  project.graph.nodes.push({ id: "node", capabilityId: "image.generate", capabilityVersion: "1", title: "Test",
    position: { x: 0, y: 0 }, inputs: {}, params: { prompt: "Test" }, approval: "approved", status: "draft", outputAssetIds: [],
    providerBinding: { connectionId: "relay", modelId: "image", operationId: "image.generate" } });
  const jobs = createMemoryVideoStudioJobStore();
  const secrets = createMemorySecretStore();
  await secrets.set("dummy", "mock");
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({}, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ data: [{ url: "https://mock.invalid/result.png" }] }));
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let ready!: () => void;
  const saved = new Promise<void>(resolve => { ready = resolve; });
  const service = createVideoStudioExecutionService({ jobs, secrets, outputDirectory, providerStore, fetchImpl,
    createJobId: () => "job", now: () => now,
    async nodeAgentExecutor(_project, agentId, execute) {
      const job = await execute();
      if (job.attempts === 1) { ready(); await delayed; }
      return { ...job, agentRun: { runId: `run_${job.attempts}`, agentId, events: [{ agentId, phase: job.status }] } };
    }
  });
  const submitted = service.submitNode(project, "node");
  try {
    await Promise.race([saved, submitted]);
    expect(await jobs.load("job")).toMatchObject({ status: "retrying", attempts: 1 });
    // Advance the injected clock, not wall time. An early resume must not call the Agent.
    if (action === 'resume') now = (await jobs.load('job'))!.nextPollAt!;
    const latest = action === "cancel" ? await service.cancelJob("job") : await service.resumeNode("job", project, "node");
    expect(latest.status).toBe(action === "cancel" ? "cancelled" : "succeeded");
    release();
    const result = await submitted;
    expect(await jobs.load("job")).toMatchObject(latest);
    expect(result).toEqual(await jobs.load("job"));
    expect(result.agentRun?.runId).toBe(action === "cancel" ? "run_1" : "run_2");
    await service.resumeNode("job", project, "node");
    expect(fetchImpl).toHaveBeenCalledTimes(action === "cancel" ? 1 : 2);
  } finally {
    release();
    await submitted.catch(() => undefined);
    await rm(outputDirectory, { recursive: true, force: true });
  }
});
