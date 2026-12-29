import {gatewayPngFixture} from './fixtures/gatewayPng';
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type StudioNode } from "@jarvis/runtime/videoStudio/browser";
import {
  PROVIDER_CONNECTION_SCHEMA_VERSION, findMediaProviderTemplate,
  createOpenAiCompatibleProviderManifest
} from "@jarvis/runtime/videoStudio/providerHub";
import { createMemorySecretStore } from "../videoStudioSecrets";
import { createJsonCanvasWorkflowStore } from "../canvas/workflow/canvasWorkflowStore";
import { createVideoStudioService, createMemoryVideoStudioProviderStore } from "../videoStudioService";
import {
  createMemoryVideoStudioJobStore,
  createJsonVideoStudioJobStore,
  createVideoStudioExecutionService as createRealVideoStudioExecutionService
} from "../videoStudioExecutionService";

// Provider-specific tests inject an executor. Workflow integration tests use the default dispatcher.
const createVideoStudioExecutionService: typeof createRealVideoStudioExecutionService = dependencies =>
  createRealVideoStudioExecutionService({ nodeAgentExecutor: (_project, _nodeId, execute) => execute(), ...dependencies });

const temporaryDirectories: string[] = [];
const NOW = "2026-07-10T00:00:00.000Z";

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function fixture() {
  const outputDirectory = await mkdtemp(path.join(tmpdir(), "jarvis-video-output-"));
  temporaryDirectories.push(outputDirectory);
  const manifest = createOpenAiCompatibleProviderManifest();
  const connection = {
    schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
    id: "relay",
    name: "Relay",
    baseUrl: "https://relay.example/v1",
    secretRef: "secret:provider_relay",
    manifestId: manifest.id,
    approvedOrigins: ["https://relay.example"],
    allowPrivateNetwork: false,
    fixedHeaders: {},
    fixedQuery: {},
    discoveryMode: "remote" as const
  };
  const model = {
    connectionId: "relay",
    remoteId: "gpt-image-2",
    displayName: "GPT Image 2",
    rawMetadata: { id: "gpt-image-2" },
    capabilities: [{
      id: "image.generate" as const,
      verified: true,
      source: "manifest" as const,
      operationId: "image.generate"
    }],
    discoveredAt: NOW
  };
  const providerStore = createMemoryVideoStudioProviderStore({
    version: 1,
    connections: [connection],
    manifests: [manifest],
    models: [model]
  });
  const secrets = createMemorySecretStore();
  await secrets.set("sk-provider", "provider_relay");
  const project = createEmptyVideoProject({
    id: "project_image",
    title: "Image project",
    prompt: "Create a launch image",
    createdAt: NOW,
    initialRevisionId: "revision_approved"
  });
  const node: StudioNode = {
    id: "node_image",
    capabilityId: "image.generate",
    capabilityVersion: "1",
    title: "Generate key visual",
    position: { x: 0, y: 0 },
    inputs: {},
    params: { prompt: "A silver headset on a red background" },
    providerBinding: {
      connectionId: "relay",
      modelId: "gpt-image-2",
      operationId: "image.generate"
    },
    approval: "approved",
    status: "draft",
    outputAssetIds: []
  };
  project.graph.nodes.push(node);
  return { outputDirectory, providerStore, secrets, project, node };
}

