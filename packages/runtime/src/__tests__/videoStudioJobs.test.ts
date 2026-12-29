import { describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type StudioNode } from "../videoStudio/model";
import {
  PROVIDER_CONNECTION_SCHEMA_VERSION,
  PROVIDER_MANIFEST_SCHEMA_VERSION,
  type ProviderConnection,
  type ProviderManifest
} from "../videoStudio/providerModel";
import {
  createVideoStudioJobRunner,
  parseVideoStudioJob,
  type ProviderExecutionContext,
  type VideoStudioJob,
  type VideoStudioJobRunnerDependencies
} from "../videoStudio/jobs";
import {
  applyManualCapabilityOverrides,
  classifyModelCapabilities
} from "../videoStudio/providerClassification";
import { parseProviderManifest } from "../videoStudio/providerSchema";
import { createOpenAiCompatibleProviderManifest } from "../videoStudio/providerSchema";
import { applyCanvasJobResult } from "../videoStudio/workflow";
import { resolveCanvasAgentInputs } from "../videoStudio/nodeAgents";
import { extractTextResult, supportsNodeCapability } from "../videoStudio/textAdapter";

it.each(["brief.input", "script.write"])("runs MiniMax %s generation and passes final text, not its prompt, to the next agent", async capabilityId => {
  const project = fixtureProject();
  const node: StudioNode = { ...fixtureNode(), capabilityId, capabilityVersion: "1",
    providerBinding: { connectionId: "relay", modelId: "MiniMax-M3", operationId: "chat" } };
  const next: StudioNode = { ...fixtureNode(), id: "voice", capabilityId: "audio.tts", capabilityVersion: "1" };
  project.graph.nodes = [node, next];
  project.graph.edges = [{ id: "line", sourceNodeId: node.id, sourcePortId: capabilityId === "brief.input" ? "brief" : "script", targetNodeId: next.id, targetPortId: "text" }];
  expect(() => resolveCanvasAgentInputs(project, next.id)).toThrow("尚未就绪");
  const provider = fixtureProvider();
  provider.manifest.operations = { chat: { id: "chat", capability: "chat.completions", method: "POST", path: "chat/completions", requestKind: "json", responseKind: "json", jobMapping: { outputPaths: [] } } };
  provider.model = { ...provider.model!, remoteId: "MiniMax-M3", capabilities: [{ id: "chat.completions", verified: true, source: "manifest", operationId: "chat" }] };
  const fetchImpl = vi.fn().mockResolvedValue(json({ choices: [{ finish_reason: "stop", message: { content: "<think>internal</think>最终文案" } }] }));
  const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test-only", now: () => NOW });
  const job = await runner.submit(project, node, provider);
  expect(job.status).toBe("succeeded");
  expect(parseVideoStudioJob(job).outputs[0].text).toBe("最终文案");
  const request = JSON.parse(fetchImpl.mock.calls[0][1].body);
  expect(request).toMatchObject({ model: "MiniMax-M3", stream: false, reasoning_split: true });
  expect(request).toMatchObject({ thinking: { type: "disabled" }, max_completion_tokens: 8192 });
  expect(request.messages[1].content).toContain(String(node.params.prompt));
  const applied = applyCanvasJobResult(project, node.id, job);
  expect(resolveCanvasAgentInputs(applied, next.id).text).toEqual([expect.objectContaining({ kind: "text", text: "最终文案" })]);
  expect(supportsNodeCapability("video.generate", "chat.completions")).toBe(false);
  expect(() => extractTextResult({ choices: [{ finish_reason: "length", message: { content: "partial" } }] })).toThrow();
  expect(() => extractTextResult({ choices: [{ finish_reason: "stop", message: { content: " " } }] })).toThrow();
  fetchImpl.mockResolvedValueOnce(json({ choices: [{ finish_reason: "length", message: { content: "第一段，接着" } }], usage: { total_tokens: 4096 } }))
    .mockResolvedValueOnce(json({ choices: [{ finish_reason: "stop", message: { content: "接着第二段。" } }] }));
  const continued = await runner.submit(project, node, provider);
  expect(continued.status).toBe("succeeded");
  expect(continued.outputs[0].text).toBe("第一段，接着第二段。");
  expect(parseVideoStudioJob(continued).textCheckpoint).toEqual({ rounds: 2, text: "第一段，接着第二段。", complete: true });
  const continuationRequest = JSON.parse(fetchImpl.mock.calls.at(-1)![1].body);
  expect(continuationRequest.messages.at(-2).content).toBe("第一段，接着");
  expect(new Headers(fetchImpl.mock.calls.at(-1)![1].headers).get("Idempotency-Key")).toContain(":text:2");
  for (let round = 1; round <= 4; round++) fetchImpl.mockResolvedValueOnce(json({ choices: [{ finish_reason: "length", message: { content: `片段${round}。` } }], usage: { total_tokens: 4096 } }));
  const truncated = await runner.submit(project, node, provider);
  expect(truncated.status).toBe("failed");
  expect(truncated.error?.code).toBe("text_output_truncated");
  expect(truncated.outputs).toEqual([]);
  expect(parseVideoStudioJob(truncated).diagnostics).toMatchObject({ httpStatus: 200, finishReason: "length", totalTokens: 16384, failureKind: "text_output_truncated" });
  expect(truncated.textCheckpoint).toMatchObject({ rounds: 4, complete: false });
  fetchImpl.mockResolvedValueOnce(json({ choices: [{ finish_reason: "length", message: { content: "保留片段" } }] }))
    .mockRejectedValueOnce(new Error("connection lost"));
  const interrupted = await runner.submit(project, node, provider);
  expect(interrupted.status).toBe("paused");
  expect(interrupted.pauseReason).toBe("submission_outcome_unknown");
  expect(interrupted.outputs).toEqual([]);
  expect(parseVideoStudioJob(interrupted).textCheckpoint?.text).toBe("保留片段");
  fetchImpl.mockResolvedValueOnce(new Response('<html>error</html>', {headers: {'content-type':'text/html'}}));
  const invalid = await runner.submit(project, node, provider);
  expect(invalid.status).toBe("failed");
  expect(invalid.error?.code).toBe("text_response_unreadable");
  provider.model!.capabilities[0].verified = false;
  await expect(runner.submit(project, node, provider)).rejects.toThrow(/verified/);
});

