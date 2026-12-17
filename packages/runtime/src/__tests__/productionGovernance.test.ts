import { describe, expect, it } from "vitest";
import { addProductProductionPipeline, assertProductionNodeAllowed, createEmptyVideoProject, enableProduction, parseVideoProject, planCanvasWorkflow, productionDeliveryPreflight, productionGates, productionStageSnapshot, reviewProductionStage, type VideoProject } from "../videoStudio/browser";
const NOW = "2026-01-01T00:00:00.000Z";
function project(): VideoProject {
  return createEmptyVideoProject({ id: "production", title: "Product", prompt: "A product advertisement", createdAt: NOW, initialRevisionId: "initial" });
}
function pipeline() {
  const p = addProductProductionPipeline(project(), "product");
  p.budget.limitCents = 100;
  p.graph.nodes.find(node => node.id === "product_script")!.params.prompt = "Show the product hero";
  p.graph.nodes.find(node => node.id === "product_storyboard")!.params.prompt = "One slow camera shot";
  p.graph.nodes.find(node => node.id === "product_video")!.providerBinding = { connectionId: "provider", modelId: "video-model" };
  p.production!.estimates.product_video = 50;
  return p;
}
function approvePlanning(p: VideoProject): VideoProject {
  for (const stage of ["brief", "script", "storyboard"] as const) p = reviewProductionStage(p, stage, "approved", NOW);
  return p;
}
function withAssets() {
  let p = approvePlanning(pipeline());
  for (const [suffix, kind] of [["blender", "image"], ["video", "video"]] as const) {
    const node = p.graph.nodes.find(item => item.id === `product_${suffix}`)!;
    node.status = "succeeded"; node.outputAssetIds = [suffix];
    p.assetIndex[suffix] = { id: suffix, kind, name: suffix, uri: `https://example.com/${suffix}.${kind === "image" ? "png" : "mp4"}`, createdAt: NOW, provenance: { source: "generated", nodeId: node.id, parentAssetIds: [] } };
  }
  p.timeline.tracks = [{ id: "picture", kind: "video", title: "Picture", exclusive: true }];
  p.timeline.clips = [{ id: "shot", trackId: "picture", assetId: "video", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 5 }];
  return reviewProductionStage(p, "assets", "approved", NOW);
}
describe("staged production governance", () => {
  it("keeps unmanaged projects backwards compatible", () => {
    const p = project();
    expect(() => assertProductionNodeAllowed(p, "anything")).not.toThrow();
    expect(productionDeliveryPreflight(p).ok).toBe(true);
    expect(() => parseVideoProject(p)).not.toThrow();
  });
  it("appends a valid product pipeline without replacing existing content or granting approvals", () => {
    const p = project(); p.graph.nodes.push({ id: "existing", capabilityId: "brief.input", capabilityVersion: "1", title: "Existing", inputs: {}, params: {}, position: { x: 10, y: 10 }, approval: "required", status: "draft", outputAssetIds: [] });
    const next = addProductProductionPipeline(p, "product");
    expect(p.graph.nodes).toHaveLength(1);
    expect(next.graph.nodes).toHaveLength(6);
    expect(next.graph.nodes.every(node => node.approval === "required")).toBe(true);
    expect(next.graph.edges).toContainEqual(expect.objectContaining({ sourceNodeId: "product_blender", sourcePortId: "video", targetNodeId: "product_video", targetPortId: "video" }));
    expect(next.production?.reviews).toEqual([]);
    expect(() => parseVideoProject(next)).not.toThrow();
    expect(() => addProductProductionPipeline(next, "product")).toThrow();
  });
  it("requires explicit estimates and blocks an over-budget quote", () => {
    const p = pipeline(); delete p.production!.estimates.product_video;
    expect(() => reviewProductionStage(p, "brief", "approved", NOW)).toThrow("缺少");
    p.production!.estimates.product_video = 101;
    expect(() => reviewProductionStage(p, "brief", "approved", NOW)).toThrow("超过");
    p.production!.estimates.product_video = 0;
    expect(() => reviewProductionStage(p, "brief", "approved", NOW)).not.toThrow();
  });
  it("cannot approve missing artifacts or skip a predecessor gate", () => {
    const p = pipeline();
    expect(() => reviewProductionStage(p, "storyboard", "approved", NOW)).toThrow("先批准");
    p.graph.nodes.find(node => node.id === "product_script")!.params.prompt = "";
    expect(() => reviewProductionStage(reviewProductionStage(p, "brief", "approved", NOW), "script", "approved", NOW)).toThrow("最新产物");
  });
  it("enforces gates independently of a node approval flag", () => {
    let p = pipeline(); p.graph.nodes.find(node => node.id === "product_video")!.approval = "approved";
    expect(() => assertProductionNodeAllowed(p, "product_video")).toThrow("生产看板");
    p = approvePlanning(p);
    expect(() => assertProductionNodeAllowed(p, "product_video")).not.toThrow();
    expect(() => assertProductionNodeAllowed(p, "product_blender")).not.toThrow();
  });
  it("invalidates approvals and descendants when content, quote or provider changes", () => {
    const approved = approvePlanning(pipeline());
    expect(productionGates(approved).slice(0, 3).every(gate => gate.approved)).toBe(true);
    const changedScript = structuredClone(approved); changedScript.graph.nodes[1].params.prompt = "Different script";
    expect(productionGates(changedScript)[1].approved).toBe(false);
    expect(productionGates(changedScript)[2].approved).toBe(false);
    const changedQuote = structuredClone(approved); changedQuote.production!.estimates.product_video = 60;
    expect(productionGates(changedQuote)[0].approved).toBe(false);
    const changedProvider = structuredClone(approved); changedProvider.graph.nodes[4].providerBinding!.modelId = "different";
    expect(productionGates(changedProvider)[0].approved).toBe(false);
  });
  it("retains rejection history and does not recover an old approval by reverting data", () => {
    let p = approvePlanning(pipeline()); p = reviewProductionStage(p, "script", "rejected", NOW, "Rewrite this");
    expect(productionGates(p)[1].approved).toBe(false);
    expect(productionGates(p)[2].approved).toBe(false);
    expect(p.production!.reviews).toHaveLength(4);
    expect(p.production!.reviews[3].note).toBe("Rewrite this");
    expect(() => assertProductionNodeAllowed(p, "product_video")).toThrow();
  });
  it("has deterministic snapshots unaffected by viewport movement or review logs", () => {
    const p = pipeline(); const original = productionStageSnapshot(p, "brief");
    p.graph.viewport.x = 300; p.headRevision = "new-revision";
    expect(productionStageSnapshot(p, "brief")).toBe(original);
    expect(productionStageSnapshot(reviewProductionStage(p, "brief", "approved", NOW), "brief")).toBe(original);
  });
  it("blocks slideshow delivery, timeline gaps and unreviewed replacement assets", () => {
    const p = withAssets(); expect(productionDeliveryPreflight(p)).toMatchObject({ ok: true, videoCoverage: 1 });
    const still = structuredClone(p); still.timeline.clips[0].assetId = "blender";
    expect(productionDeliveryPreflight(still).issues.join()).toContain("静态图片");
    const gap = structuredClone(p); gap.timeline.clips[0].startSeconds = 1;
    expect(productionDeliveryPreflight(gap).issues.join()).toContain("间隙");
    const changed = structuredClone(p); changed.assetIndex.video.uri = "https://example.com/new.mp4";
    expect(productionDeliveryPreflight(changed).issues.join()).toContain("素材联系表");
  });
  it("does not count covered lower-layer video as visible video", () => {
    const p = withAssets(); p.timeline.tracks.push({ id: "overlay", kind: "video", title: "Overlay", exclusive: true });
    p.timeline.clips.push({ id: "still", trackId: "overlay", assetId: "blender", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 5 });
    expect(productionDeliveryPreflight(p).videoCoverage).toBe(0);
  });
  it("changes the delivery promise only through an explicit configuration change and reapproval", () => {
    let p = withAssets(); p.timeline.clips[0].assetId = "blender";
    p.production!.motionRequired = false;
    expect(productionDeliveryPreflight(p).ok).toBe(false);
    p = approvePlanning(p); p = reviewProductionStage(p, "assets", "approved", NOW);
    expect(productionDeliveryPreflight(p).ok).toBe(true);
  });
  it("uses newly reviewed manual text rather than stale generated text", () => {
    let p = reviewProductionStage(pipeline(), "brief", "approved", NOW);
    const script = p.graph.nodes[1]; script.status = "stale"; script.outputAssetIds = ["old-script"];
    p.assetIndex["old-script"] = { id: "old-script", kind: "text", name: "Old", text: "Old script", uri: "https://example.com/old.txt", createdAt: NOW, provenance: { source: "generated", parentAssetIds: [] } };
    p = reviewProductionStage(p, "script", "approved", NOW);
    expect(p.graph.nodes[1].status).toBe("draft");
    expect(p.graph.nodes[1].outputAssetIds).toEqual([]);
    expect(productionGates(p)[1].approved).toBe(true);
  });
  it("does not approve a generated script that has no readable text", () => {
    let p = pipeline(); p.graph.nodes[1].providerBinding = { connectionId: "provider", modelId: "text-model" }; p.production!.estimates.product_script = 0;
    p = reviewProductionStage(p, "brief", "approved", NOW);
    p.graph.nodes[1].status = "succeeded"; p.graph.nodes[1].outputAssetIds = ["empty"];
    p.assetIndex.empty = { id: "empty", kind: "document", name: "Unknown", uri: "https://example.com/document", createdAt: NOW, provenance: { source: "generated", parentAssetIds: [] } };
    expect(() => reviewProductionStage(p, "script", "approved", NOW)).toThrow("最新产物");
  });
  it("prevents a full workflow from running past unapproved planning stages", () => {
    const p = pipeline();
    expect(planCanvasWorkflow(p).blockers.join()).toContain("生产看板");
    const managed = enableProduction(project()); expect(() => parseVideoProject(managed)).not.toThrow();
  });
});
