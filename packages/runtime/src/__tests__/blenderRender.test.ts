import { describe, expect, it } from "vitest";
import { applyBlenderRenderResult, blenderRenderParamsSchema, createEmptyVideoProject, createVideoStudioCapabilityRegistry, parseVideoProject, planCanvasWorkflow, resolveCanvasAgentInputs, type BlenderRenderJob } from "../videoStudio/browser";

function fixture() {
  const now = "2026-01-01T00:00:00.000Z";
  const project = createEmptyVideoProject({ id: "product", title: "Product", prompt: "Product ad", createdAt: now, initialRevisionId: "rev1" });
  project.graph.nodes = [
    { id: "render", capabilityId: "blender.render", capabilityVersion: "1", title: "3D 首帧", position: { x: 0, y: 0 }, inputs: {}, params: { modelPath: "/tmp/product.glb" }, approval: "required", status: "draft", outputAssetIds: [] },
    { id: "video", capabilityId: "video.generate", capabilityVersion: "1", title: "视频", position: { x: 400, y: 0 }, inputs: {}, params: { prompt: "Slow dolly in" }, providerBinding: { connectionId: "provider", modelId: "video-model" }, approval: "required", status: "succeeded", outputAssetIds: [], lastSuccessfulHash: "old" }
  ];
  project.graph.edges = [{ id: "reference", sourceNodeId: "render", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" }];
  const job: BlenderRenderJob = { id: "blender_job", projectId: project.id, nodeId: "render", params: blenderRenderParamsSchema.parse(project.graph.nodes[0].params), createdAt: now, updatedAt: now, status: "succeeded", output: { id: "frame", kind: "image", name: "Frame", uri: "file:///tmp/outputs/product/blender_job/frame.png", mimeType: "image/png", createdAt: now, provenance: { source: "generated", nodeId: "render", parentAssetIds: [] } } };
  return { project, job };
}
describe("Blender canvas integration", () => {
  it("registers an image-producing local capability with explicit execution permission", () => {
    const definition = createVideoStudioCapabilityRegistry().get("blender.render");
    expect(definition?.permissions).toEqual(["local.blender.render"]);
    expect(definition?.outputPorts[0]).toEqual({ id: "image", assetKinds: ["image"] });
    expect(definition?.providerOperation).toBeUndefined();
  });
  it("attaches output, marks descendants stale, and passes the image to video", () => {
    const { project, job } = fixture();
    const next = applyBlenderRenderResult(project, job);
    expect(project.graph.nodes[0].outputAssetIds).toEqual([]);
    expect(next.graph.nodes[0].outputAssetIds).toEqual(["frame"]);
    expect(next.graph.nodes[1].status).toBe("stale");
    expect(next.graph.nodes[1].lastSuccessfulHash).toBeUndefined();
    expect(() => parseVideoProject(next)).not.toThrow();
    expect(resolveCanvasAgentInputs(next, "video").image[0]).toMatchObject({ kind: "image", id: "frame" });
    expect(planCanvasWorkflow(next).reusedNodeIds).toContain("render");
  });
  it("blocks unrendered and stale Blender nodes instead of submitting them to paid providers", () => {
    const { project, job } = fixture();
    expect(planCanvasWorkflow(project).blockers.join()).toContain("网页建模节点");
    const next = applyBlenderRenderResult(project, job); next.graph.nodes[0].status = "stale";
    expect(planCanvasWorkflow(next).blockers.join()).toContain("导出最新 MP4");
    expect(planCanvasWorkflow(next).reusedNodeIds).not.toContain("render");
  });
  it("does not overwrite an actively executing downstream node", () => {
    const { project, job } = fixture(); project.graph.nodes[1].status = "running";
    expect(() => applyBlenderRenderResult(project, job)).toThrow("下游节点正在执行");
    expect(project.assetIndex.frame).toBeUndefined();
  });
  it("rejects changed parameters and mismatched projects", () => {
    const { project, job } = fixture(); project.graph.nodes[0].params.azimuth = 90;
    expect(() => applyBlenderRenderResult(project, job)).toThrow("参数已修改");
    expect(() => applyBlenderRenderResult(project, { ...job, projectId: "another" })).toThrow();
  });
});
