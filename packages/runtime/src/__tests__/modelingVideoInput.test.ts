import { describe, expect, it } from "vitest";
import { buildSeedanceRequest } from "../videoStudio/seedance";
import { buildMediaProviderRequest } from "../videoStudio/mediaProviders";
import { createEmptyVideoProject } from "../videoStudio/model";
import { resolveCanvasAgentInputs } from "../videoStudio/nodeAgents";
const variables = { modelId: "doubao-seedance-2-0", prompt: "Preserve orbit motion", params: {}, inputs: { video: [{ kind: "video", uri: "https://media.example.com/reference.mp4", mimeType: "video/mp4" }] } };
describe("MP4 reference handoff", () => {
  it("sends video_url/reference_video, not image_url or PNG", () => {
    const body = buildSeedanceRequest(variables); expect(body.content).toContainEqual({ type: "video_url", video_url: { url: "https://media.example.com/reference.mp4" }, role: "reference_video" }); expect(JSON.stringify(body)).not.toContain("image_url");
  });
  it("refuses unsupported models and local/private videos before provider submission", () => {
    expect(() => buildSeedanceRequest({ ...variables, modelId: "doubao-seedance-1-5" })).toThrow(/Seedance2/);
    expect(() => buildSeedanceRequest({ ...variables, inputs: { video: [{ kind: "video", uri: "file:///local/reference.mp4" }] } })).toThrow(/授权上传/);
    expect(() => buildSeedanceRequest({ ...variables, params: { reference_video_url: "https://127.0.0.1/reference.mp4" } })).toThrow(/授权上传/);
    expect(() => buildMediaProviderRequest("minimax-h3", variables)).toThrow(/不能静默忽略/);
    expect(() => buildMediaProviderRequest("wan27-i2v", variables)).toThrow(/不能静默忽略/);
  });
  it("accepts an explicitly supplied public URL for the bound local modeling asset", () => {
    const body = buildSeedanceRequest({ ...variables, inputs: { video: [{ kind: "video", uri: "file:///local/reference.mp4", mimeType: "video/mp4" }] }, params: { reference_video_url: "https://media.example.com/uploaded.mp4" } }); expect(body.content).toContainEqual({ type: "video_url", video_url: { url: "https://media.example.com/uploaded.mp4" }, role: "reference_video" });
  });
  it("connects modeling video output to the video model's video input", () => {
    const p = createEmptyVideoProject({ id: "p", title: "Test", prompt: "Test", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
    const base = { capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: "required" as const, status: "succeeded" as const };
    p.graph.nodes = [{ ...base, id: "model", title: "Model", capabilityId: "blender.video", outputAssetIds: ["ref"] }, { ...base, id: "video", title: "Video", capabilityId: "video.generate", outputAssetIds: [], status: "draft" }];
    p.assetIndex.ref = { id: "ref", kind: "video", name: "Reference MP4", uri: "https://media.example.com/reference.mp4", mimeType: "video/mp4", createdAt: p.createdAt, provenance: { source: "generated", nodeId: "model", parentAssetIds: [] } };
    p.graph.edges = [{ id: "e", sourceNodeId: "model", sourcePortId: "video", targetNodeId: "video", targetPortId: "video" }];
    expect(resolveCanvasAgentInputs(p, "video").video).toHaveLength(1);
  });
});