describe("video studio execution service", () => {
  it("keeps cached job lists isolated and detects replaced, corrupt or redirected records", async () => {
    const data = await fixture();
    const dir = path.join(data.outputDirectory, "jobs");
    const jobs = createJsonVideoStudioJobStore(dir);
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({data:[{url:"https://cdn.example/a.png"}]}),
      {headers:{"content-type":"application/json"}}));
    const service = createVideoStudioExecutionService({...data, jobs, fetchImpl});
    const result = await service.submitNode(data.project, data.node.id);
    expect(result.status).toBe("succeeded");
    const file = path.join(dir, result.id + ".json");
    const first = (await jobs.list!())[0];
    first.outputs.length = 0;
    expect((await jobs.list!())[0].outputs).toHaveLength(1);
    const other = createJsonVideoStudioJobStore(dir);
    await other.save({...result, outputs:[{uri:"https://cdn.example/b.png"}]});
    expect((await jobs.list!())[0].outputs[0].uri).toBe("https://cdn.example/b.png");
    await writeFile(file,"bad data");
    await expect(jobs.list!()).rejects.toThrow();
    await other.save(result);
    await jobs.list!();
    await rm(file);
    const target = path.join(data.outputDirectory, "foreign.json");
    await writeFile(target,JSON.stringify(result));
    await symlink(target,file);
    await expect(jobs.list!()).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("requires a current unknown-job acknowledgement and preserves the old attempt", async () => {
    const data = await fixture();
    const jobs = createMemoryVideoStudioJobStore();
    const fetchImpl = vi.fn<typeof fetch>(async () => { throw new Error("connection lost"); });
    const service = createVideoStudioExecutionService({ ...data, jobs, fetchImpl });
    const first = await service.submitNode(data.project, data.node.id);
    expect(first.pauseReason).toBe("submission_outcome_unknown");
    await expect(service.submitNode(data.project, data.node.id)).rejects.toThrow();
    await expect(service.submitNode(data.project, data.node.id, "wrong_job")).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const restarted = createVideoStudioExecutionService({ ...data, jobs, fetchImpl });
    await expect(restarted.submitNode(data.project, data.node.id)).rejects.toThrow();
    const second = await restarted.submitNode(data.project, data.node.id, first.id);
    expect(second.id).not.toBe(first.id);
    expect((await jobs.load(first.id))?.status).toBe("paused");
    await expect(restarted.submitNode(data.project, data.node.id, first.id)).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it("retires the legacy controller entry without starting a controller or generation", async () => {
    const data = await fixture(); const fetchImpl = vi.fn<typeof fetch>();
    const service = createVideoStudioExecutionService({ ...data, fetchImpl, jobs: createMemoryVideoStudioJobStore() });
    const input = { project: data.project, nodeId: data.node.id, goal: "test", controller: { connectionId: "relay", modelId: "gpt-image-2" }, modelIds: ["gpt-image-2"], approved: true as const,
      policy: { maxRounds: 1, maxToolCalls: 1, maxTokens: 16384, maxDurationMs: 60000, maxCostMicros: 3000, controllerCallCostMicros: 100, generationCostMicros: 1000 } };
    await expect(service.startAutonomousNode({ ...input, approved: false } as never)).rejects.toThrow();
    await expect(service.startAutonomousNode(input)).rejects.toThrow("NODE_AGENT_TASK_LEGACY_ENTRY_RETIRED");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("recovers disk-backed workflow/task records and rejects stale resubmissions without another provider call", async () => {
    const data = await fixture(); const file = path.join(data.outputDirectory, "workflows.json");
    const jobs = createJsonVideoStudioJobStore(path.join(data.outputDirectory, "jobs"));
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("connection lost after request"));
    const service = createVideoStudioExecutionService({ ...data, jobs, workflows: createJsonCanvasWorkflowStore(file), fetchImpl });
    const run = await service.startWorkflow({ project: data.project, approvedNodeIds: [data.node.id] });
    await vi.waitFor(async () => expect((await service.getWorkflow(run.id))?.status).toBe("paused"), { timeout: 5000 });
    const saved = (await service.getWorkflow(run.id))!; const task = saved.jobs[data.node.id];
    expect(fetchImpl).toHaveBeenCalledOnce(); expect(task.status).toBe("paused");
    expect(await readFile(file, "utf8")).not.toContain("sk-provider");
    const afterRestartFetch = vi.fn<typeof fetch>();
    const restarted = createVideoStudioExecutionService({ ...data, jobs: createJsonVideoStudioJobStore(path.join(data.outputDirectory, "jobs")), workflows: createJsonCanvasWorkflowStore(file), fetchImpl: afterRestartFetch });
    const recovered = (await restarted.getWorkflow(run.id))!;
    expect(recovered.jobs[data.node.id].id).toBe(task.id); expect(recovered.status).toBe("paused");
    await expect(restarted.startWorkflow({ project: data.project, approvedNodeIds: [data.node.id] })).rejects.toThrow("结果未知");
    await expect(restarted.submitNode(data.project, data.node.id)).rejects.toThrow("结果未知");
    await expect(restarted.resumeNode(task.id, data.project, data.node.id)).rejects.toThrow("禁止自动重新提交");
    expect(afterRestartFetch).not.toHaveBeenCalled();
    // A separately confirmed result is read from the original task; it does not create a replacement task.
    await jobs.save({ ...task, status: "succeeded", pauseReason: undefined, error: undefined, outputs: [{ uri: "https://cdn.example/recovered.png" }] });
    const confirmed = (await restarted.getWorkflow(run.id))!;
    expect(confirmed.status).toBe("succeeded"); expect(confirmed.project.graph.nodes[0].outputAssetIds).toHaveLength(1);
    expect(afterRestartFetch).not.toHaveBeenCalled();
  });

  it("awaits workflow-task linkage before the runner may make a provider request", async () => {
    const data = await fixture(); const fetchImpl = vi.fn<typeof fetch>();
    const service = createVideoStudioExecutionService({ ...data, fetchImpl, jobs: createMemoryVideoStudioJobStore(), workflows: {
      load: async () => [], save: async runs => { if (runs.some(run => Object.values(run.jobs).some(job => job.status === "submitting"))) throw new Error("journal unavailable"); }
    } });
    const run = await service.startWorkflow({ project: data.project, approvedNodeIds: [data.node.id] });
    await vi.waitFor(async () => expect((await service.getWorkflow(run.id))?.status).toBe("paused"), { timeout: 5000 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("runs a complete approved graph through the Studio dispatcher with a mocked provider", async () => {
    const data = await fixture();
    data.node.approval = "required";
    data.project.graph.nodes.push({ ...structuredClone(data.node), id: "second", title: "Second image" });
    data.project.graph.edges.push({ id: "image_second", sourceNodeId: data.node.id, sourcePortId: "image", targetNodeId: "second", targetPortId: "reference" });
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ data: [{ url: "https://cdn.example/image.png" }] }), { headers: { "content-type": "application/json" } }));
    const service = createRealVideoStudioExecutionService({ ...data, fetchImpl, jobs: createMemoryVideoStudioJobStore() });
    const run = await service.startWorkflow({ project: data.project, approvedNodeIds: [data.node.id, "second"] });
    await vi.waitFor(async () => expect((await service.getWorkflow(run.id))?.status).toBe("succeeded"), { timeout: 10_000 });
    const result = (await service.getWorkflow(run.id))!;
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.jobs.second.agentRun?.events).toContainEqual(expect.objectContaining({ phase: "input_received", fromAgentId: data.node.id, agentId: "second", portId: "reference" }));
    expect(result.project.graph.nodes.every(node => node.status === "succeeded" && node.outputAssetIds.length === 1)).toBe(true);
    expect(data.node.approval).toBe("required");
  });

  it("returns an image receipt before generation completes without allowing duplicate submissions", async () => {
    const data = await fixture();
    let finish!: (response: Response) => void;
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise(resolve => { finish = resolve; }));
    const jobs = createMemoryVideoStudioJobStore();
    const service = createVideoStudioExecutionService({ ...data, fetchImpl, jobs });
    const receipt = await service.submitNode(data.project, data.node.id, undefined, true);
    expect(receipt.status).toBe("submitting");
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    expect((await service.getJob(receipt.id))?.status).toBe("submitting");
    await expect(service.submitNode(data.project, data.node.id, undefined, true)).rejects.toThrow();
    finish(new Response(JSON.stringify({ data: [{ url: "https://cdn.example/image.png" }] }), { headers: { "content-type": "application/json" } }));
    await vi.waitFor(async () => expect((await service.getJob(receipt.id))?.status).toBe("succeeded"));
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("uses the node Agent executor before dispatch and persists its trace", async () => {
    const data = await fixture();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: [{ url: "https://cdn.example/image.png" }] }), { headers: { "content-type": "application/json" } }));
    const jobs = createMemoryVideoStudioJobStore();
    const nodeAgentExecutor = vi.fn(async (_project, nodeId, execute) => {
      expect(fetchImpl).not.toHaveBeenCalled();
      return { ...await execute(), agentRun: { runId: "run_test", agentId: nodeId, events: [{ agentId: nodeId, phase: "succeeded" }] } };
    });
    const service = createVideoStudioExecutionService({ ...data, fetchImpl, jobs, nodeAgentExecutor });
    const job = await service.submitNode(data.project, data.node.id);
    expect(nodeAgentExecutor).toHaveBeenCalledOnce();
    expect((await jobs.load(job.id))?.agentRun?.agentId).toBe(data.node.id);
  });
  it("runs parallel local branches and joins their real persisted outputs", async () => {
    const data = await fixture();
    const catalog = await data.providerStore.load();
    catalog.connections.push({ ...structuredClone(catalog.connections[0]), id: "relay2", name: "Second connection" });
    catalog.models.push({ ...structuredClone(catalog.models[0]), connectionId: "relay2" });
    await data.providerStore.save(catalog);
    const second = { ...structuredClone(data.node), id: "second", title: "Second branch" };
    second.providerBinding!.connectionId = "relay2";
    const join = { ...structuredClone(data.node), id: "join", title: "Join branches" };
    data.project.graph.nodes.push(second, join);
    data.project.graph.edges = [data.node.id, second.id].map(id => ({ id: `${id}_join`, sourceNodeId: id, sourcePortId: "image", targetNodeId: "join", targetPortId: "reference" }));
    const releases: ((response: Response) => void)[] = [];
    const response = () => new Response(JSON.stringify({ data: [{ url: "https://cdn.example/parallel.png" }] }), { headers: { "content-type": "application/json" } });
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => fetchImpl.mock.calls.length <= 2 ? new Promise<Response>(resolve => releases.push(resolve)) : response());
    const service = createRealVideoStudioExecutionService({ ...data, fetchImpl, jobs: createMemoryVideoStudioJobStore() });
    const run = await service.startWorkflow({ project: data.project, approvedNodeIds: data.project.graph.nodes.map(node => node.id) });
    try {
      await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2), { timeout: 10_000 });
      expect((await service.getWorkflow(run.id))?.activeNodeIds).toHaveLength(2);
      releases[0](response());
      await vi.waitFor(async () => expect((await service.getWorkflow(run.id))?.completedNodeIds).toHaveLength(1));
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      releases[1](response());
      await vi.waitFor(async () => expect((await service.getWorkflow(run.id))?.status).toBe("succeeded"), { timeout: 10_000 });
      const result = (await service.getWorkflow(run.id))!;
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      for (const id of [data.node.id, "second"]) expect(result.jobs.join.agentRun?.events).toContainEqual(expect.objectContaining({ phase: "input_received", fromAgentId: id, agentId: "join", portId: "reference" }));
      expect(result.project.graph.nodes.every(node => node.status === "succeeded" && node.outputAssetIds.length === 1)).toBe(true);
      expect(Object.keys(result.project.assetIndex)).toHaveLength(3);
    } finally { await service.stopWorkflow(run.id); for (const release of releases) release(response()); }
  }, 20_000);

  it("never calls the provider when the Agent gate rejects", async () => {
    const data = await fixture();
    const fetchImpl = vi.fn<typeof fetch>();
    const service = createVideoStudioExecutionService({ ...data, fetchImpl, jobs: createMemoryVideoStudioJobStore(),
      nodeAgentExecutor: async () => { throw new Error("upstream_not_ready"); } });
    await expect(service.submitNode(data.project, data.node.id)).rejects.toThrow("upstream_not_ready");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not resubmit a node with an unknown provider outcome", async () => {
    const data = await fixture();
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("network timeout"));
    const service = createVideoStudioExecutionService({ ...data, fetchImpl, jobs: createMemoryVideoStudioJobStore() });
    const job = await service.submitNode(data.project, data.node.id);
    expect(job.status).toBe("paused");
    await expect(service.submitNode(data.project, data.node.id)).rejects.toThrow("结果未知");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("runs the local node dispatcher before a mocked provider", async () => {
    const data = await fixture();
    data.project.graph.nodes.unshift({ ...data.node, id: "character", capabilityId: "character.design", providerBinding: undefined,
      params: { prompt: "silver-haired pilot" }, outputAssetIds: [] });
    data.project.graph.edges.push({ id: "character_image", sourceNodeId: "character", sourcePortId: "card", targetNodeId: data.node.id, targetPortId: "characterCards" });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ data: [{ url: "https://cdn.example/image.png" }] }), { headers: { "content-type": "application/json" } }));
    const jobs = createMemoryVideoStudioJobStore();
    const service = createRealVideoStudioExecutionService({ ...data, fetchImpl, jobs });
    const job = await service.submitNode(data.project, data.node.id);
    expect(job.status).toBe("succeeded");
    expect(job.agentRun?.agentId).toBe(data.node.id);
    expect(job.agentRun?.events).toContainEqual(expect.objectContaining({ phase: "input_received", fromAgentId: "character", agentId: data.node.id, portId: "characterCards" }));
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).prompt).toContain("silver-haired pilot");
    expect((await jobs.load(job.id))?.agentRun).toEqual(job.agentRun);
  });
  it("executes gpt-image-2 and persists inline output without exposing base64 or secrets", async () => {
    const { outputDirectory, providerStore, secrets, project, node } = await fixture();
    const encoded = Buffer.from("generated-image-bytes").toString("base64");
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: encoded }]
    }), { headers: { "content-type": "application/json" } }));
    const jobs = createMemoryVideoStudioJobStore();
    const service = createVideoStudioExecutionService({
      fetchImpl,
      jobs,
      outputDirectory,
      providerStore,
      secrets,
      createJobId: () => "job_image_1",
      now: () => NOW
    });

    const job = await service.submitNode(project, node.id);

    expect(job.status).toBe("succeeded");
    expect(job.outputs).toEqual([expect.objectContaining({
      uri: expect.stringMatching(/^file:/),
      mimeType: "image/png",
      checksum: expect.stringMatching(/^[a-f0-9]{64}$/)
    })]);
    expect(await readFile(fileURLToPath(job.outputs[0].uri), "utf8")).toBe("generated-image-bytes");
    expect(JSON.stringify(job)).not.toMatch(/generated-image-bytes|sk-provider|b64_json/);
    expect(JSON.stringify(await jobs.load(job.id))).not.toMatch(/generated-image-bytes|sk-provider|b64_json/);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example/v1/images/generations",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("rejects a node that has not received explicit execution approval", async () => {
    const { outputDirectory, providerStore, secrets, project, node } = await fixture();
    project.graph.nodes[0].approval = "required";
    const service = createVideoStudioExecutionService({
      fetchImpl: vi.fn<typeof fetch>(),
      jobs: createMemoryVideoStudioJobStore(),
      outputDirectory,
      providerStore,
      secrets
    });

    await expect(service.submitNode(project, node.id)).rejects.toThrow(/approval/i);
  });

  it("serializes polling and cancellation for the same persisted job", async () => {
    const { outputDirectory, providerStore, secrets, project, node } = await fixture();
    const catalog = await providerStore.load();
    const manifest = catalog.manifests[0];
    manifest.operations["image.generate"].jobMapping = {
      taskIdPath: "task.id",
      pollOperationId: "image.poll",
      cancelOperationId: "image.cancel",
      outputPaths: []
    };
    manifest.operations["image.poll"] = {
      id: "image.poll",
      capability: "image.generate",
      method: "GET",
      path: "tasks/{taskId}",
      requestKind: "json",
      responseKind: "json",
      requestFields: [],
      jobMapping: {
        statusPath: "task.status",
        outputPaths: ["task.output.url"],
        statusMap: { running: ["running"], succeeded: ["succeeded"] }
      }
    };
    manifest.operations["image.cancel"] = {
      id: "image.cancel",
      capability: "image.generate",
      method: "POST",
      path: "tasks/{taskId}/cancel",
      requestKind: "json",
      responseKind: "json",
      requestFields: [],
      jobMapping: {
        statusPath: "task.status",
        outputPaths: [],
        statusMap: { cancelled: ["cancelled"] }
      }
    };
    await providerStore.save(catalog);

    let resolvePoll!: (response: Response) => void;
    const pendingPoll = new Promise<Response>(resolve => { resolvePoll = resolve; });
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async input => {
      const url = String(input);
      if (url.endsWith("/images/generations")) {
        return new Response(JSON.stringify({ task: { id: "remote-1" } }), {
          headers: { "content-type": "application/json" }
        });
      }
      if (url.endsWith("/tasks/remote-1")) return pendingPoll;
      return new Response(JSON.stringify({ task: { status: "cancelled" } }), {
        headers: { "content-type": "application/json" }
      });
    });
    const service = createVideoStudioExecutionService({
      fetchImpl,
      jobs: createMemoryVideoStudioJobStore(),
      outputDirectory,
      providerStore,
      secrets,
      createJobId: () => "job_serial"
    });
    const submitted = await service.submitNode(project, node.id);

    const polling = service.pollJob(submitted.id);
    const cancelling = service.cancelJob(submitted.id);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    resolvePoll(new Response(JSON.stringify({ task: { status: "running" } }), {
      headers: { "content-type": "application/json" }
    }));
    await polling;
    const cancelled = await cancelling;

    expect(cancelled.status).toBe("cancelled");
    expect(fetchImpl.mock.calls.map(call => String(call[0]))).toEqual([
      "https://relay.example/v1/images/generations",
      "https://relay.example/v1/tasks/remote-1",
      "https://relay.example/v1/tasks/remote-1/cancel"
    ]);
  });
});

