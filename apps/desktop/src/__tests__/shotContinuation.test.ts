import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createOpenAiCompatibleProviderManifest, createSeedanceProviderManifest, PROVIDER_CONNECTION_SCHEMA_VERSION } from "@jarvis/runtime/videoStudio/providerHub";
import { createVideoStudioJobRunner } from "@jarvis/runtime/videoStudio/jobs";
import { createMemoryVideoStudioProviderStore } from "../videoStudioService";
import { createMemorySecretStore } from "../videoStudioSecrets";
import { applyProjectPatch, createEmptyVideoProject, createVideoStudioCapabilityRegistry, type StudioNode, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { compileShotContinuation, createShotContinuationService, getShotContinuationContext, type ShotContinuationRequest } from "../shotContinuation";

const at = "2026-11-16T00:00:00.000Z";
const storedFrame = { uri: "file:///private/.jarvis-video-studio-preview/outputs/continuation/ending_ab/ending_frame.jpg", checksum: "b".repeat(64) };
const frame = "data:image/jpeg;base64,/9j/2Q==";
function node(id: string, capabilityId: string, params: StudioNode["params"], status: StudioNode["status"] = "draft", outputAssetIds: string[] = []): StudioNode {
  return { id, title: id, capabilityId, capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params, approval: "required", status, outputAssetIds };
}
function fixture(): VideoProject {
  const project = createEmptyVideoProject({ id: "continuation", title: "Rain letter", prompt: "Story", createdAt: at, initialRevisionId: "r1" });
  const script = "场景：雨巷。\n她把信交给旧友，转身离开。\n旧友握紧信封，雨停了。";
  project.graph.nodes = [
    node("brief", "brief.input", { prompt: "短片" }),
    node("script", "script.write", { prompt: script }),
    node("storyboard", "storyboard.plan", { prompt: "既定分镜", scriptAnalysis: { scenes: [], characters: [], continuityIssues: [] } }),
    node("current", "video.generate", { prompt: "她在雨巷递信", scriptEvidence: { sourceNodeId: "script", sourceHash: "a".repeat(64), lineStart: 2, lineEnd: 2, quote: "她把信交给旧友" }, continuity: { shotId: "shot01", sequence: 1, relation: "opening", characterAssetIds: [], sceneAssetIds: [], nextShotId: "shot02" } }, "succeeded", ["video1"]),
    node("next-image", "image.generate", { prompt: "old image" }),
    node("next-video", "video.generate", { prompt: "old video", duration: 5, scriptEvidence: { sourceNodeId: "script", sourceHash: "a".repeat(64), lineStart: 3, lineEnd: 3, quote: "旧友握紧信封" }, continuity: { shotId: "shot02", sequence: 2, prevShotId: "shot01", relation: "continuation", characterAssetIds: [], sceneAssetIds: [] } })
  ];
  project.assetIndex.video1 = { id: "video1", name: "shot01.mp4", kind: "video", uri: "/api/jarvis/studio-media/p/job/shot01.mp4", mimeType: "video/mp4", durationSeconds: 5, createdAt: at, provenance: { source: "generated", nodeId: "current", parentAssetIds: [] } };
  project.graph.edges = [
    { id: "e1", sourceNodeId: "brief", sourcePortId: "brief", targetNodeId: "script", targetPortId: "brief" },
    { id: "e2", sourceNodeId: "brief", sourcePortId: "brief", targetNodeId: "storyboard", targetPortId: "brief" },
    { id: "e3", sourceNodeId: "script", sourcePortId: "script", targetNodeId: "storyboard", targetPortId: "script" },
    { id: "e4", sourceNodeId: "storyboard", sourcePortId: "storyboard", targetNodeId: "next-image", targetPortId: "prompt" },
    { id: "e5", sourceNodeId: "next-image", sourcePortId: "image", targetNodeId: "next-video", targetPortId: "image" },
    { id: "e6", sourceNodeId: "current", sourcePortId: "video", targetNodeId: "next-video", targetPortId: "video" }
  ];
  const sourceHash = createHash("sha256").update(script).digest("hex");
  for (const shot of project.graph.nodes.filter(item => item.capabilityId === "video.generate")) {
    shot.params.scriptEvidence = { ...(shot.params.scriptEvidence as object), sourceHash };
  }
  return project;
}
const draft = { observedFrame: "她转身离开，旧友仍在画面中握着信封。", alignment: "consistent" as const, title: "雨停后的信", script: "旧友握紧信封，雨停了。", imagePrompt: "承接尾帧，旧友留在雨巷，手里握着信封。", videoPrompt: "镜头留在旧友身上，雨势渐止。", dialogue: "", continuityNotes: "旧友与信封位置承接上一镜，雨巷光线自然转亮。", questions: [], lineStart: 3, lineEnd: 3, quote: "旧友握紧信封，雨停了。" };

describe("frame-guided next-shot continuation", () => {
  it("makes one visual planning call, stores the frame locally, and never submits generation", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "shot-continuation-"));
    try {
      const manifest = createOpenAiCompatibleProviderManifest(); const secrets = createMemorySecretStore();
      const secretRef = await secrets.set("private-test-key", "vision");
      const providers = createMemoryVideoStudioProviderStore({ version: 1, manifests: [manifest], connections: [{ schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
        id: "vision", name: "Vision", baseUrl: "https://vision.example/v1", secretRef, manifestId: manifest.id, approvedOrigins: ["https://vision.example"], allowPrivateNetwork: false,
        fixedHeaders: {}, fixedQuery: {}, discoveryMode: "remote" }], models: [{ connectionId: "vision", remoteId: "deepseek-flash", displayName: "Vision", rawMetadata: {}, discoveredAt: at,
        capabilities: [{ id: "chat.completions", verified: true, source: "manual" }] }] });
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(draft) } }], usage: { total_tokens: 40 } }), { headers: { "content-type": "application/json" } }));
      const service = createShotContinuationService({ providers, secrets, fetchImpl, outputDirectory: root });
      const project = fixture(); const context = getShotContinuationContext({ project, nodeId: "current" });
      const request: ShotContinuationRequest = { project, nodeId: "current", sourceAssetId: "video1", sourceHash: context.sourceHash, lineStart: 3, lineEnd: 3,
        connectionId: "vision", modelId: "deepseek-flash", confirmedImageInput: true, frame: { dataUrl: frame, seconds: 4.99, durationSeconds: 5 } };
      const before = JSON.stringify(project); const reply = await service(request);
      expect(fetchImpl).toHaveBeenCalledTimes(1); expect(String(fetchImpl.mock.calls[0][0])).toBe("https://vision.example/v1/chat/completions");
      const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
      expect(body.messages[1].content.filter((part: { type: string }) => part.type === "image_url")).toHaveLength(1);
      expect(JSON.stringify(body)).not.toContain("private-test-key"); expect(JSON.stringify(body)).not.toContain("/api/jarvis/studio-media");
      const frameOperation = reply.proposal.operations.find(operation => operation.type === "upsertAsset")!;
      if (frameOperation.type !== "upsertAsset") throw new Error("Missing frame");
      expect(frameOperation.asset.uri).toMatch(/^file:/);
      expect((await readFile(fileURLToPath(frameOperation.asset.uri))).toString("base64")).toBe("/9j/2Q==");
      expect(JSON.stringify(project)).toBe(before);
      await expect(service({ ...request, frame: { ...request.frame, seconds: 1 } })).rejects.toThrow(/真实采样帧/);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("locates the following source lines from the existing shot evidence", () => {
    const project = fixture(); const context = getShotContinuationContext({ project, nodeId: "current" });
    expect(context).toMatchObject({ scriptNodeId: "script", currentEvidence: { lineStart: 2, lineEnd: 2 }, nextLineStart: 3, nextLineEnd: 3, nextNodeId: "next-video", imageNodeId: "next-image" });
  });
  it("drafts only content operations and preserves every existing node and edge", async () => {
    const project = fixture(); const context = getShotContinuationContext({ project, nodeId: "current" });
    const request: ShotContinuationRequest = { project, nodeId: "current", scriptNodeId: "script", sourceAssetId: "video1", sourceHash: context.sourceHash,
      lineStart: 3, lineEnd: 3, connectionId: "vision", modelId: "vision-model", confirmedImageInput: true, frame: { dataUrl: frame, seconds: 4.99, durationSeconds: 5 } };
    const proposal = compileShotContinuation(project, context, request, draft, storedFrame);
    expect(proposal.operations.map(operation => operation.type)).toEqual(["upsertAsset", "setNodeInput", "setNodeParams", "setNodeParams"]);
    expect(proposal.operations.some(operation => ["addNode", "removeNode", "moveNode", "connectPorts", "disconnectPorts"].includes(operation.type))).toBe(false);
    const result = applyProjectPatch(project, proposal, createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: "r2", now: at }).project;
    expect(result.graph.nodes.map(item => item.id)).toEqual(project.graph.nodes.map(item => item.id));
    expect(result.graph.edges).toEqual(project.graph.edges);
    expect(result.graph.nodes.find(item => item.id === "current")?.status).toBe("succeeded");
    expect(result.graph.nodes.find(item => item.id === "next-video")?.params).toMatchObject({ shotScript: draft.script, prompt: draft.videoPrompt, scriptEvidence: { sourceHash: context.sourceHash, lineStart: 3, lineEnd: 3 } });
    expect(result.graph.nodes.find(item => item.id === "next-image")?.inputs.reference).toContainEqual({ kind: "asset", assetId: expect.stringMatching(/^shot_end_/) });
    expect(proposal.missingInputs?.join(" ")).toContain("不生成图片或视频");
    const image = result.graph.nodes.find(item => item.id === "next-image")!; image.status = "succeeded"; image.outputAssetIds = ["next-image-output"];
    result.assetIndex["next-image-output"] = { id: "next-image-output", name: "Next image", kind: "image", uri: "https://cdn.example/next.png", createdAt: at, provenance: { source: "generated", nodeId: image.id, parentAssetIds: [] } };
    const next = result.graph.nodes.find(item => item.id === "next-video")!; next.approval = "approved";
    next.providerBinding = { connectionId: "ark", modelId: "doubao-seedance-2-0", operationId: "video.generate" };
    const manifest = createSeedanceProviderManifest();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ id: "video-task" }), { headers: { "content-type": "application/json" } }));
    const runner = createVideoStudioJobRunner({ fetchImpl, saveJob: async () => {}, resolveSecret: async () => "test" });
    await runner.submit(result, next, { manifest,
      connection: { schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION, id: "ark", name: "Ark", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", manifestId: manifest.id,
        approvedOrigins: ["https://ark.cn-beijing.volces.com"], allowPrivateNetwork: false, fixedHeaders: {}, fixedQuery: {}, discoveryMode: "remote", secretRef: "secret:test" },
      model: { connectionId: "ark", remoteId: "doubao-seedance-2-0", displayName: "Seedance", rawMetadata: {}, discoveredAt: at, capabilities: [{ id: "video.generate", verified: true, source: "manual", operationId: "video.generate" }] } });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const body = String(fetchImpl.mock.calls[0][1]?.body);
    expect(body).toContain("https://cdn.example/next.png");
    expect(body).not.toContain("video_url");
    expect(result.graph.edges).toEqual(project.graph.edges);
  });
  it("blocks changed source evidence, extra invented dialogue, and non-draft next shots", () => {
    const project = fixture(); const context = getShotContinuationContext({ project, nodeId: "current" });
    const request: ShotContinuationRequest = { project, nodeId: "current", scriptNodeId: "script", sourceAssetId: "video1", sourceHash: context.sourceHash,
      lineStart: 3, lineEnd: 3, connectionId: "vision", modelId: "vision-model", confirmedImageInput: true, frame: { dataUrl: frame, seconds: 4.99, durationSeconds: 5 } };
    expect(() => compileShotContinuation(project, context, { ...request, sourceHash: "0".repeat(64) }, draft, storedFrame)).toThrow(/原剧本已变化/);
    expect(() => compileShotContinuation(project, context, request, { ...draft, dialogue: "她说：我走了" }, storedFrame)).toThrow(/对白不在原文范围内/);
    const finished = structuredClone(project); const next = finished.graph.nodes.find(item => item.id === "next-video")!; next.status = "succeeded"; next.outputAssetIds = ["already-generated"];
    expect(() => getShotContinuationContext({ project: finished, nodeId: "current" })).toThrow(/已有生成结果/);
  });
  it("requires an existing next shot and a real, version-matched script", () => {
    const project = fixture(); project.graph.nodes = project.graph.nodes.filter(item => item.id !== "next-video"); project.graph.edges = project.graph.edges.filter(edge => edge.targetNodeId !== "next-video");
    expect(() => getShotContinuationContext({ project, nodeId: "current" })).toThrow(/建立唯一的下一镜节点/);
    const changed = fixture(); (changed.graph.nodes.find(item => item.id === "script")!.params.prompt as string) += "\n新增一句";
    expect(() => getShotContinuationContext({ project: changed, nodeId: "current" })).toThrow(/版本已变化/);
  });
});
