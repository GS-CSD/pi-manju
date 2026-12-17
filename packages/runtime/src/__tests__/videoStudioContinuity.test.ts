import { describe, expect, it } from "vitest";
import { buildShotContinuityRepairOperations, continuityParams, continuityPrompt, previousShotVideoNode, readShotContinuity, validateShotContinuity } from "../videoStudio/continuity";
import { createEmptyVideoProject, type StudioNode } from "../videoStudio/model";

function node(id: string, sequence: number, extra: Record<string, unknown> = {}): StudioNode {
  return { id, title: id, capabilityId: "video.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: { prompt: id, continuity: { shotId: id, sequence, relation: sequence === 1 ? "opening" : "continuation", characterAssetIds: ["character-main"], sceneAssetIds: ["scene-room"], ...extra } }, approval: "approved", status: "draft", outputAssetIds: [] };
}

describe("shot continuity", () => {
  it("finds the explicit previous shot and builds a stable prompt", () => {
    const project = createEmptyVideoProject({ id: "p", title: "p", prompt: "p", createdAt: "2026-11-13T00:00:00.000Z", initialRevisionId: "r" });
    const first = node("first", 1), second = node("second", 2, { prevShotId: "first", continuityPrompt: "手部动作接上" });
    project.graph.nodes = [first, second];
    expect(previousShotVideoNode(project, second)?.id).toBe("first");
    expect(continuityPrompt(second)).toContain("手部动作接上");
  });

  it("preserves continuity fields while changing a single relation", () => {
    const current = node("second", 2);
    const params = continuityParams(current, { relation: "match", previousShotOutFrame: "https://cdn.example/out.jpg" });
    const parsed = readShotContinuity({ ...current, params });
    expect(parsed).toMatchObject({ shotId: "second", sequence: 2, relation: "match", previousShotOutFrame: "https://cdn.example/out.jpg", characterAssetIds: ["character-main"] });
  });

  it("rejects a continuation whose previous shot edge and IDs disagree", () => {
    const project = createEmptyVideoProject({ id: "p", title: "p", prompt: "p", createdAt: "2026-11-13T00:00:00.000Z", initialRevisionId: "r" });
    project.graph.nodes = [node("first", 1), node("second", 2, { prevShotId: "first" })];
    expect(validateShotContinuity(project)).toContain("镜头 second 缺少上一镜视频参考连线。");
    project.graph.edges.push({ id: "wrong", sourceNodeId: "first", sourcePortId: "video", targetNodeId: "second", targetPortId: "video" });
    expect(validateShotContinuity(project)).toEqual([]);
  });

  it("repairs shot ordering and inserts missing video reference edges", () => {
    const project = createEmptyVideoProject({ id: "p", title: "p", prompt: "p", createdAt: "2026-11-13T00:00:00.000Z", initialRevisionId: "r" });
    const first = node("first", 1), second = node("second", 2), third = node("third", 3);
    second.params = { prompt: "second" };
    project.graph.nodes = [third, first, second];
    const operations = buildShotContinuityRepairOperations(project);
    expect(operations.filter(item => item.type === "connectPorts")).toHaveLength(2);
    expect(operations.filter(item => item.type === "setNodeParams")).toHaveLength(3);
    expect(operations.find(item => item.type === "setNodeParams" && item.nodeId === "second")).toMatchObject({ params: { continuity: { sequence: 2, prevShotId: "first", nextShotId: "third" } } });
  });
});