const NOW = "2026-07-10T00:00:00.000Z";

it("recovers an unmapped H3 task by querying the existing remote ID only", async () => {
  const provider = fixtureProvider();
  const poll = provider.manifest.operations["image.poll"];
  poll.path = "v2/query/video_generation/{taskId}";
  poll.jobMapping = { statusPath: "status", outputPaths: ["content.url"], statusMap: { running: ["running"], succeeded: ["succeeded"] } };
  const fetchImpl = vi.fn().mockResolvedValueOnce(json({ task: { id: "123" } }))
    .mockResolvedValueOnce(json({ task: { id: "123", status: "succeeded", content: { url: "https://cdn.example/h3.mp4" } } }));
  const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test-only" });
  const job = await runner.submit(fixtureProject(), fixtureNode(), provider);
  job.status = "failed";
  delete job.nextPollAt;
  job.error = { code: "unmapped_status", message: "Old mapping failed", retryable: false };
  const result = await runner.poll(job, provider);
  expect(result.status).toBe("succeeded");
  expect(result.outputs[0].uri).toBe("https://cdn.example/h3.mp4");
  expect(fetchImpl.mock.calls[1][1].method).toBe("GET");
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

it("retrieves the existing Hailuo result file after a successful poll", async () => {
  const provider = fixtureProvider();
  provider.manifest.operations["image.poll"].responseAdapter = "minimax-hailuo";
  provider.manifest.operations["image.poll"].jobMapping = { statusPath: "status", outputPaths: ["file.download_url"], statusMap: { succeeded: ["Success"] } };
  const fetchImpl = vi.fn().mockResolvedValueOnce(json({ task: { id: "123" } }))
    .mockResolvedValueOnce(json({ status: "Success", file_id: "456", base_resp: { status_code: 0 } }))
    .mockResolvedValueOnce(json({ file: { download_url: "https://cdn.example/video.mp4" }, base_resp: { status_code: 0 } }));
  const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test-only" });
  const submitted = await runner.submit(fixtureProject(), fixtureNode(), provider);
  const result = await runner.poll(submitted, provider);
  expect(result.status).toBe("succeeded");
  expect(result.outputs[0].uri).toBe("https://cdn.example/video.mp4");
  expect(String(fetchImpl.mock.calls[2][0])).toContain("v1/files/retrieve?file_id=456");
});

it("preserves a bounded provider rejection reason without its credential", async () => {
  const runner = createVideoStudioJobRunner({
    fetchImpl: vi.fn().mockResolvedValue(json({ detail: "Model configuration denied; token test-only sk-site-secret" }, 403)),
    saveJob: vi.fn(), resolveSecret: async () => "test-only"
  });
  const job = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());
  expect(job.status).toBe("failed");
  expect(job.error?.message).toContain("Model configuration denied");
  expect(job.error?.message).not.toContain("test-only");
  expect(job.error?.message).not.toContain("sk-site-secret");
});

it("waits beyond 60 seconds for image submission and bounds waiting at ten minutes", async () => {
  vi.useFakeTimers();
  try {
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test-only" });
    let settled = false;
    const pending = runner.submit(fixtureProject(), fixtureNode(), fixtureProvider()).then(job => { settled = true; return job; });
    await vi.advanceTimersByTimeAsync(60_001);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(540_000);
    const job = await pending;
    expect(job.pauseReason).toBe("submission_outcome_unknown");
    expect(fetchImpl).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function fixtureProject() {
  return createEmptyVideoProject({
    id: "project_launch",
    title: "Launch",
    prompt: "Create a clean product hero image",
    createdAt: NOW,
    initialRevisionId: "revision_1"
  });
}

function fixtureNode(): StudioNode {
  return {
    id: "node_image",
    capabilityId: "image.generate",
    capabilityVersion: "1.0.0",
    title: "Hero image",
    position: { x: 0, y: 0 },
    inputs: {},
    params: { prompt: "A white ceramic speaker on a red studio background" },
    providerBinding: {
      connectionId: "relay",
      modelId: "gpt-image-2",
      operationId: "image.submit"
    },
    approval: "approved",
    status: "draft",
    outputAssetIds: []
  };
}

it("records the verified requested duration on generated video assets", () => {
  const project = fixtureProject();
  const node: StudioNode = {
    ...fixtureNode(), id: "node_video", capabilityId: "video.generate", title: "Shot video",
    params: { prompt: "camera push-in", duration: 5 }, outputAssetIds: []
  };
  project.graph.nodes = [node];
  const job = {
    projectId: project.id, nodeId: node.id, id: "job_video", status: "succeeded", revisionId: project.headRevision,
    outputs: [{ uri: "file:///shot.mp4", mimeType: "video/mp4" }], updatedAt: NOW
  } as unknown as VideoStudioJob;
  const next = applyCanvasJobResult(project, node.id, job);
  const outputId = next.graph.nodes[0].outputAssetIds[0];
  expect(next.assetIndex[outputId]?.durationSeconds).toBe(5);
});

function fixtureConnection(): ProviderConnection {
  return {
    schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
    id: "relay",
    name: "Relay",
    baseUrl: "https://relay.example/v1",
    secretRef: "secret:relay",
    manifestId: "relay-manifest",
    approvedOrigins: ["https://relay.example"],
    allowPrivateNetwork: false,
    fixedHeaders: {},
    fixedQuery: {},
    discoveryMode: "remote"
  };
}

function fixtureManifest(): ProviderManifest {
  return {
    schemaVersion: PROVIDER_MANIFEST_SCHEMA_VERSION,
    id: "relay-manifest",
    version: 3,
    title: "Relay manifest",
    status: "approved",
    operations: {
      "image.submit": {
        id: "image.submit",
        capability: "image.generate",
        method: "POST",
        path: "images/generations",
        requestKind: "json",
        responseKind: "json",
        requestFields: [
          {
            targetPath: "model",
            source: { kind: "variable", path: "modelId" },
            required: true
          },
          {
            targetPath: "prompt",
            source: { kind: "variable", path: "prompt" },
            required: true
          }
        ],
        jobMapping: {
          taskIdPath: "task.id",
          pollOperationId: "image.poll",
          cancelOperationId: "image.cancel",
          outputPaths: []
        }
      },
      "image.poll": {
        id: "image.poll",
        capability: "image.generate",
        method: "GET",
        path: "tasks/{taskId}",
        requestKind: "json",
        responseKind: "json",
        requestFields: [],
        jobMapping: {
          statusPath: "task.status",
          outputPaths: ["task.outputs.*.url"],
          statusMap: {
            queued: ["queued"],
            running: ["running", "processing"],
            succeeded: ["succeeded"],
            failed: ["failed"],
            cancelled: ["cancelled"]
          }
        }
      },
      "image.cancel": {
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
      }
    },
    metadataCapabilityMaps: [],
    capabilityRules: []
  } as ProviderManifest;
}

function fixtureProvider(): ProviderExecutionContext {
  return {
    connection: fixtureConnection(),
    manifest: fixtureManifest(),
    model: {
      connectionId: "relay",
      remoteId: "gpt-image-2",
      displayName: "GPT Image 2",
      rawMetadata: {},
      capabilities: [{
        id: "image.generate",
        verified: true,
        source: "manifest",
        operationId: "image.submit"
      }],
      discoveredAt: NOW
    }
  } as ProviderExecutionContext;
}

describe("video studio jobs", () => {
  it.each([
    [0,0],[0.42,0.42],[57,0.57],["36.5%",0.365],["1%",0.01],["72",0.72],["0.8",0.8],
    [100,1],[null,undefined],["",undefined],["x%",undefined],[-1,undefined],[101,undefined]
  ] as const)("normalizes mapped progress %j without treating it as completion",async(value,expected)=>{
    const provider=fixtureProvider();
    provider.manifest.operations["image.poll"].jobMapping!.progressPath="task.progress";
    const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(json({task:{id:"remote"}}))
      .mockResolvedValueOnce(json({task:{status:"processing",progress:value}}));
    const runner=createVideoStudioJobRunner({fetchImpl,saveJob:vi.fn(),resolveSecret:async()=>"test-only"});
    const submitted=await runner.submit(fixtureProject(),fixtureNode(),provider);
    const polled=await runner.poll(submitted,provider);
    expect(polled.status).toBe("running");
    expect(polled.progress).toBe(expected);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("persists submit intent and resumes polling without a duplicate submit", async () => {
    const saveJob = vi.fn(async (_job: unknown) => undefined);
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ task: { id: "remote-1" } }))
      .mockResolvedValueOnce(json({
        task: {
          status: "succeeded",
          outputs: [{ url: "https://cdn.example/hero.png" }]
        }
      }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_image_1"
    });

    const submitted = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());
    expect(submitted).toMatchObject({
      id: "job_image_1",
      status: "running",
      remoteTaskId: "remote-1",
      manifestVersion: 3
    });
    expect(saveJob.mock.calls[0]?.[0]).toMatchObject({ status: "submitting" });

    const finished = await runner.poll(submitted, fixtureProvider());

    expect(finished).toMatchObject({
      status: "succeeded",
      outputs: [{ uri: "https://cdn.example/hero.png" }]
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://relay.example/v1/images/generations");
    expect(fetchImpl.mock.calls[1]?.[0]).toBe("https://relay.example/v1/tasks/remote-1");
    const submitRequest = fetchImpl.mock.calls[0]?.[1];
    expect(JSON.parse(String(submitRequest?.body))).toEqual({
      model: "gpt-image-2",
      prompt: "A white ceramic speaker on a red studio background"
    });
    expect(new Headers(submitRequest?.headers).get("Authorization")).toBe("Bearer provider-key");
    expect(JSON.stringify(saveJob.mock.calls)).not.toContain("provider-key");
  });

  it("completes synchronous image generation responses without polling", async () => {
    const manifest = structuredClone(fixtureManifest());
    manifest.operations["image.submit"].jobMapping = { outputPaths: ["data.*.url"] };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({
      data: [{ url: "https://cdn.example/generated.png" }]
    }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_sync"
    });

    const finished = await runner.submit(
      fixtureProject(),
      fixtureNode(),
      { ...fixtureProvider(), manifest }
    );

    expect(finished).toMatchObject({
      status: "succeeded",
      attempts: 1,
      outputs: [{ uri: "https://cdn.example/generated.png" }]
    });
    expect(await runner.poll(finished, { ...fixtureProvider(), manifest })).toEqual(finished);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("pauses an ambiguous submission and never blindly resubmits it", async () => {
    const saveJob = vi.fn(async (_job: unknown) => undefined);
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("provider-key socket closed after write"));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_ambiguous"
    });

    const paused = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());
    expect(paused).toMatchObject({
      status: "paused",
      pauseReason: "submission_outcome_unknown",
      error: { code: "submission_outcome_unknown", retryable: false }
    });
    expect(JSON.stringify(paused)).not.toContain("provider-key");

    const resumed = await runner.resume(paused, fixtureProject(), fixtureNode(), fixtureProvider());
    expect(resumed).toEqual(paused);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([408, 500, 502, 503, 504])("never replays uncertain generic HTTP %i submissions, including legacy retries", async status => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => json({ error: "busy", task: { id: "maybe" } }, status));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test", now: () => NOW });
    const args = [fixtureProject(), fixtureNode(), fixtureProvider()] as const;
    const job = await runner.submit(...args);
    expect(job).toMatchObject({ status: "paused", pauseReason: "submission_outcome_unknown", error: { retryable: false } });
    expect(await runner.resume(job, ...args)).toEqual(job);
    const legacy: VideoStudioJob = { ...job, status: "retrying", retryCount: 1, nextPollAt: NOW,
      error: { code: "provider_unavailable", message: "temporary", retryable: true } };
    delete legacy.pauseReason;
    expect(await runner.resume(legacy, ...args)).toMatchObject({ status: "paused", pauseReason: "submission_outcome_unknown" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([425, 429])("adds exponential jitter above the HTTP %i retry minimum", async status => {
    let clock = NOW;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => json({}, status));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test",
      now: () => clock, random: () => 0.5, pollIntervalMs: 2000 });
    const args = [fixtureProject(), fixtureNode(), fixtureProvider()] as const;
    const first = await runner.submit(...args);
    expect(Date.parse(first.nextPollAt!) - Date.parse(clock)).toBe(3000);
    clock = first.nextPollAt!;
    const second = await runner.resume(first, ...args);
    expect(Date.parse(second.nextPollAt!) - Date.parse(clock)).toBe(status === 429 ? 6000 : 4000);
  });

  it("allows explicit remote checks but defers both retry paths until Retry-After", async () => {
    let clock = NOW;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ task: { id: "original" } }))
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "Retry-After": "75" } }))
      .mockResolvedValueOnce(json({ task: { status: "running" } }));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test", now: () => clock });
    const args = [fixtureProject(), fixtureNode(), fixtureProvider()] as const;
    const submitted = await runner.submit(...args);
    const retry = await runner.poll(submitted, args[2]);
    expect(Date.parse(retry.nextPollAt!) - Date.parse(clock)).toBe(75000);
    expect(await runner.poll(retry, args[2])).toEqual(retry);
    expect(await runner.resume(retry, ...args)).toEqual(retry);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clock = retry.nextPollAt!;
    expect(await runner.resume(retry, ...args)).toMatchObject({ status: "running", remoteTaskId: "original" });
    expect(fetchImpl.mock.calls.map(call => call[1]?.method)).toEqual(["POST", "GET", "GET"]);
  });

  it.each([403, 503])("keeps the original task after HTTP %i query failure and never resubmits", async status => {
    let clock = NOW;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ task: { id: "original" } }))
      .mockResolvedValueOnce(new Response(null, { status, headers: { "Retry-After": "75" } }))
      .mockResolvedValueOnce(json({ task: { status: "running" } }));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test",
      now: () => clock, maxRetryAttempts: 0 });
    const args = [fixtureProject(), fixtureNode(), fixtureProvider()] as const;
    const submitted = await runner.submit(...args);
    const paused = await runner.poll(submitted, args[2]);
    expect(paused).toMatchObject({ status: "paused", pauseReason: "poll_unconfirmed", remoteTaskId: "original" });
    expect(await runner.resume(paused, ...args)).toEqual(paused);
    if (status === 503) {
      expect(await runner.poll(paused, args[2])).toEqual(paused);
      expect(Date.parse(paused.nextPollAt!) - Date.parse(clock)).toBe(75000);
      clock = paused.nextPollAt!;
    }
    expect(await runner.poll(paused, args[2])).toMatchObject({ status: "running", remoteTaskId: "original" });
    expect(fetchImpl.mock.calls.map(call => call[1]?.method)).toEqual(["POST", "GET", "GET"]);
  });

  it("retries explicit transient rejections with one stable idempotency key", async () => {
    let clock = NOW;
    const manifest = structuredClone(fixtureManifest());
    manifest.operations["image.submit"].jobMapping = { outputPaths: ["data.*.url"] };
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ error: "busy" }, 429))
      .mockResolvedValueOnce(json({ data: [{ url: "https://cdn.example/retried.png" }] }));
    const provider = { ...fixtureProvider(), manifest };
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => clock,
      createJobId: () => "job_retry"
    });

    const retrying = await runner.submit(fixtureProject(), fixtureNode(), provider);
    expect(retrying).toMatchObject({ status: "retrying", retryCount: 1, attempts: 1 });

    clock = retrying.nextPollAt!;
    const finished = await runner.resume(retrying, fixtureProject(), fixtureNode(), provider);
    expect(finished).toMatchObject({ status: "succeeded", retryCount: 0, attempts: 2 });
    const firstKey = new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get("Idempotency-Key");
    const secondKey = new Headers(fetchImpl.mock.calls[1]?.[1]?.headers).get("Idempotency-Key");
    expect(firstKey).toBeTruthy();
    expect(secondKey).toBe(firstKey);
  });

  it.each(['75', 'Fri, 10 Jul 2026 00:01:15 GMT', 'invalid'])('schedules 429 retries using Retry-After %s',async header=>{
    const fetchImpl=vi.fn<typeof fetch>().mockImplementation(async()=>{
      const response=json({error:'busy'},429);
      response.headers.set('Retry-After',header);
      return response;
    });
    let clock = NOW;
    const runner=createVideoStudioJobRunner({fetchImpl,saveJob:async()=>{},resolveSecret:async()=>'provider-key',
      now:()=>clock,random:()=>0,pollIntervalMs:2000,createJobId:()=>'job_backoff'});
    const provider=fixtureProvider();
    const first=await runner.submit(fixtureProject(),fixtureNode(),provider);
    expect(first).toMatchObject({status:'retrying',diagnostics:{httpStatus:429},
      nextPollAt:new Date(Date.parse(NOW)+(header==='invalid'?2000:75000)).toISOString()});
    expect(await runner.resume(first,fixtureProject(),fixtureNode(),provider)).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledOnce();
    clock=first.nextPollAt!;
    const second=await runner.resume(first,fixtureProject(),fixtureNode(),provider);
    const delay=header==='invalid'?4000:header==='75'?75000:4000;
    expect(second.nextPollAt).toBe(new Date(Date.parse(clock)+delay).toISOString());
  });

  it("refuses to resume a retry when project inputs changed", async () => {
    const manifest = structuredClone(fixtureManifest());
    manifest.operations["image.submit"].jobMapping = { outputPaths: ["data.*.url"] };
    const provider = { ...fixtureProvider(), manifest };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ error: "busy" }, 429));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_retry_drift"
    });
    const project = fixtureProject();
    const node = fixtureNode();
    const retrying = await runner.submit(project, node, provider);
    const changedNode = structuredClone(node);
    changedNode.params.prompt = "A different prompt";

    await expect(runner.resume(retrying, project, changedNode, provider)).rejects.toThrow(/inputs changed/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not trust a generic busy body as proof that a 503 was never accepted", async () => {
    const manifest = structuredClone(fixtureManifest());
    manifest.operations["image.submit"].jobMapping = { outputPaths: ["data.*.url"] };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ error: "busy" }, 503));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: vi.fn(), resolveSecret: async () => "test" });
    const args = [fixtureProject(), fixtureNode(), { ...fixtureProvider(), manifest }] as const;
    const paused = await runner.submit(...args);
    expect(paused).toMatchObject({ status: "paused", pauseReason: "submission_outcome_unknown" });
    expect(await runner.resume(paused, ...args)).toEqual(paused);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("stops retrying after the configured limit", async () => {
    const manifest = structuredClone(fixtureManifest());
    manifest.operations["image.submit"].jobMapping = { outputPaths: ["data.*.url"] };
    let clock = NOW;
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => json({ error: "busy" }, 429));
    const provider = { ...fixtureProvider(), manifest };
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => clock,
      createJobId: () => "job_exhausted",
      maxRetryAttempts: 1
    });

    const retrying = await runner.submit(fixtureProject(), fixtureNode(), provider);
    clock = retrying.nextPollAt!;
    const failed = await runner.resume(retrying, fixtureProject(), fixtureNode(), provider);

    expect(failed).toMatchObject({
      status: "failed",
      retryCount: 2,
      error: { code: "retry_exhausted", retryable: false }
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("cancels a remote task through its declared operation", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ task: { id: "remote-1" } }))
      .mockResolvedValueOnce(json({ task: { status: "cancelled" } }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_cancel"
    });

    const submitted = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());
    const cancelled = await runner.cancel(submitted, fixtureProvider());

    expect(cancelled.status).toBe("cancelled");
    expect(fetchImpl.mock.calls[1]?.[0]).toBe("https://relay.example/v1/tasks/remote-1/cancel");
  });

  it("keeps an unknown remote submission paused when cancellation has no task ID", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("connection reset"));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_unknown_cancel"
    });

    const paused = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());
    const afterCancel = await runner.cancel(paused, fixtureProvider());

    expect(afterCancel).toEqual(paused);
    expect(afterCancel.status).toBe("paused");
  });

  it("persists binary provider responses through the injected asset writer", async () => {
    const manifest = structuredClone(fixtureManifest());
    manifest.operations["image.submit"] = {
      ...manifest.operations["image.submit"],
      responseKind: "binary",
      jobMapping: { outputPaths: [] }
    };
    const persistBinaryOutput = vi.fn(async () => [{ uri: "https://cdn.example/binary.png", mimeType: "image/png" }]);
    const runner = createVideoStudioJobRunner({
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "image/png" }
      })),
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      persistBinaryOutput,
      now: () => NOW,
      createJobId: () => "job_binary"
    });

    const finished = await runner.submit(
      fixtureProject(),
      fixtureNode(),
      { ...fixtureProvider(), manifest }
    );

    expect(finished).toMatchObject({
      status: "succeeded",
      outputs: [{ uri: "https://cdn.example/binary.png", mimeType: "image/png" }]
    });
    expect(persistBinaryOutput).toHaveBeenCalledOnce();
  });

  it("rejects unapproved nodes and draft manifests before network access", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key"
    });
    const required = fixtureNode();
    required.approval = "required";
    await expect(runner.submit(fixtureProject(), required, fixtureProvider()))
      .rejects.toThrow("requires approval");

    const draft = fixtureProvider();
    draft.manifest.status = "draft";
    await expect(runner.submit(fixtureProject(), fixtureNode(), draft))
      .rejects.toThrow("Draft provider manifests");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects unsafe request mappings and missing operation references", () => {
    const unsafe = structuredClone(fixtureManifest());
    unsafe.operations["image.submit"].requestFields = [{
      targetPath: "__proto__.polluted",
      source: { kind: "literal", value: "yes" }
    }];
    expect(() => parseProviderManifest(unsafe)).toThrow("Provider JSON path is not supported");

    const missing = structuredClone(fixtureManifest());
    missing.operations["image.submit"].jobMapping!.pollOperationId = "missing.poll";
    expect(() => parseProviderManifest(missing)).toThrow("references missing operation");
  });

  it("fails closed when a provider returns an unmapped remote status", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ task: { id: "remote-1" } }))
      .mockResolvedValueOnce(json({ task: { status: "teleported" } }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_unknown_status"
    });

    const submitted = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());
    const failed = await runner.poll(submitted, fixtureProvider());

    expect(failed).toMatchObject({
      status: "failed",
      error: { code: "unmapped_status", retryable: false }
    });
  });

  it("records secret resolution failures as known local failures", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => { throw new Error("keychain locked provider-key"); },
      now: () => NOW,
      createJobId: () => "job_secret_failure"
    });

    const failed = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());

    expect(failed).toMatchObject({
      status: "failed",
      error: { code: "secret_unavailable", retryable: false }
    });
    expect(JSON.stringify(failed)).not.toContain("provider-key");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("records non-retryable HTTP rejections without marking the outcome ambiguous", async () => {
    const runner = createVideoStudioJobRunner({
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(json({ error: "invalid input" }, 400)),
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_rejected"
    });

    const failed = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());

    expect(failed).toMatchObject({
      status: "failed",
      error: { code: "provider_rejected", retryable: false }
    });
    expect(failed.pauseReason).toBeUndefined();
  });

  it("requires a verified discovered-model capability before execution", async () => {
    const provider = fixtureProvider() as ProviderExecutionContext & {
      model: { capabilities: Array<{ verified: boolean }> };
    };
    provider.model.capabilities[0].verified = false;
    const fetchImpl = vi.fn<typeof fetch>();
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key"
    });

    await expect(runner.submit(fixtureProject(), fixtureNode(), provider))
      .rejects.toThrow("verified model capability");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not claim remote cancellation when the manifest has no cancel operation", async () => {
    const provider = fixtureProvider();
    delete provider.manifest.operations["image.submit"].jobMapping!.cancelOperationId;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ task: { id: "remote-1" } }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_cancel_unsupported"
    });

    const submitted = await runner.submit(fixtureProject(), fixtureNode(), provider);
    const paused = await runner.cancel(submitted, provider);

    expect(paused).toMatchObject({
      status: "paused",
      error: { code: "cancel_unsupported", retryable: false }
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("changes the input hash when an asset checksum or capability version changes", async () => {
    const provider = fixtureProvider();
    provider.manifest.operations["image.submit"].jobMapping = { outputPaths: ["data.*.url"] };
    const firstProject = fixtureProject();
    firstProject.assetIndex.reference = {
      id: "reference",
      kind: "image",
      name: "Reference",
      uri: "https://cdn.example/reference.png",
      checksum: "sha256:first",
      provenance: { source: "upload", parentAssetIds: [] },
      createdAt: NOW
    };
    const secondProject = structuredClone(firstProject);
    secondProject.assetIndex.reference.checksum = "sha256:second";
    const node = fixtureNode();
    node.inputs.reference = [{ kind: "asset", assetId: "reference" }];
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({
      data: [{ url: "https://cdn.example/generated.png" }]
    }));
    let id = 0;
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => `job_hash_${++id}`
    });

    const first = await runner.submit(firstProject, node, provider);
    const second = await runner.submit(secondProject, node, provider);
    const upgradedNode = structuredClone(node);
    upgradedNode.capabilityVersion = "2.0.0";
    const upgraded = await runner.submit(firstProject, upgradedNode, provider);

    expect(first.inputHash).not.toBe(second.inputHash);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
    expect(first.inputHash).not.toBe(upgraded.inputHash);
    expect(first.idempotencyKey).not.toBe(upgraded.idempotencyKey);
  });

  it("times out while reading a stalled response body", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"task":'));
      },
      cancel() {
        cancelled = true;
      }
    });
    const runner = createVideoStudioJobRunner({
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(new Response(body, {
        headers: { "content-type": "application/json" }
      })),
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      timeoutMs: 5,
      now: () => NOW,
      createJobId: () => "job_stalled_body"
    });

    const paused = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());

    expect(paused).toMatchObject({
      status: "paused",
      pauseReason: "submission_outcome_unknown"
    });
    expect(cancelled).toBe(true);
  });

  it("persists inline base64 media without storing it in the job", async () => {
    const manifest = structuredClone(fixtureManifest());
    Object.assign(manifest.operations["image.submit"].jobMapping!, {
      taskIdPath: undefined,
      pollOperationId: undefined,
      cancelOperationId: undefined,
      outputPaths: [],
      inlineOutputPaths: [{ path: "data.*.b64_json", mimeType: "image/png" }]
    });
    const inlineBase64 = Buffer.from("small fake png").toString("base64");
    const persistInlineOutputs = vi.fn(async () => [{
      uri: "file:///video-studio/assets/generated.png",
      mimeType: "image/png"
    }]);
    const saveJob = vi.fn(async (_job: unknown) => undefined);
    const dependencies = {
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(json({ data: [{ b64_json: inlineBase64 }] })),
      saveJob,
      resolveSecret: async () => "provider-key",
      persistInlineOutputs,
      now: () => NOW,
      createJobId: () => "job_inline"
    } as unknown as VideoStudioJobRunnerDependencies;
    const runner = createVideoStudioJobRunner(dependencies);

    const finished = await runner.submit(
      fixtureProject(),
      fixtureNode(),
      { ...fixtureProvider(), manifest }
    );

    expect(finished).toMatchObject({
      status: "succeeded",
      outputs: [{ uri: "file:///video-studio/assets/generated.png", mimeType: "image/png" }]
    });
    expect(persistInlineOutputs).toHaveBeenCalledWith(expect.objectContaining({
      outputs: [{ base64: inlineBase64, mimeType: "image/png" }]
    }));
    expect(JSON.stringify(finished)).not.toContain(inlineBase64);
    expect(JSON.stringify(saveJob.mock.calls)).not.toContain(inlineBase64);
    expect(() => parseVideoStudioJob({
      ...finished,
      outputs: [{ uri: `data:image/png;base64,${inlineBase64}`, mimeType: "image/png" }]
    })).toThrow("Job output URI must not embed binary data");
  });

  it("runs gpt-image-2 through the built-in OpenAI-compatible manifest", async () => {
    const manifest = createOpenAiCompatibleProviderManifest();
    const connection = fixtureConnection();
    connection.manifestId = manifest.id;
    const node = fixtureNode();
    node.providerBinding = {
      connectionId: connection.id,
      modelId: "gpt-image-2",
      operationId: "image.generate"
    };
    const discoveredModel = classifyModelCapabilities({
      connectionId: connection.id,
      remoteId: "gpt-image-2",
      displayName: "GPT Image 2",
      rawMetadata: {},
      capabilities: [],
      discoveredAt: NOW
    }, manifest);
    const model = applyManualCapabilityOverrides(discoveredModel, { "image.generate": true });
    const inlineBase64 = Buffer.from("generated png").toString("base64");
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({
      data: [{ b64_json: inlineBase64 }]
    }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      persistInlineOutputs: async () => [{
        uri: "file:///video-studio/assets/gpt-image-2.png",
        mimeType: "image/png"
      }],
      now: () => NOW,
      createJobId: () => "job_gpt_image_2"
    });

    const finished = await runner.submit(fixtureProject(), node, { connection, manifest, model });

    expect(finished.status).toBe("succeeded");
    expect(model.capabilities).toContainEqual(expect.objectContaining({
      id: "image.generate",
      verified: true,
      status: "confirmed",
      operationId: "image.generate"
    }));
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      model: "gpt-image-2",
      prompt: "A white ceramic speaker on a red studio background"
    });
  });

  it("keeps a recovered submitting job paused when cancel cannot know its remote outcome", async () => {
    let recovered: VideoStudioJob | undefined;
    let saves = 0;
    const fetchImpl = vi.fn<typeof fetch>();
    const crashingRunner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async job => {
        recovered = structuredClone(job);
        saves += 1;
        if (saves === 2) throw new Error("simulated process stop before fetch");
      },
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_recovered_submit"
    });
    await expect(crashingRunner.submit(fixtureProject(), fixtureNode(), fixtureProvider()))
      .rejects.toThrow("simulated process stop");
    expect(fetchImpl).not.toHaveBeenCalled();

    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW
    });
    const paused = await runner.cancel(recovered!, fixtureProvider());

    expect(paused).toMatchObject({
      status: "paused",
      pauseReason: "submission_outcome_unknown",
      error: { code: "submission_outcome_unknown", retryable: false }
    });
  });

  it("rejects provider connection and manifest drift before polling", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ task: { id: "remote-1" } }))
      .mockResolvedValue(json({ task: { status: "running" } }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_frozen_provider"
    });
    const submitted = await runner.submit(fixtureProject(), fixtureNode(), fixtureProvider());

    const moved = fixtureProvider();
    moved.connection.baseUrl = "https://other.example/v1";
    moved.connection.approvedOrigins = ["https://other.example"];
    await expect(runner.poll(submitted, moved)).rejects.toThrow("connection configuration changed");

    const remapped = fixtureProvider();
    remapped.manifest.operations["image.poll"].path = "other-tasks/{taskId}";
    await expect(runner.poll(submitted, remapped)).rejects.toThrow("manifest content changed");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects unsafe output protocols and inconsistent terminal jobs", async () => {
    const manifest = structuredClone(fixtureManifest());
    manifest.operations["image.submit"].jobMapping = { outputPaths: ["data.*.url"] };
    const runner = createVideoStudioJobRunner({
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(json({
        data: [{ url: "https://cdn.example/generated.png" }]
      })),
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_parse_guard"
    });
    const finished = await runner.submit(
      fixtureProject(), fixtureNode(), { ...fixtureProvider(), manifest }
    );

    expect(() => parseVideoStudioJob({
      ...finished,
      outputs: [{ uri: "javascript:alert(1)" }]
    })).toThrow("Job output URI protocol is not supported");
    expect(() => parseVideoStudioJob({ ...finished, outputs: [] }))
      .toThrow("Succeeded jobs require at least one output");
  });

  it("never persists provider failure text that may echo credentials", async () => {
    const provider = fixtureProvider();
    provider.manifest.operations["image.poll"].jobMapping!.errorPath = "task.error";
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ task: { id: "remote-1" } }))
      .mockResolvedValueOnce(json({
        task: { status: "failed", error: "upstream echoed provider-key sk-sensitive" }
      }));
    const runner = createVideoStudioJobRunner({
      fetchImpl,
      saveJob: async () => undefined,
      resolveSecret: async () => "provider-key",
      now: () => NOW,
      createJobId: () => "job_safe_error"
    });

    const submitted = await runner.submit(fixtureProject(), fixtureNode(), provider);
    const failed = await runner.poll(submitted, provider);

    expect(failed).toMatchObject({
      status: "failed",
      error: {
        code: "provider_failed",
        message: "Provider reported that the media job failed.",
        retryable: false
      }
    });
    expect(JSON.stringify(failed)).not.toMatch(/provider-key|sk-sensitive/);
  });
});
