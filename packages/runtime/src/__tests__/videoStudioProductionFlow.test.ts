import { describe, expect, it } from "vitest";
import { createEmptyVideoProject, type StudioNode } from "../videoStudio/model";
import {
  applyQualityEvaluation,
  buildStudioProductionFlow
} from "../videoStudio/productionFlow";

function node(id: string, capabilityId: string, status: StudioNode["status"] = "succeeded"): StudioNode {
  return {
    id,
    capabilityId,
    capabilityVersion: "1",
    title: id,
    position: { x: 0, y: 0 },
    inputs: {},
    params: {},
    approval: "approved",
    status,
    outputAssetIds: []
  };
}

describe("video studio production flow", () => {
  it("derives a modular production order from the graph instead of a fixed model template", () => {
    const project = createEmptyVideoProject({
      id: "comic",
      title: "AI comic",
      prompt: "Create an AI comic",
      createdAt: "2026-09-06T00:00:00.000Z",
      initialRevisionId: "r0"
    });
    project.graph.nodes = [
      node("render", "render.remote", "draft"),
      node("brief", "brief.input"),
      node("storyboard", "storyboard.plan"),
      node("image", "image.generate"),
      node("video", "video.generate"),
      node("quality", "quality.evaluate")
    ];
    project.graph.edges = [
      { id: "e1", sourceNodeId: "brief", sourcePortId: "brief", targetNodeId: "storyboard", targetPortId: "brief" },
      { id: "e2", sourceNodeId: "storyboard", sourcePortId: "storyboard", targetNodeId: "image", targetPortId: "prompt" },
      { id: "e3", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" },
      { id: "e4", sourceNodeId: "video", sourcePortId: "video", targetNodeId: "quality", targetPortId: "asset" },
      { id: "e5", sourceNodeId: "quality", sourcePortId: "report", targetNodeId: "render", targetPortId: "timeline" }
    ];

    const flow = buildStudioProductionFlow(project);

    expect(flow.nodes.map(item => item.nodeId)).toEqual([
      "brief", "storyboard", "image", "video", "quality", "render"
    ]);
    expect(flow.nodes.map(item => item.phase)).toEqual([
      "requirements", "preproduction", "visuals", "motion", "evaluation", "delivery"
    ]);
    expect(flow.nodes.some(item => item.modelId)).toBe(false);
  });

  it("marks only the evaluated repair branch and its descendants stale", () => {
    const project = createEmptyVideoProject({
      id: "comic",
      title: "AI comic",
      prompt: "Create an AI comic",
      createdAt: "2026-09-06T00:00:00.000Z",
      initialRevisionId: "r0"
    });
    const character = node("character", "character.design", "failed");
    character.jobId = "job_character_failed";
    project.graph.nodes = [
      character,
      node("scene", "scene.design"),
      node("image", "image.generate"),
      node("video", "video.generate"),
      node("quality", "quality.evaluate"),
      node("music", "audio.music")
    ];
    project.graph.edges = [
      { id: "e1", sourceNodeId: "character", sourcePortId: "card", targetNodeId: "image", targetPortId: "reference" },
      { id: "e2", sourceNodeId: "scene", sourcePortId: "card", targetNodeId: "image", targetPortId: "prompt" },
      { id: "e3", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" },
      { id: "e4", sourceNodeId: "video", sourcePortId: "video", targetNodeId: "quality", targetPortId: "asset" }
    ];

    const recovery = applyQualityEvaluation(project, {
      evaluationNodeId: "quality",
      verdict: "revise",
      issues: [{
        code: "character_drift",
        message: "The character face changes between shots.",
        repairNodeIds: ["character"]
      }]
    });

    expect(recovery.retryNodeIds).toEqual(["character", "image", "video", "quality"]);
    expect(recovery.project.graph.nodes.map(item => [item.id, item.status])).toEqual([
      ["character", "stale"],
      ["scene", "succeeded"],
      ["image", "stale"],
      ["video", "stale"],
      ["quality", "stale"],
      ["music", "succeeded"]
    ]);
    expect(recovery.project.graph.nodes[0].jobId).toBeUndefined();
  });

  it("does not mutate production state when evaluation passes", () => {
    const project = createEmptyVideoProject({
      id: "comic",
      title: "AI comic",
      prompt: "Create an AI comic",
      createdAt: "2026-09-06T00:00:00.000Z",
      initialRevisionId: "r0"
    });
    project.graph.nodes = [node("quality", "quality.evaluate")];

    const recovery = applyQualityEvaluation(project, {
      evaluationNodeId: "quality",
      verdict: "pass",
      issues: []
    });

    expect(recovery.retryNodeIds).toEqual([]);
    expect(recovery.project).toEqual(project);
    expect(recovery.project).not.toBe(project);
  });
});

it('only retries the current quality issue and stills that actually used its output',()=>{
  const p=createEmptyVideoProject({id:'q',title:'test',prompt:'test',createdAt:'2026-12-18T00:00:00Z',initialRevisionId:'r'});
  const first=node('first','image.generate'),second=node('second','image.generate');
  const third=node('third','image.generate');
  for(const [i,n] of [first,second,third].entries()){
    n.params.timedShot={boardId:'board',sequence:i+1};
    n.outputAssetIds=[n.id];
    p.assetIndex[n.id]={id:n.id,kind:'image',name:n.id,uri:'https://cdn.example/'+n.id,createdAt:p.createdAt,
      provenance:{source:'generated',nodeId:n.id,parentAssetIds:i===1?[first.id]:[]}};
  }
  p.graph.nodes=[third,second,first,node('unrelated','image.generate','stale'),node('qc','quality.evaluate')];
  const result=applyQualityEvaluation(p,{evaluationNodeId:'qc',verdict:'revise',issues:[{code:'look',message:'look',repairNodeIds:['first']}]});
  expect(result.retryNodeIds).toEqual(['first','second']);
  expect(result.project.graph.nodes[0].status).toBe('succeeded');
  expect(p.graph.nodes[1].status).toBe('succeeded');
});