it('dispatches approved Codex Image work only to its linked account, stores local bytes and never fetches an API relay',async()=>{
  const {project,node,secrets,providerStore,outputDirectory}=await fixture();
  node.providerBinding={connectionId:'codex-image-studio-chatgpt',modelId:'gpt-example',operationId:'codex.image'};
  const fetchImpl=vi.fn<typeof fetch>();
  const bytes=gatewayPngFixture();
  const codexImage=vi.fn(async()=>({base64:bytes.toString('base64'),mimeType:'image/png'}));
  const service=createVideoStudioExecutionService({providerStore,secrets,outputDirectory,fetchImpl,codexImage,jobs:createMemoryVideoStudioJobStore()});
  node.approval='required';
  await expect(service.submitNode(project,node.id)).rejects.toThrow();
  expect(codexImage).not.toHaveBeenCalled();
  node.approval='approved';
  const job=await service.submitNode(project,node.id);
  expect(job.status).toBe('succeeded');
  expect(codexImage).toHaveBeenCalledWith(expect.objectContaining({account:'studio-chatgpt',model:'gpt-example',prompt:expect.stringContaining('silver headset')}));
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(await readFile(fileURLToPath(job.outputs[0].uri))).toEqual(bytes);
  expect(JSON.stringify(job)).not.toContain(bytes.toString('base64'));
});

