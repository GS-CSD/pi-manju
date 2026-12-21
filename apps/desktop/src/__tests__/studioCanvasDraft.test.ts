// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createEmptyVideoProject, type DiscoveredModel, type ProjectOperation, type StudioNode } from "@jarvis/runtime/videoStudio/browser";
import { buildStudioCanvasDraft } from "../canvas/drafts/studioCanvasDraft";
import { createWebSceneReview } from "../canvas/drafts/webSceneReview";
import { PiToolValidationError } from "../agent/tools/errors";

function fixture(initialRequest = "调整当前制作流程") {
  const project = createEmptyVideoProject({ id: "p", title: "Test", prompt: "Test", initialRevisionId: "rev", createdAt: "2026-11-14T00:00:00Z" });
  const node: StudioNode = { id: "node", title: "Video", capabilityId: "video.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: { prompt: "original" }, status: "draft", approval: "required", outputAssetIds: [] };
  project.graph.nodes.push(node);
  const request = initialRequest;
  const proposal = (operations: ProjectOperation[]) => JSON.stringify({ baseRevision: project.headRevision, summary: "编辑草案", affectedNodeIds: [node.id], missingInputs: [], operations: [
    { type: "setBrief", sourceRequest: request, brief: { ...project.brief, objective: request, constraints: [], acceptanceCriteria: [], characterCards: [], sceneCards: [] } }, ...operations
  ] });
  return { project, node, request, proposal };
}

describe("host-validated canvas and timeline drafts", () => {
  it("captures a validated canvas draft in the original review flow without editing the project", () => {
    const f = fixture(), before = structuredClone(f.project);
    const result = buildStudioCanvasDraft(f.project, f.request, f.proposal([{ type: "setNodeParams", nodeId: "node", params: { prompt: "new" } }, { type: "setRenderSettings", settings: { width: 1080, height: 1920 } }]), []);
    const review = createWebSceneReview(f.project, f.request);
    review.capture("studio_canvas_draft", { status: "completed", result });
    expect(JSON.parse(review.text()!).operations).toHaveLength(3);
    expect(f.project).toEqual(before);
  });

  it("requires a compatible confirmed model operation and preserves explicit bindings", () => {
    const f = fixture();
    const model: DiscoveredModel = { connectionId: "provider", remoteId: "video-model", displayName: "Video", rawMetadata: {}, discoveredAt: f.project.updatedAt,
      capabilities: [{ id: "video.generate", operationId: "generate", verified: true, status: "confirmed", source: "manual" }] };
    const proposal = f.proposal([{ type: "bindProvider", nodeId: "node", binding: { connectionId: "provider", modelId: "video-model", operationId: "generate" } }]);
    expect(buildStudioCanvasDraft(f.project, f.request, proposal, [model]).reviewOnly).toBe(true);
    for (const candidates of [[], [{ ...model, capabilities: [{ ...model.capabilities[0], verified: false }] }], [{ ...model, capabilities: [{ ...model.capabilities[0], id: "audio.tts" as const }] }]]) {
      expect(() => buildStudioCanvasDraft(f.project, f.request, proposal, candidates)).toThrow(/模型绑定未通过校验/);
    }
  });

  it("rejects edits that invalidate an unresolved downstream task", () => {
    const f = fixture();
    f.project.graph.nodes.push({ ...f.node, id: "downstream", jobId: "old-job", status: "paused" });
    f.project.graph.edges.push({ id: "edge", sourceNodeId: "node", sourcePortId: "video", targetNodeId: "downstream", targetPortId: "video" });
    expect(() => buildStudioCanvasDraft(f.project, f.request, f.proposal([{ type: "setNodeParams", nodeId: "node", params: { prompt: "new" } }]), [])).toThrow(/original node job/);
  });

  it("rejects invalid browser scenes and wrong requests or revisions", () => {
    const f = fixture();
    const proposal = f.proposal([{ type: "setNodeParams", nodeId: "node", params: {} }]);
    expect(() => buildStudioCanvasDraft(f.project, "different request", proposal, [])).toThrow();
    expect(() => buildStudioCanvasDraft({ ...f.project, headRevision: "new" }, f.request, proposal, [])).toThrow();
    f.node.capabilityId = "model.generate";
    expect(() => buildStudioCanvasDraft(f.project, f.request, f.proposal([{ type: "setNodeParams", nodeId: "node", params: { modelingPlan: { version: 1, objects: [{ shape: "invented" }] } } }]), [])).toThrow();
  });

  it("reports the exact proposal field when a planner adds a root sourceRequest", () => {
    const f = fixture();
    const invalid = JSON.parse(f.proposal([])) as Record<string, unknown>;
    invalid.sourceRequest = f.request;
    try {
      buildStudioCanvasDraft(f.project, f.request, JSON.stringify(invalid), []);
      throw new Error("expected proposal validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(PiToolValidationError);
      expect(error).toMatchObject({ code: "canvas_proposal_invalid" });
      expect((error as PiToolValidationError).issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: "$", code: "unrecognized_keys" })
      ]));
      expect((error as PiToolValidationError).issues[0].message).toContain("sourceRequest");
    }
  });

  it("rejects an empty model.generate plan before it reaches review", () => {
    const f = fixture(); f.node.capabilityId = "model.generate";
    expect(() => buildStudioCanvasDraft(f.project, f.request, f.proposal([{ type: "setNodeParams", nodeId: "node", params: { modelingPlan: { version: 1, objects: [] } } }]), [])).toThrow(/没有可见对象/);
  });

  it("validates timeline editing against locked tracks and known clips", () => {
    const f = fixture();
    expect(() => buildStudioCanvasDraft(f.project, f.request, f.proposal([{ type: "moveClip", clipId: "missing", trackId: "unknown", startSeconds: 0 }]), [])).toThrow();
    const track = { id: "track", kind: "video" as const, title: "Video", exclusive: true, locked: false };
    f.project.timeline.tracks.push(track);
    const valid = f.proposal([{ type: "setTrackState", trackId: track.id, state: { muted: true } }]);
    expect(buildStudioCanvasDraft(f.project, f.request, valid, []).reviewOnly).toBe(true);
    track.locked = true;
    expect(() => buildStudioCanvasDraft(f.project, f.request, f.proposal([{ type: "removeTrack", trackId: track.id }]), [])).toThrow();
  });

  it("prepares trimming and picture fades for an existing video without fabricating media", () => {
    const f = fixture();
    f.project.assetIndex.video = { id: "video", name: "Existing video", kind: "video", uri: "https://example.com/video.mp4", durationSeconds: 5, createdAt: f.project.updatedAt, provenance: { source: "url", parentAssetIds: [] } };
    const draft = buildStudioCanvasDraft(f.project, f.request, f.proposal([
      { type: "addTrack", track: { id: "video-track", title: "画面", kind: "video", exclusive: true } },
      { type: "addClip", clip: { id: "clip", assetId: "video", trackId: "video-track", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 5 } },
      { type: "trimClip", clipId: "clip", sourceInSeconds: 1, sourceOutSeconds: 4 },
      { type: "setClipVisualFades", clipId: "clip", fadeInSeconds: 0.5, fadeOutSeconds: 0.5 }
    ]), []);
    expect(draft.proposal.operations).toHaveLength(5);
    expect(f.project.timeline.clips).toHaveLength(0);
    expect(() => buildStudioCanvasDraft(f.project, f.request, f.proposal([{ type: "upsertAsset", asset: f.project.assetIndex.video }]), [])).toThrow(/existing asset IDs/);
  });

});

