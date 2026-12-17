import { describe, expect, it, vi } from "vitest";
import { buildSeedanceRequest, createSeedanceProviderManifest, SEEDANCE_BASE_URL } from "../videoStudio/seedance";
import { parseProviderManifest } from "../videoStudio/providerSchema";
import { createEmptyVideoProject, type StudioNode } from "../videoStudio/model";
import { createVideoStudioJobRunner, type ProviderExecutionContext } from "../videoStudio/jobs";

const now = "2026-09-07T00:00:00.000Z";
const manifest = createSeedanceProviderManifest();
const provider: ProviderExecutionContext = {
  manifest,
  connection: { schemaVersion: "jarvis.provider-connection.v1", id: "ark", name: "Ark", baseUrl: SEEDANCE_BASE_URL, manifestId: manifest.id, approvedOrigins: [new URL(SEEDANCE_BASE_URL).origin], allowPrivateNetwork: false, discoveryMode: "remote", fixedHeaders: {}, fixedQuery: {}, secretRef: "secret:ark" },
  model: { connectionId: "ark", remoteId: "doubao-seedance-test", displayName: "Test", rawMetadata: {}, discoveredAt: now, capabilities: [{ id: "video.generate", source: "manual", verified: true, operationId: "video.generate" }] }
};
const node: StudioNode = { id: "video", title: "Video", capabilityId: "video.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: { prompt: "Slow camera movement", duration: 5 }, approval: "approved", status: "draft", outputAssetIds: [], providerBinding: { connectionId: "ark", modelId: "doubao-seedance-test", operationId: "video.generate" } };
const project = createEmptyVideoProject({ id: "seedance_project", title: "Test", prompt: "Video", createdAt: now, initialRevisionId: "r1" });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Seedance API adapter", () => {
  it('accepts inline model-generated image data', () => {
    expect(buildSeedanceRequest({ modelId: 'custom-model', prompt: 'Pan', params: { first_frame_url: 'data:image/png;base64,aGVsbG8=' } }).content).toContainEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' }, role: 'first_frame' });
  });
  it("validates the preset and never pins a model ID", () => {
    expect(parseProviderManifest(manifest)).toEqual(manifest);
    expect(JSON.stringify(manifest)).not.toContain("doubao-seedance-2-");
  });
  it("builds text and first-frame content with whitelisted options", () => {
    expect(buildSeedanceRequest({ modelId: "custom-model", prompt: " Pan ", params: { duration: 5, resolution: "720p", ratio: "16:9", generate_audio: false, api_key: "never-send", first_frame_url: "https://cdn.example/frame.png" } })).toEqual({ model: "custom-model", content: [{ type: "text", text: "Pan" }, { type: "image_url", image_url: { url: "https://cdn.example/frame.png" }, role: "first_frame" }], duration: 5, resolution: "720p", ratio: "16:9", generate_audio: false });
  });
  it("supports official Seedance 2.5 first/last-frame, audio, and output controls", () => {
    const body = buildSeedanceRequest({ modelId: "doubao-seedance-2-5-260628", prompt: "A paper boat crosses the river", params: {
      first_frame_url: "https://cdn.example/first.png", last_frame_url: "https://cdn.example/last.png",
      duration: 30, resolution: "1080p", ratio: "16:9", generate_audio: true, watermark: false, output_format: "mov", omni_reference_task_type: "reference"
    } });
    expect(body).toMatchObject({ model: "doubao-seedance-2-5-260628", duration: 30, resolution: "1080p", output_format: "mov", watermark: false, generate_audio: true, omni_reference_task_type: "reference" });
    expect(body.content).toContainEqual({ type: "image_url", image_url: { url: "https://cdn.example/first.png" }, role: "first_frame" });
    expect(body.content).toContainEqual({ type: "image_url", image_url: { url: "https://cdn.example/last.png" }, role: "last_frame" });
    const multimodal = buildSeedanceRequest({ modelId: "doubao-seedance-2-5-260628", prompt: "A paper boat speaks", params: {
      first_frame_url: "https://cdn.example/first.png", reference_audio_url: "https://cdn.example/voice.wav", image_mode: "reference_image"
    } });
    expect(multimodal.content).toContainEqual({ type: "audio_url", audio_url: { url: "https://cdn.example/voice.wav" }, role: "reference_audio" });
  });
  it("enforces Seedance 2.5 edit and extend constraints before submission", () => {
    const video = { kind: "video", uri: "https://cdn.example/edit.mp4", mimeType: "video/mp4" };
    expect(buildSeedanceRequest({ modelId: "doubao-seedance-2-5-260628", prompt: "Trim the opening", params: { omni_reference_task_type: "edit", duration: -1, ratio: "adaptive" }, inputs: { video: [video] } })).toMatchObject({ duration: -1, ratio: "adaptive", omni_reference_task_type: "edit" });
    expect(() => buildSeedanceRequest({ modelId: "doubao-seedance-2-5-260628", prompt: "Trim", params: { omni_reference_task_type: "edit", ratio: "16:9" }, inputs: { video: [video] } })).toThrow(/adaptive ratio and duration -1/);
    expect(() => buildSeedanceRequest({ modelId: "doubao-seedance-2-0", prompt: "Extend", params: { omni_reference_task_type: "extend" }, inputs: { video: [video] } })).toThrow(/Seedance 2.5/);
  });
  it("uses connected image assets as references without dropping extra images", () => {
    const input = { modelId: "test", prompt: "test", params: { image_mode: "reference_image" }, inputs: { image: [{ kind: "image", uri: "https://cdn.example/a.png" }, { kind: "image", uri: "https://cdn.example/b.png" }] } };
    expect(buildSeedanceRequest(input).content).toHaveLength(3);
    expect(() => buildSeedanceRequest({ ...input, params: {} })).toThrow("首帧模式只能");
  });
  it.each(["file:///C:/frame.png", "blob:https://localhost/frame", "http://cdn.example/frame.png", "https://127.0.0.1/frame.png", "https://user:password@cdn.example/frame.png"])("rejects unusable reference %s before submitting", url => {
    expect(() => buildSeedanceRequest({ modelId: "test", prompt: "test", params: { first_frame_url: url } })).toThrow();
  });
  it("submits once, polls queued/running/succeeded and returns the video", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ id: "cgt-test" }))
      .mockResolvedValueOnce(json({ id: "cgt-test", status: "queued" }))
      .mockResolvedValueOnce(json({ id: "cgt-test", status: "running" }))
      .mockResolvedValueOnce(json({ id: "cgt-test", status: "succeeded", content: { video_url: "https://cdn.example/video.mp4" } }));
    const saveJob = vi.fn(async () => {});
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob, resolveSecret: async () => "test-secret", now: () => now });
    let job = await runner.submit(project, node, provider);
    expect(job.remoteTaskId).toBe("cgt-test");
    job = await runner.poll(job, provider);
    expect(job.status).toBe("queued");
    job = await runner.poll(job, provider);
    expect(job.status).toBe("running");
    job = await runner.poll(job, provider);
    expect(job).toMatchObject({ status: "succeeded", outputs: [{ uri: "https://cdn.example/video.mp4" }] });
    expect(fetchImpl.mock.calls.map(call => call[1]?.method)).toEqual(["POST", "GET", "GET", "GET"]);
    expect(fetchImpl.mock.calls[1][0]).toBe(`${SEEDANCE_BASE_URL}/contents/generations/tasks/cgt-test`);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toMatchObject({ model: "doubao-seedance-test", content: [{ type: "text", text: expect.stringContaining("Slow camera movement") }] });
    expect(JSON.stringify(saveJob.mock.calls)).not.toContain("test-secret");
  });
  it.each(["failed", "expired"])("maps %s to a terminal failure", async status => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id: "cgt-test" })).mockResolvedValueOnce(json({ status, error: { message: "Task expired or failed" } }));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: async () => {}, resolveSecret: async () => "test-secret" });
    const job = await runner.poll(await runner.submit(project, node, provider), provider);
    expect(job).toMatchObject({ status: "failed", error: { code: "provider_failed", retryable: false } });
  });
  it("resolves connected upstream images into the video request", async () => {
    const connected = structuredClone(project);
    connected.assetIndex.frame = { id: "frame", name: "Frame", kind: "image", uri: "https://cdn.example/frame.png", provenance: { source: "generated", parentAssetIds: [] }, createdAt: now };
    connected.graph.nodes = [{ ...node, id: "image", capabilityId: "image.generate", status: "succeeded", outputAssetIds: ["frame"] }, node];
    connected.graph.edges = [{ id: "edge", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" }];
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id: "cgt-test" }));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: async () => {}, resolveSecret: async () => "test-secret" });
    await runner.submit(connected, node, provider);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).content[1]).toEqual({ type: "image_url", image_url: { url: "https://cdn.example/frame.png" }, role: "first_frame" });
  });
  it.each([408, 500, 503, 524])("does not repeat ambiguous submission HTTP %s", async status => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({}, status));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: async () => {}, resolveSecret: async () => "test-secret" });
    const job = await runner.submit(project, node, provider);
    expect(job).toMatchObject({ status: "paused", pauseReason: "submission_outcome_unknown" });
    await runner.resume(job, project, node, provider);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
