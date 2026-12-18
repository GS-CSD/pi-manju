import { describe, expect, it, vi } from "vitest";
import { MEDIA_PROVIDER_PRESETS, buildMediaProviderRequest } from "../videoStudio/mediaProviders";
import { parseProviderManifest } from "../videoStudio/providerSchema";
import { createEmptyVideoProject, type JsonObject, type StudioNode } from "../videoStudio/model";
import { createVideoStudioJobRunner, type ProviderExecutionContext } from "../videoStudio/jobs";

const now = "2026-09-07T00:00:00.000Z";
const image = "https://cdn.example/frame.png";
const variables: JsonObject = { modelId: "account-selected-model", prompt: "A quiet morning", params: {} };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function fixture(id: string, params: JsonObject = {}) {
  const preset = MEDIA_PROVIDER_PRESETS.find(item => item.id === id)!;
  const manifest = preset.createManifest();
  const operation = Object.values(manifest.operations).find(item => item.method === "POST")!;
  const provider: ProviderExecutionContext = {
    manifest,
    connection: { schemaVersion: "jarvis.provider-connection.v1", id: "provider", name: "Test", baseUrl: preset.baseUrl, manifestId: manifest.id, approvedOrigins: [new URL(preset.baseUrl).origin], allowPrivateNetwork: false, discoveryMode: "manual", fixedHeaders: {}, fixedQuery: {}, secretRef: "secret:test" },
    model: { connectionId: "provider", remoteId: "account-selected-model", displayName: "Test", rawMetadata: {}, discoveredAt: now, capabilities: [{ id: operation.capability, source: "manual", verified: true, operationId: operation.id }] }
  };
  const node: StudioNode = { id: "node", title: "Test", capabilityId: operation.capability, capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: { prompt: "Test", ...params }, approval: "approved", status: "draft", outputAssetIds: [], providerBinding: { connectionId: "provider", modelId: "account-selected-model", operationId: operation.id } };
  const project = createEmptyVideoProject({ id: "project", title: "Test", prompt: "Test", createdAt: now, initialRevisionId: "r1" });
  return { provider, node, project };
}
function runner(fetchImpl: typeof fetch) {
  return createVideoStudioJobRunner({ fetchImpl, saveJob: async () => {}, resolveSecret: async () => "test-only-key", now: () => now });
}