it('passes the actual previous local PNG to Codex Image, including uploaded row overrides, with no duplicate or text-only submission',async()=>{
  const {applyProjectPatch,createVideoStudioCapabilityRegistry,storyboardOperations,storyboardTable,modelFrameParams,planCanvasWorkflow}=await import('@jarvis/runtime/videoStudio/browser');
  const {createHash}=await import('node:crypto');
  const {mkdir,writeFile}=await import('node:fs/promises');
  const {project,node,secrets,providerStore,outputDirectory}=await fixture();
  const prompt='蓝色轨道\n机甲起身\n上传镜头\n飞过云层';
  const board={...node,capabilityId:'storyboard.plan',params:{prompt},providerBinding:undefined};
  project.graph.nodes=[board];
  const table=storyboardTable(prompt,false);
  const upload=Buffer.concat([gatewayPngFixture(),Buffer.from('user')]);
  const sha=createHash('sha256').update(upload).digest('hex');
  const folder=path.join(outputDirectory,project.id,'reference_images');
  await mkdir(folder,{recursive:true});
  await writeFile(path.join(folder,sha+'.png'),upload);
  project.assetIndex.custom={id:'custom',name:'custom',kind:'image',uri:'/api/jarvis/studio-image/'+project.id+'/reference_images/'+sha+'.png',checksum:sha,
    createdAt:NOW,provenance:{source:'upload',parentAssetIds:[]}};
  Object.assign(board.params,modelFrameParams(board,table.rows[2],3,table.shared,'custom'));
  let serial=0;
  const image={connectionId:'codex-image-studio-chatgpt',modelId:'gpt-example',operationId:'codex.image'};
  const rows=[1,2,4];
  const {operations}=storyboardOperations(project,board.id,{image,imagesOnly:rows},prefix=>prefix+'_'+(++serial));
  const staged=applyProjectPatch(project,{baseRevision:project.headRevision,operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'r2',now:NOW}).project;
  const fetchImpl=vi.fn<typeof fetch>(),bytes=gatewayPngFixture();
  const received:Array<{prompt:string;referenceImage?:string}>=[];
  const codexImage=vi.fn(async(input:typeof received[number])=>{
    received.push(input);
    return {base64:bytes.toString('base64'),mimeType:'image/png'};
  });
  const service=createRealVideoStudioExecutionService({providerStore,secrets,outputDirectory,fetchImpl,codexImage,jobs:createMemoryVideoStudioJobStore()});
  const plan=planCanvasWorkflow(staged,board.id,rows);
  expect(plan.blockers).toEqual([]);
  const run=await service.startWorkflow({project:staged,storyboardId:board.id,storyboardImages:rows,approvedNodeIds:plan.executeNodeIds});
  await vi.waitFor(async()=>expect((await service.getWorkflow(run.id))?.status).toBe('succeeded'),{timeout:3500});
  const done=(await service.getWorkflow(run.id))!;
  expect(received.map(x=>x.referenceImage)).toEqual([undefined,'data:image/png;base64,'+bytes.toString('base64'),'data:image/png;base64,'+upload.toString('base64')]);
  expect(received[1].prompt).toContain('机甲起身');
  expect(received[1].prompt).not.toContain('蓝色轨道');
  expect(received[2].prompt).toContain('飞过云层');
  expect(JSON.stringify(done)).not.toContain('base64,');
  const [first,second,fourth]=plan.executeNodeIds.map(id=>done.project.graph.nodes.find(n=>n.id===id)!.outputAssetIds[0]);
  expect(done.project.assetIndex[second].provenance.parentAssetIds).toContain(first);
  expect(done.project.assetIndex[fourth].provenance.parentAssetIds).toContain('custom');
  expect(fetchImpl).not.toHaveBeenCalled();
});