it('keeps conflicting identities, unknown fields and unauthorized status out of review',()=>{
  const f=fixture();
  for(const extra of [{agentId:'wrong'},{agentId:'copy',unknown:true},{agentId:'copy',approval:'approved'}]){
    const raw=JSON.parse(f.proposal([{type:'addNode',node:{...f.node,id:'copy'}}]));
    Object.assign(raw.operations[1].node,extra);
    expect(()=>buildStudioCanvasDraft(f.project,f.request,JSON.stringify(raw),[])).toThrow(PiToolValidationError);
  }
});

it('allows a blank goal update but never erases a previous scene or accepts an invalid placeholder',()=>{
  const f=fixture();
  f.node.capabilityId='model.generate';
  const submit=(params:StudioNode['params'])=>buildStudioCanvasDraft(f.project,f.request,
    f.proposal([{type:'setNodeParams',nodeId:f.node.id,params}]),[]);
  expect(submit({sourceRequest:'机甲起飞，全景跟拍'}).reviewOnly).toBe(true);
  const invalid=(params:StudioNode['params'],path:string)=>{
    try {submit(params);throw Error('invalid scene accepted');}
    catch(error){expect(error).toMatchObject({code:'scene_plan_invalid',issues:expect.arrayContaining([expect.objectContaining({path:'operations.1.params.'+path})])});}
  };
  invalid({sourceRequest:' '},'sourceRequest');
  invalid({modelingPlan:null},'modelingPlan');
  invalid({modelingPlan:{}},'modelingPlan.version');
  invalid({modelingPlan:{version:4}},'modelingPlan.version');
  const plan={version:2,kind:'blender-program',title:'Scene',script:'import bpy'};
  invalid({modelingPlan:{...plan,fps:60}},'modelingPlan.fps');
  f.node.params.modelingPlan=plan;
  invalid({prompt:'覆盖'},'modelingPlan');
  expect(f.node.params.modelingPlan).toEqual(plan);
});