describe("native media provider adapters", () => {
  it("keeps reusable provider templates grouped by channel type", () => {
    expect(MEDIA_PROVIDER_PRESETS.find(item => item.id === "seedance")).toMatchObject({ category: "官方渠道", official: true, authMode: "api-key", defaultDiscoveryMode: "remote", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" });
    expect(MEDIA_PROVIDER_PRESETS.find(item => item.id === "jimeng-image")).toMatchObject({ authMode: "volcengine-ak-sk", defaultDiscoveryMode: "manual", defaultModelIds: ["jimeng_seedream46_cvtob", "jimeng_t2i_v40"] });
    expect(MEDIA_PROVIDER_PRESETS.find(item => item.id === "openai-compatible-custom")).toMatchObject({ category: "兼容接口" });
  });
  it.each([0,1001])("handles MiniMax image business status %s", async code => {
    const {project,node,provider}=fixture("minimax-image");
    node.providerBinding!.modelId="image-01";
    provider.model!.remoteId="image-01";
    const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(json({base_resp:{status_code:code,status_msg:code?'denied':'success'},data:{image_urls:[image]}}));
    const job=await runner(fetchImpl).submit(project,node,provider);
    expect(job.status).toBe(code===0?'succeeded':'failed');
    expect(job.outputs).toHaveLength(code===0?1:0);
  });
  it('sends the local previous frame through each supported image adapter',()=>{
    const uri='data:image/png;base64,iVBORw0KGgo=';
    const input={...variables,inputs:{reference:[{kind:'image',uri}]}};
    expect(buildMediaProviderRequest('minimax-image',{...input,modelId:'image-01'})).toMatchObject({subject_reference:[{type:'character',image_file:uri}]});
    expect(buildMediaProviderRequest('seedream-image',input)).toMatchObject({image:uri});
    expect(buildMediaProviderRequest('jimeng-image',{...input,modelId:'jimeng_seedream46_cvtob'})).toMatchObject({binary_data_base64:['iVBORw0KGgo=']});
  });
  it("builds MiniMax image requests and rejects invalid inputs", () => {
    expect(buildMediaProviderRequest("minimax-image", { modelId: "image-01", prompt: "人物定妆", params: { ratio: "9:16", api_key: "never-forward" }, inputs: { reference: [{kind:"image",uri:image}] } })).toEqual({model:"image-01",prompt:"人物定妆",n:1,response_format:"url",aspect_ratio:"9:16",prompt_optimizer:false,subject_reference:[{type:"character",image_file:image}]});
    expect(() => buildMediaProviderRequest("minimax-image", {...variables,modelId:"image-01",prompt:"x".repeat(1501)})).toThrow(/1500/);
    expect(() => buildMediaProviderRequest("minimax-image", {...variables,modelId:"speech-test"})).toThrow(/model/);
  });
  it.each(MEDIA_PROVIDER_PRESETS)("validates $id without choosing an account model", preset => {
    const manifest = preset.createManifest();
    expect(parseProviderManifest(manifest)).toEqual(manifest);
    expect(JSON.stringify(manifest)).not.toContain("account-selected-model");
  });
  it("builds Seedream single-image generation with connected references", () => {
    expect(buildMediaProviderRequest("seedream-image", { ...variables, inputs: { image: [{ kind: "image", uri: image }] }, params: { size: "2K", api_key: "must-not-forward" } })).toEqual({ model: "account-selected-model", prompt: "A quiet morning", stream: false, response_format: "url", image, size: "2K" });
  });
  it("passes an ending-frame JPEG to Seedream as an actual image, not a prompt", () => {
    const jpeg = "data:image/jpeg;base64,/9j/2Q==";
    const result = buildMediaProviderRequest("seedream-image", { ...variables, inputs: { reference: [{ kind: "image", uri: jpeg }] } });
    expect(result.image).toBe(jpeg);
  });
  it("keeps the decoded Wan start frame and the optional end frame in distinct roles", () => {
    const jpeg = "data:image/jpeg;base64,/9j/2Q==";
    const asset = {kind: "image", uri: jpeg};
    const inputs = {image: [asset], connectedImages: [asset]};
    expect(buildMediaProviderRequest("wan27-i2v", {...variables,inputs,params:{last_frame_url:image}})).toMatchObject({
      input: {media: [{type:"first_frame",url:jpeg},{type:"last_frame",url:image}]}
    });
    expect(()=>buildMediaProviderRequest("wan27-i2v",{...variables,inputs,params:{last_frame_url:'https://127.0.0.1/last'}})).toThrow();
    expect(()=>buildMediaProviderRequest("wan27-i2v",{...variables,inputs,params:{image_mode:'first_last_frame'}})).toThrow(/尾帧/);
    expect(()=>buildMediaProviderRequest("wan27-t2v",{...variables,inputs})).toThrow();
    for(const adapter of ["wan27-t2v","minimax-h3","minimax-hailuo"] as const)
      expect(()=>buildMediaProviderRequest(adapter,{...variables,params:{last_frame_url:image}})).toThrow(/尾帧/);
  });
  it("builds H3 V2 and validates version-specific options", () => {
    expect(buildMediaProviderRequest("minimax-h3", { ...variables, params: { resolution: "768P", first_frame_url: image } })).toMatchObject({ model: "account-selected-model", duration: 5, resolution: "768P", content: [{ type: "text" }, { role: "first_frame" }] });
    expect(() => buildMediaProviderRequest("minimax-h3", { ...variables, modelId: "MiniMax-H3-Max", params: { resolution: "2K" } })).toThrow("H3-Max");
    expect(() => buildMediaProviderRequest("minimax-h3", { ...variables, params: { resolution: "720p" } })).toThrow("resolution");
  });
  it("builds URL-based TTS with explicit voice and no image invocation", () => {
    expect(buildMediaProviderRequest("minimax-tts", { ...variables, params: { voice_id: "account-voice", speed: 1.2 } })).toEqual({ model: "account-selected-model", text: "A quiet morning", stream: false, output_format: "url", voice_setting: { voice_id: "account-voice", speed: 1.2 }, audio_setting: { format: "mp3" } });
    expect(() => buildMediaProviderRequest("minimax-tts", variables)).toThrow("Voice ID");
  });
  it("uses Wan 2.7 media instead of the legacy img_url protocol", () => {
    expect(buildMediaProviderRequest("wan27-t2v", variables)).toEqual({ model: "account-selected-model", input: { prompt: "A quiet morning" }, parameters: { duration: 5 } });
    expect(buildMediaProviderRequest("wan27-i2v", { ...variables, params: { first_frame_url: image, resolution: "720p" } })).toEqual({ model: "account-selected-model", input: { prompt: "A quiet morning", media: [{ type: "first_frame", url: image }] }, parameters: { duration: 5, resolution: "720P" } });
    expect(() => buildMediaProviderRequest("wan27-i2v", variables)).toThrow("exactly one");
    expect(() => buildMediaProviderRequest("wan27-t2v", { ...variables, params: { first_frame_url: image } })).toThrow("image-to-video");
  });
  it.each(["seedream-image", "minimax-h3", "wan27-i2v"] as const)("rejects private references for %s", adapter => {
    expect(() => buildMediaProviderRequest(adapter, { ...variables, params: { first_frame_url: "https://127.0.0.1/frame.png" } })).toThrow();
  });
  it.each([
    ["minimax-h3", { task_id: "task-1" }, { status: "running" }, { status: "succeeded", content: { url: "https://cdn.example/video.mp4" } }, "/v2/query/video_generation/task-1"],
    ["wan27-t2v", { output: { task_id: "task-1", task_status: "PENDING" } }, { output: { task_status: "RUNNING" } }, { output: { task_status: "SUCCEEDED", video_url: "https://cdn.example/video.mp4" } }, "/api/v1/tasks/task-1"],
    ["wan27-i2v", { output: { task_id: "task-1", task_status: "PENDING" } }, { output: { task_status: "RUNNING" } }, { output: { task_status: "SUCCEEDED", video_url: "https://cdn.example/video.mp4" } }, "/api/v1/tasks/task-1"]
  ])("submits %s once and polls until output is ready", async (id, submitted, running, succeeded, path) => {
    const { project, node, provider } = fixture(String(id), id === "wan27-i2v" ? { first_frame_url: image } : {});
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json(submitted)).mockResolvedValueOnce(json(running)).mockResolvedValueOnce(json(succeeded));
    const jobs = runner(fetchImpl);
    let job = await jobs.submit(project, node, provider);
    expect(job.remoteTaskId).toBe("task-1");
    job = await jobs.poll(job, provider);
    expect(job.status).toBe("running");
    job = await jobs.poll(job, provider);
    expect(job).toMatchObject({ status: "succeeded", outputs: [{ uri: "https://cdn.example/video.mp4" }] });
    expect(fetchImpl.mock.calls.map(call => call[1]?.method)).toEqual(["POST", "GET", "GET"]);
    expect(String(fetchImpl.mock.calls[1][0])).toContain(path);
    if (String(id).startsWith("wan")) expect(new Headers(fetchImpl.mock.calls[0][1]?.headers).get("X-DashScope-Async")).toBe("enable");
  });
  it.each([0, 1001])("honors numeric TTS business status %s even with an output URL", async code => {
    const { project, node, provider } = fixture("minimax-tts", { voice_id: "account-voice" });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ base_resp: { status_code: code }, data: { audio: "https://cdn.example/speech.mp3" } }));
    const job = await runner(fetchImpl).submit(project, node, provider);
    expect(job.status).toBe(code === 0 ? "succeeded" : "failed");
    expect(job.outputs).toHaveLength(code === 0 ? 1 : 0);
  });
  it("resolves an upstream generated image into Seedream input", async () => {
    const { project, node, provider } = fixture("seedream");
    project.assetIndex.frame = { id: "frame", name: "Frame", kind: "image", uri: image, provenance: { source: "generated", parentAssetIds: [] }, createdAt: now };
    project.graph.nodes = [{ ...node, id: "source", status: "succeeded", outputAssetIds: ["frame"] }, node];
    project.graph.edges = [{ id: "edge", sourceNodeId: "source", sourcePortId: "image", targetNodeId: "node", targetPortId: "image" }];
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ data: [{ url: "https://cdn.example/output.png" }] }));
    const job = await runner(fetchImpl).submit(project, node, provider);
    expect(job.status).toBe("succeeded");
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).image).toBe(image);
  });
  it.each(["seedream", "minimax-h3", "minimax-tts", "wan27-t2v", "wan27-i2v"])("never auto-resubmits %s after an ambiguous 524", async id => {
    const { project, node, provider } = fixture(id, { ...(id === "minimax-tts" ? { voice_id: "voice" } : {}), ...(id === "wan27-i2v" ? { first_frame_url: image } : {}) });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({}, 524));
    const jobs = runner(fetchImpl);
    const job = await jobs.submit(project, node, provider);
    expect(job).toMatchObject({ status: "paused", pauseReason: "submission_outcome_unknown" });
    await jobs.resume(job, project, node, provider);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