it.each([
  ['kling-4.0-flash','video.flash','omni-video/kling-4.0-flash'],
  ['kling-4.5-preview','video.preview','text-to-video/kling-4.5-preview']
])('submits a confirmed %s node through the host and resumes with GET only',async(modelId,operationId,path)=>{
  const {secrets,providerStore,project,node,outputDirectory}=await fixture();
  const template=findMediaProviderTemplate('kling')!;
  const fetchImpl=vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({code:0,data:{id:'original-id',status:'submitted'}}))
    .mockResolvedValueOnce(Response.json({code:0,data:[{id:'original-id',status:'succeeded',outputs:[{type:'video',url:'https://cdn.example.com/final.mp4'}]}]}));
  const service=createVideoStudioService({providerStore,secrets,fetchImpl});
  await service.saveProviderConnection({id:'official',templateId:'kling',manifest:template.createManifest(),name:template.label,
    baseUrl:template.baseUrl,discoveryMode:'manual',apiKey:'test-only'});
  await service.setModelCapabilityStatus('official',modelId,'video.generate','confirmed');
  node.capabilityId='video.generate';
  node.providerBinding={connectionId:'official',operationId,modelId};
  const folder=outputDirectory+'/restart-jobs';
  const dependencies={secrets,providerStore,outputDirectory,jobs:createJsonVideoStudioJobStore(folder),fetchImpl};
  const submitted=await createVideoStudioExecutionService(dependencies).submitNode(project,node.id);
  expect(submitted.remoteTaskId).toBe('original-id');
  // Advance the persisted retry deadline without waiting on a real provider.
  await dependencies.jobs.save({...submitted,nextPollAt:'2025-01-01T00:00:00Z'});
  await dependencies.jobs.save({...submitted,nextPollAt:undefined,id:'later',createdAt:'2030-01-01T00:00:00Z',updatedAt:'2030-01-01T00:00:00Z',status:'cancelled'});
  const restarted=createVideoStudioExecutionService({...dependencies,jobs:createJsonVideoStudioJobStore(folder)});
  const query={jobId:submitted.id,nodeId:node.id,projectId:project.id};
  await expect(restarted.submitNode(project,node.id)).rejects.toThrow(/未结束/);
  await expect(restarted.startWorkflow({project,approvedNodeIds:[node.id]})).rejects.toThrow(/未结束/);
  await expect(restarted.checkOriginalVideo({...query,projectId:'other'})).rejects.toThrow();
  await expect(restarted.checkOriginalVideo({...query,nodeId:'other'})).rejects.toThrow();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(await Promise.all([restarted.checkOriginalVideo(query),restarted.checkOriginalVideo(query)])).toEqual(['succeeded','succeeded']);
  expect(await restarted.checkOriginalVideo(query)).toBe('succeeded');
  const completed=(await restarted.getJob(submitted.id))!;
  expect(fetchImpl.mock.calls.map(([,init])=>init?.method)).toEqual(['POST','GET']);
  expect(completed.outputs[0].uri).toBe('https://cdn.example.com/final.mp4');
  expect(fetchImpl.mock.calls.map(([url])=>String(url))).toEqual([
    template.baseUrl+'/'+path,template.baseUrl+'/tasks?task_ids=original-id']);
});

