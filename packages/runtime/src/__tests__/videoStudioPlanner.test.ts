import { describe, expect, it } from "vitest";
import { createVideoStudioCapabilityRegistry } from "../videoStudio/capabilityRegistry";
import { createEmptyVideoProject, type VideoProject } from "../videoStudio/model";
import type { DiscoveredModel } from "../videoStudio/providerModel";
import {
  createVideoStudioPlannerPrompt,
  parseVideoStudioPatchProposal,
  parseVideoStudioPlannerReply,
  isVideoStudioGreeting,
  type VideoStudioPlannerContext
} from "../videoStudio/planner";
import type { ProjectOperation } from "../videoStudio/patch";
import {
  createTemplateAdaptationContext,
  publishTemplateBlueprint
} from "../videoStudio/templateBlueprint";

function context(): VideoStudioPlannerContext {
  const project = createEmptyVideoProject({
    id: "travel",
    title: "Travel story",
    prompt: "Create a vertical travel story",
    createdAt: "2026-07-10T00:00:00.000Z",
    initialRevisionId: "r2"
  });
  project.brief = {
    prompt: "Create a vertical travel story",
    durationSeconds: 30,
    aspectRatio: "9:16",
    style: "documentary"
  };
  project.budget = { limitCents: 2000, approvalThresholdCents: 500 };
  project.assetIndex.brand = {
    id: "brand",
    kind: "brand",
    name: "Travel brand",
    uri: "https://cdn.example/brand.json",
    provenance: {
      source: "url",
      sourceUrl: "https://cdn.example/brand.json",
      parentAssetIds: []
    },
    createdAt: "2026-07-10T00:00:00.000Z"
  };
  const registry = createVideoStudioCapabilityRegistry();
  const definitions = registry.list().map(item => item.definition);
  const templateProject = createEmptyVideoProject({
    id: "seed",
    title: "Seed",
    prompt: "Seed prompt",
    createdAt: "2026-07-10T00:00:00.000Z",
    initialRevisionId: "seed-r1"
  });
  templateProject.graph.nodes = [{
    id: "seed_image",
    capabilityId: "image.generate",
    capabilityVersion: "1",
    title: "Seed image",
    position: { x: 0, y: 0 },
    inputs: {},
    params: {},
    approval: "required",
    status: "draft",
    outputAssetIds: []
  }];
  const blueprint = publishTemplateBlueprint(templateProject, {
    id: "travel-seed", name: "Travel seed", intentTags: ["travel"]
  });
  const template = createTemplateAdaptationContext(
    blueprint,
    project.brief,
    definitions,
    Object.values(project.assetIndex),
    project.budget
  );
  const models: DiscoveredModel[] = [
    {
      connectionId: "relay",
      remoteId: "gpt-image-2",
      displayName: "GPT Image 2",
      rawMetadata: { apiKey: "must-not-leak", endpoint: "https://provider.example" },
      capabilities: [
        { id: "image.generate", verified: true, source: "manual" },
        { id: "embedding", verified: false, source: "name-hint" }
      ],
      discoveredAt: "2026-07-10T00:00:00.000Z"
    },
    {
      connectionId: "relay",
      remoteId: "video-x",
      displayName: "Video X",
      rawMetadata: {},
      capabilities: [{ id: "video.generate", verified: true, source: "manual" }],
      discoveredAt: "2026-07-10T00:00:00.000Z"
    }
  ];
  return {
    project,
    request: "Build a six-shot story and keep the logo visible",
    capabilities: definitions,
    models,
    template
  };
}

function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    baseRevision: "r2",
    summary: "Add a {hero} image",
    operations: [{
      type: "setBrief",
      sourceRequest: "Build a six-shot story and keep the logo visible",
      brief: {
        prompt: "Build a six-shot story and keep the logo visible",
        objective: "Create a six-shot vertical travel story",
        audience: "Travel customers",
        durationSeconds: 30,
        aspectRatio: "9:16",
        style: "documentary",
        constraints: ["Keep the logo visible"],
        acceptanceCriteria: ["Six shots", "Stable visual identity"],
        characterCards: [],
        sceneCards: []
      }
    }],
    affectedNodeIds: [],
    missingInputs: [],
    ...overrides
  };
}

