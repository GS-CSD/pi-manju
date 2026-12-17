import { describe, expect, it } from "vitest";
import type { CapabilityDefinition, StudioNode } from "../videoStudio/model";
import { createEmptyVideoProject } from "../videoStudio/model";
import {
  capabilityKey,
  collectDescendantNodeIds,
  invalidateNodePath,
  validateStudioGraph
} from "../videoStudio/graph";

const imageCapability: CapabilityDefinition = {
  id: "image.generate", version: "1", title: "Generate image",
  inputPorts: [], outputPorts: [{ id: "image", assetKinds: ["image"] }],
  permissions: ["model.image"], risk: "medium"
};
const videoCapability: CapabilityDefinition = {
  id: "video.generate", version: "1", title: "Generate video",
  inputPorts: [{ id: "image", assetKinds: ["image"], required: true }],
  outputPorts: [{ id: "video", assetKinds: ["video"] }],
  permissions: ["model.video"], risk: "medium"
};
const montageCapability: CapabilityDefinition = {
  id: "video.montage", version: "1", title: "Create montage",
  inputPorts: [{ id: "images", assetKinds: ["image"], required: true, multiple: true }],
  outputPorts: [{ id: "video", assetKinds: ["video"] }],
  permissions: ["model.video"], risk: "medium"
};
const capabilities = new Map([
  [capabilityKey(imageCapability.id, imageCapability.version), imageCapability],
  [capabilityKey(videoCapability.id, videoCapability.version), videoCapability],
  [capabilityKey(montageCapability.id, montageCapability.version), montageCapability]
]);

function node(id: string, capabilityId: string): StudioNode {
  return {
    id,
    capabilityId,
    capabilityVersion: "1",
    title: id,
    position: { x: 0, y: 0 },
    inputs: {},
    params: {},
    approval: "approved",
    status: "succeeded",
    outputAssetIds: [`asset_${id}`]
  };
}

describe("video studio graph", () => {
  it("accepts a local media prompt but does not waive required image inputs", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Graph", prompt: "Graph", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const local = new Map(capabilities);
    local.set(capabilityKey("image.generate", "1"), { ...imageCapability, inputPorts: [{ id: "prompt", assetKinds: ["text"], required: true }] });
    const image = node("image", "image.generate"); image.params.prompt = "Live-action portrait";
    project.graph.nodes = [image];
    expect(validateStudioGraph(project, local).ok).toBe(true);
    image.params.prompt = " ";
    expect(validateStudioGraph(project, local).errors).toContain("Node image is missing required input prompt.");
    image.params.prompt = "Live-action portrait";
    const video = node("video", "video.generate"); video.params.prompt = "Camera movement";
    project.graph.nodes.push(video);
    expect(validateStudioGraph(project, local).errors).toContain("Node video is missing required input image.");
  });
  it("accepts a typed acyclic image-to-video edge", () => {
    const project = createEmptyVideoProject({
      id: "p", title: "Graph", prompt: "Graph", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0"
    });
    project.graph.nodes = [node("image", "image.generate"), node("video", "video.generate")];
    project.graph.edges = [{ id: "e1", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" }];
    expect(validateStudioGraph(project, capabilities)).toEqual({ ok: true, errors: [] });
  });

  it("counts edges connected to a required multiple-input port", () => {
    const project = createEmptyVideoProject({
      id: "p", title: "Graph", prompt: "Graph", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0"
    });
    project.graph.nodes = [
      node("image_a", "image.generate"),
      node("image_b", "image.generate"),
      node("montage", "video.montage")
    ];
    project.graph.edges = [
      { id: "e1", sourceNodeId: "image_a", sourcePortId: "image", targetNodeId: "montage", targetPortId: "images" },
      { id: "e2", sourceNodeId: "image_b", sourcePortId: "image", targetNodeId: "montage", targetPortId: "images" }
    ];

    expect(validateStudioGraph(project, capabilities)).toEqual({ ok: true, errors: [] });
  });

  it("rejects direct asset bindings with the wrong media type", () => {
    const project = createEmptyVideoProject({
      id: "p", title: "Graph", prompt: "Graph", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0"
    });
    project.assetIndex.audio = {
      id: "audio", kind: "audio", name: "Audio", uri: "assets/audio.wav",
      provenance: { source: "upload", parentAssetIds: [] }, createdAt: "2026-07-10T00:00:00.000Z"
    };
    const videoNode = node("video", "video.generate");
    videoNode.inputs.image = [{ kind: "asset", assetId: "audio" }];
    project.graph.nodes = [videoNode];
    expect(validateStudioGraph(project, capabilities).errors).toContain(
      "Node video input image cannot accept audio asset audio."
    );
  });

  it("rejects cycles and incompatible ports", () => {
    const project = createEmptyVideoProject({
      id: "p", title: "Graph", prompt: "Graph", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0"
    });
    project.graph.nodes = [node("a", "video.generate"), node("b", "video.generate")];
    project.graph.edges = [
      { id: "e1", sourceNodeId: "a", sourcePortId: "video", targetNodeId: "b", targetPortId: "image" },
      { id: "e2", sourceNodeId: "b", sourcePortId: "video", targetNodeId: "a", targetPortId: "image" }
    ];
    const result = validateStudioGraph(project, capabilities);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("Execution graph contains a cycle.");
    expect(result.errors).toContain("Edge e1 connects incompatible asset kinds.");
  });

  it("rejects unknown capabilities, missing ports, and duplicate single inputs", () => {
    const project = createEmptyVideoProject({
      id: "p", title: "Graph", prompt: "Graph", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0"
    });
    project.graph.nodes = [
      node("image_a", "image.generate"),
      node("image_b", "image.generate"),
      node("video", "video.generate"),
      node("unknown", "unknown.generate")
    ];
    project.graph.edges = [
      { id: "e1", sourceNodeId: "image_a", sourcePortId: "missing", targetNodeId: "video", targetPortId: "image" },
      { id: "e2", sourceNodeId: "image_a", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" },
      { id: "e3", sourceNodeId: "image_b", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" }
    ];

    const errors = validateStudioGraph(project, capabilities).errors;
    expect(errors).toContain("Node unknown references unknown capability unknown.generate@1.");
    expect(errors).toContain("Edge e1 references missing output port missing.");
    expect(errors).toContain("Input port video:image accepts only one connection or binding.");
  });

  it("finds descendants and marks only the affected path stale", () => {
    const project = createEmptyVideoProject({
      id: "p", title: "Graph", prompt: "Graph", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0"
    });
    project.graph.nodes = [node("image", "image.generate"), node("video", "video.generate"), node("other", "image.generate")];
    project.graph.edges = [{ id: "e1", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" }];

    expect(collectDescendantNodeIds(project.graph, ["image"])).toEqual(new Set(["video"]));
    const next = invalidateNodePath(project, ["image"]);
    expect(next.graph.nodes.map(item => [item.id, item.status])).toEqual([
      ["image", "stale"], ["video", "stale"], ["other", "succeeded"]
    ]);
  });
});