it('hands a Vidu Q2 storyboard still to Q4, restores original tasks and writes the clip back to the shot',async()=>{
  const {applyProjectPatch,createVideoStudioCapabilityRegistry,formatShotTable,storyboardOperations,applyCanvasJobResult}=await import('@jarvis/runtime/videoStudio/browser');
  const {createMediaStorageService}=await import('../media/mediaStorageService');
  const {secrets,providerStore,project,node,outputDirectory}=await fixture();
  const template=findMediaProviderTemplate('vidu')!;
  const poster='https://results.example.com/shot.png', clip='https://results.example.com/shot.mp4';
  const fetchImpl=vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({task_id:'still',state:'created'}))
    .mockResolvedValueOnce(Response.json({id:'still',state:'success',creations:[{url:poster}]}))
    .mockResolvedValueOnce(Response.json({task_id:'video',state:'created'}))
    .mockResolvedValueOnce(Response.json({id:'video',state:'success',creations:[{url:clip,cover_url:poster}]}));
  const providers=createVideoStudioService({providerStore,secrets,fetchImpl});
  const config={id:'vidu',templateId:'vidu',manifest:template.createManifest(),name:template.label,
    baseUrl:template.baseUrl,discoveryMode:'manual' as const,apiKey:'fake-vidu-key'};
  await expect(providers.saveProviderConnection({...config,baseUrl:'https://other.example.com'})).rejects.toThrow('官方');
  await providers.saveProviderConnection(config);
  await providers.setModelCapabilityStatus('vidu','viduq2','image.generate','confirmed');
  await providers.setModelCapabilityStatus('vidu','viduq4-preview','video.generate','confirmed');
  const prompt=formatShotTable({shared:'水面',rows:[{description:'纸船',motion:'向前推进',duration:4,source:'第一镜'}]});
  project.graph.nodes=[{...node,id:'board',capabilityId:'storyboard.plan',params:{prompt},providerBinding:undefined}];
  let index=0;
  const {operations}=storyboardOperations(project,'board',{
    image:{connectionId:'vidu',modelId:'viduq2',operationId:'image.generate'},
    video:{connectionId:'vidu',modelId:'viduq4-preview',operationId:'video.generate'},adapter:'vidu-video'
  },key=>key+'_'+(++index));
  const staged=applyProjectPatch(project,{baseRevision:project.headRevision,operations},
    createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'r2',now:NOW}).project;
  const [,image,video]=staged.graph.nodes;
  const media=createMediaStorageService({directory:path.join(outputDirectory,'storage'),outputDirectory});
  const deps={secrets,providerStore,outputDirectory,fetchImpl,
    prepareVideoReferences:async(variables:import('@jarvis/runtime/videoStudio/browser').JsonObject)=>media.prepareImageInputs(variables,true)};
  const service=()=>createVideoStudioExecutionService({...deps,jobs:createJsonVideoStudioJobStore(path.join(outputDirectory,'jobs'))});
  image.approval='approved';
  const still=await service().submitNode(staged,image.id);
  const withFrame=applyCanvasJobResult(staged,image.id,await service().pollJob(still.id));
  const frame=withFrame.assetIndex[withFrame.graph.nodes[1].outputAssetIds[0]];
  expect(frame.uri).toBe(poster);
  // Exercise a local version of that still, using the same upload path as the renderer.
  const png=gatewayPngFixture().toString('base64');
  const upload=await media.uploadImage({projectId:project.id,assetId:frame.id,name:'shot.png',sourceUri:'upload:shot',approved:true,base64:png});
  Object.assign(frame,{uri:upload.localUri,checksum:upload.checksum});
  withFrame.graph.nodes[2].approval='approved';
  const submitted=await service().submitNode(withFrame,video.id);
  const result=await service().pollJob(submitted.id);
  const complete=applyCanvasJobResult(withFrame,video.id,result);
  expect(complete.assetIndex[complete.graph.nodes[2].outputAssetIds[0]].uri).toBe(clip);
  expect(fetchImpl.mock.calls.map(([url])=>String(url))).toEqual(
    ['reference2image','tasks/still/creations','img2video','tasks/video/creations'].map(p=>template.baseUrl+'/ent/v2/'+p));
  expect(JSON.parse(String(fetchImpl.mock.calls[2][1]?.body))).toMatchObject({
    images:['data:image/png;base64,'+png],prompt:'向前推进',duration:4,model:'viduq4-preview'});
  expect(JSON.stringify([complete,result,await providerStore.load()])).not.toMatch(/fake-vidu-key|data:image/);
});