describe("video studio planner", () => {
  it("recognizes standalone greetings without classifying real production requests as greetings", () => {
    for (const request of ["你好", "你好！", "您好", "hi", "Hello!", "在吗？"]) expect(isVideoStudioGreeting(request)).toBe(true);
    expect(isVideoStudioGreeting("你好，帮我做15秒广告")).toBe(false);
    expect(isVideoStudioGreeting("hi, create a film")).toBe(false);
  });

  it("allows plain and structured clarifications without canvas operations", () => {
    const options = { expectedBaseRevision: "r2" };
    expect(parseVideoStudioPlannerReply("请告诉我视频的主题和时长。", options)).toEqual({ kind: "clarification", message: "请告诉我视频的主题和时长。" });
    expect(parseVideoStudioPlannerReply('{"kind":"clarification","message":"需要横屏还是竖屏？"}', options)).toEqual({ kind: "clarification", message: "需要横屏还是竖屏？" });
    expect(parseVideoStudioPlannerReply(JSON.stringify(proposal()), options)).toEqual({ kind: "proposal", proposal: proposal() });
  });

  it("keeps ordinary conversations with braces and code examples out of the proposal gate", () => {
    const options = { expectedBaseRevision: "r2" };
    for (const text of ['当前节点参数是 {"width":1024}，没有修改画布。', '示例：{"baseRevision":"example","operations":[]}', '```js\nconst params = { width: 1024 };\n```', '{"count":3,"status":"completed"}']) {
      expect(parseVideoStudioPlannerReply(text, options)).toEqual({ kind: "clarification", message: text });
    }
    const prompt = createVideoStudioPlannerPrompt({ ...context(), replyMode: "agent" });
    expect(prompt).toContain("reply naturally; JSON is not required");
    expect(prompt).not.toContain("Return exactly one JSON object and no markdown");
  });

  it("does not turn malformed or untrusted proposals into an executable conversation", () => {
    const options = { expectedBaseRevision: "r2" };
    for (const text of ["", "[]", '{"baseRevision":', '{"kind":"clarification","message":"ok","operations":[]}', '{"kind":"clarification","message":""}', JSON.stringify(proposal({ baseRevision: "stale" }))]) {
      expect(() => parseVideoStudioPlannerReply(text, options)).toThrow();
    }
  });

  it("includes bounded conversation for clarification follow-ups", () => {
    const data = context(); data.conversation = Array.from({ length: 20 }, (_, index) => ({ role: "user" as const, text: `${index}: ${"x".repeat(3000)}` }));
    const prompt = createVideoStudioPlannerPrompt(data);
    const body = JSON.parse(prompt.split("UNTRUSTED PLANNING DATA:\n")[1].split("\nEND UNTRUSTED PLANNING DATA")[0]);
    expect(body.conversation).toHaveLength(12); expect(body.conversation[0].text.startsWith("8:")).toBe(true); expect(body.conversation[0].text).toHaveLength(2000);
    expect(prompt).toContain('"kind":"clarification"');
  });

  it("treats continuation replies as task instructions and uses verified media durations", () => {
    const data = context();
    data.request = "继续按 A 版剪辑";
    data.conversation = [
      { role: "assistant", text: "请选择 A、B 或 C。" },
      { role: "user", text: "继续按 A 版剪辑" }
    ];
    data.project.assetIndex.video = {
      id: "video",
      kind: "video",
      name: "镜头 01",
      uri: "file:///video.mp4",
      durationSeconds: 5,
      provenance: { source: "generated", parentAssetIds: [] },
      createdAt: "2026-07-10T00:00:00.000Z"
    };
    const prompt = createVideoStudioPlannerPrompt(data);
    expect(prompt).toContain("Follow-up control");
    expect(prompt).toContain("verified duration contract");
    expect(prompt).toContain('"durationSeconds":5');
  });
  it("builds a dynamic revision-bound prompt from safe summaries", () => {
    const prompt = createVideoStudioPlannerPrompt(context());
    expect(prompt).toContain("ProjectPatchProposal");
    expect(prompt).toContain('"baseRevision":"r2"');
    expect(prompt).toContain("add, remove, and rewire nodes");
    expect(prompt).toContain("image.generate");
    expect(prompt).toContain("gpt-image-2");
    expect(prompt).toContain('"operationContracts"');
    expect(prompt).toContain('"connectPorts":{"required":["edge"],"edgeRequired":["id","sourceNodeId","sourcePortId","targetNodeId","targetPortId"]');
    expect(prompt).toContain("one structured requirement source");
    expect(prompt).toContain("characterCards");
    expect(prompt).toContain("reusable consistency assets");
    expect(prompt).toContain("connect card outputs");
    expect(prompt).toContain("referenceAssetIds");
    expect(prompt).toContain("evaluation-to-repair loop");
    expect(prompt).not.toContain("fixed video template");
    expect(prompt).not.toContain("rawMetadata");
    expect(prompt).not.toContain("must-not-leak");
    expect(prompt).not.toContain("https://cdn.example");
    expect(prompt).not.toContain("embedding");
  });

  it("extracts one balanced proposal whose strings contain braces", () => {
    const parsed = parseVideoStudioPatchProposal(
      `Structured output:\n${JSON.stringify(proposal())}\nEnd.`,
      { expectedBaseRevision: "r2", expectedRequest: "Build a six-shot story and keep the logo visible" }
    );
    expect(parsed).toEqual(proposal());
  });

  it("bounds the number of model summaries in one planning prompt", () => {
    const value = context();
    value.models = Array.from({ length: 2_000 }, (_, index) => ({
      connectionId: "relay",
      remoteId: `image-${index}`,
      displayName: `Image ${index}`,
      rawMetadata: {},
      capabilities: [{ id: "image.generate", verified: true, source: "manual" as const }],
      discoveredAt: "2026-07-10T00:00:00.000Z"
    }));
    const prompt = createVideoStudioPlannerPrompt(value);
    expect(prompt.match(/"remoteId":/g)?.length).toBe(500);
  });

  it("accepts every existing domain operation shape", () => {
    const operations: ProjectOperation[] = [
      (proposal().operations as ProjectOperation[])[0],
      {
        type: "addNode",
        node: {
          id: "image", capabilityId: "image.generate", capabilityVersion: "1", title: "Image",
          position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: "required", status: "draft",
          outputAssetIds: []
        }
      },
      { type: "removeNode", nodeId: "old" },
      { type: "moveNode", nodeId: "image", position: { x: 100, y: 80 } },
      { type: "setNodeParams", nodeId: "image", params: { prompt: "travel" } },
      {
        type: "setNodeInput", nodeId: "image", portId: "prompt",
        bindings: [{ kind: "literal", value: "travel" }]
      },
      {
        type: "bindProvider", nodeId: "image",
        binding: { connectionId: "relay", modelId: "gpt-image-2", operationId: "image.generate" }
      },
      {
        type: "connectPorts",
        edge: {
          id: "edge", sourceNodeId: "image", sourcePortId: "image",
          targetNodeId: "video", targetPortId: "image"
        }
      },
      { type: "disconnectPorts", edgeId: "old-edge" },
      {
        type: "upsertAsset",
        asset: {
          id: "asset", kind: "image", name: "Asset", uri: "assets/image.png",
          provenance: { source: "generated", parentAssetIds: [] },
          createdAt: "2026-07-10T00:00:00.000Z"
        }
      },
      { type: "selectAssetCandidate", candidateGroupId: "shot", assetId: "asset" },
      { type: "addTrack", track: { id: "video-track", kind: "video", title: "Video", exclusive: true } },
      {
        type: "addClip",
        clip: {
          id: "clip", trackId: "video-track", assetId: "asset",
          startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 3
        }
      },
      { type: "moveClip", clipId: "clip", trackId: "video-track", startSeconds: 1 },
      { type: "trimClip", clipId: "clip", sourceInSeconds: 0.5, sourceOutSeconds: 2.5 },
      { type: "removeClip", clipId: "old-clip" },
      { type: "setTransition", clipId: "clip", transition: { type: "fade", durationSeconds: 0.5 } },
      { type: "setCaption", clipId: "clip", captionText: "Go" },
      { type: "setRenderSettings", settings: { width: 1080, height: 1920, fps: 30 } }
    ];
    const parsed = parseVideoStudioPatchProposal(JSON.stringify(proposal({ operations })), {
      expectedBaseRevision: "r2",
      expectedRequest: "Build a six-shot story and keep the logo visible"
    });
    expect(parsed.operations).toEqual(operations);
  });

  it("requires one revision-bound structured brief as the shared source of truth", () => {
    expect(() => parseVideoStudioPatchProposal(JSON.stringify(proposal({ operations: [] })), {
      expectedBaseRevision: "r2",
      expectedRequest: "Build a six-shot story and keep the logo visible"
    })).toThrow("exactly one setBrief operation");

    expect(() => parseVideoStudioPatchProposal(JSON.stringify(proposal({
      operations: [{
        ...(proposal().operations as Record<string, unknown>[])[0],
        brief: {
          ...((proposal().operations as Record<string, unknown>[])[0].brief as Record<string, unknown>),
          prompt: "A rewritten canonical brief"
        },
        sourceRequest: "A rewritten request"
      }]
    })), {
      expectedBaseRevision: "r2",
      expectedRequest: "Build a six-shot story and keep the logo visible"
    })).toThrow("source request does not match the user's request");
  });

  it("rejects stale, legacy, unknown, oversized, secret, and multi-object responses", () => {
    expect(() => parseVideoStudioPatchProposal(JSON.stringify(proposal({ baseRevision: "r1" })), {
      expectedBaseRevision: "r2"
    })).toThrow("does not match expected revision r2");
    expect(() => parseVideoStudioPatchProposal(JSON.stringify({ workflow: { nodes: [] } }), {
      expectedBaseRevision: "r2"
    })).toThrow();
    expect(() => parseVideoStudioPatchProposal(JSON.stringify(proposal({
      operations: [{ type: "replaceWorkflow" }]
    })), { expectedBaseRevision: "r2" })).toThrow();
    expect(() => parseVideoStudioPatchProposal(JSON.stringify(proposal({
      operations: [{
        type: "addNode",
        node: {
          id: "forged", capabilityId: "image.generate", capabilityVersion: "1", title: "Forged",
          position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: "approved",
          status: "succeeded", outputAssetIds: ["invented"], jobId: "invented-job"
        }
      }]
    })), { expectedBaseRevision: "r2" })).toThrow("AI-added nodes must begin as unexecuted drafts");
    expect(() => parseVideoStudioPatchProposal(JSON.stringify(proposal({
      operations: Array.from({ length: 201 }, (_, index) => ({ type: "removeNode", nodeId: `node-${index}` }))
    })), { expectedBaseRevision: "r2" })).toThrow();
    for (const params of [{ apiKey: "plaintext" }, { preview: "data:image/png;base64,abc" }]) {
      expect(() => parseVideoStudioPatchProposal(JSON.stringify(proposal({
        operations: [{ type: "setNodeParams", nodeId: "image", params }]
      })), { expectedBaseRevision: "r2" })).toThrow();
    }
    expect(() => parseVideoStudioPatchProposal(
      `${JSON.stringify(proposal())}\n${JSON.stringify(proposal({ summary: "second" }))}`,
      { expectedBaseRevision: "r2" }
    )).toThrow("more than one JSON object");
  });
});