it.each(['paused','retrying'])('blocks a stored %s job before billing for any sibling, even without a node job link',async status=>{
  const data=await fixture();
  const jobs=createMemoryVideoStudioJobStore();
  const fetchImpl=vi.fn<typeof fetch>();
  if(status==='paused')fetchImpl.mockRejectedValueOnce(Error('connection lost'));
  else fetchImpl.mockResolvedValueOnce(new Response('throttled',{status:429}));
  const service=createVideoStudioExecutionService({...data,jobs,fetchImpl});
  const pending=await service.submitNode(data.project,data.node.id);
  expect(pending.status).toBe(status);
  const fresh={...structuredClone(data.node),id:'fresh'};
  data.project.graph.nodes.unshift(fresh);
  const restarted=createVideoStudioExecutionService({...data,jobs,fetchImpl});
  await expect(restarted.startWorkflow({project:data.project,approvedNodeIds:[fresh.id,data.node.id]})).rejects.toThrow('未结束');
  expect(fetchImpl).toHaveBeenCalledOnce();
});

it.each([false,true])('shares remote admission across restart and releases confirmed cancellation (overlapping restore %s)',async overlap=>{
    const { outputDirectory, providerStore, secrets, project, node } = await fixture();
    const catalog = await providerStore.load();
    const manifest = catalog.manifests[0];
    manifest.operations["image.generate"].jobMapping = {
      taskIdPath: "task.id",
      pollOperationId: "image.poll",
      cancelOperationId: "image.cancel",
      outputPaths: []
    };
    manifest.operations["image.poll"] = {
      id: "image.poll",
      capability: "image.generate",
      method: "GET",
      path: "tasks/{taskId}",
      requestKind: "json",
      responseKind: "json",
      requestFields: [],
      jobMapping: {
        statusPath: "task.status",
        outputPaths: ["task.output.url"],
        statusMap: { running: ["running"], succeeded: ["succeeded"] }
      }
    };
    manifest.operations["image.cancel"] = {
      id: "image.cancel",
      capability: "image.generate",
      method: "POST",
      path: "tasks/{taskId}/cancel",
      requestKind: "json",
      responseKind: "json",
      requestFields: [],
      jobMapping: {
        statusPath: "task.status",
        outputPaths: [],
        statusMap: { cancelled: ["cancelled"] }
      }
    };
    await providerStore.save(catalog);


  const jobs=createMemoryVideoStudioJobStore();
  let requests=0;
  let confirmCancel!:()=>void;
  const cancelGate=new Promise<void>(resolve=>{confirmCancel=resolve;});
  const fetchImpl=vi.fn<typeof fetch>(async input=>{
    const url=String(input);
    if(url.endsWith('/cancel')){
      if(overlap)await cancelGate;
      return Response.json({task:{status:'cancelled'}});
    }
    if(url.endsWith('/images/generations')){
      requests++;
      return Response.json({task:{id:'remote-'+requests}});
    }
    return Response.json({task:{status:'succeeded',output:{url:'https://cdn.example/image.png'}}});
  });
  const create=()=>createVideoStudioExecutionService({jobs,providerStore,secrets,fetchImpl,outputDirectory,maxPerConnection:1,pollIntervalMs:10});
  const service=create();
  const other={...project,id:'another_project'};
  const first=await service.submitNode(project,node.id);
  expect(first.remoteTaskId).toBe('remote-1');
  await expect(service.submitNode(other,node.id)).rejects.toThrow('并发');
  const restarted=create();
  if(overlap){
    const cancelling=restarted.cancelJob(first.id);
    await vi.waitFor(()=>expect(fetchImpl.mock.calls.some(([url])=>String(url).endsWith('/cancel'))).toBe(true));
    const list=jobs.list!.bind(jobs);
    jobs.list=async()=>{
      jobs.list=list;
      const stale=await list();
      confirmCancel();
      expect((await cancelling).status).toBe('cancelled');
      return stale;
    };
    expect((await restarted.submitNode(other,node.id)).remoteTaskId).toBe('remote-2');
    expect(requests).toBe(2);
    return;
  }
  await expect(restarted.submitNode(project,node.id)).rejects.toThrow('未结束');
  await expect(restarted.submitNode(other,node.id)).rejects.toThrow('并发');
  const run=await restarted.startWorkflow({project:other,approvedNodeIds:[node.id]});
  await vi.waitFor(async()=>expect((await restarted.getWorkflow(run.id))?.queue?.nodes[0]?.reason).toContain('并发'));
  expect(requests).toBe(1);
  expect((await restarted.cancelJob(first.id)).status).toBe('cancelled');
  await vi.waitFor(()=>expect(requests).toBe(2));
  await vi.waitFor(async()=>expect((await restarted.getWorkflow(run.id))?.status).toBe('succeeded'),{timeout:5000});
});

it('rejects concurrent standalone requests on a connection already held by a workflow',async()=>{
  const data=await fixture();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const fetchImpl=vi.fn<typeof fetch>(async()=>{await gate;return Response.json({data:[{url:'https://cdn.example/image.png'}]});});
  const service=createVideoStudioExecutionService({...data,jobs:createMemoryVideoStudioJobStore(),fetchImpl,maxPerConnection:1});
  const run=await service.startWorkflow({project:data.project,approvedNodeIds:[data.node.id]});
  await vi.waitFor(()=>expect(fetchImpl).toHaveBeenCalledOnce());
  const other={...data.project,id:'independent'};
  try{
    await expect(service.submitNode(other,data.node.id)).rejects.toThrow('连接并发已满');
    expect(fetchImpl).toHaveBeenCalledOnce();
  }finally{release();}
  await vi.waitFor(async()=>expect((await service.getWorkflow(run.id))?.status).toBe('succeeded'));
  expect((await service.submitNode(other,data.node.id)).status).toBe('succeeded');
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
