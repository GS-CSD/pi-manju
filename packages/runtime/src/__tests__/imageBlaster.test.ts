import { describe, it, expect, vi } from "vitest";
import { createEmptyVideoProject, planImageBlaster, executeImageBlasterStep } from "../videoStudio/browser";

function fixture() {
  const project = createEmptyVideoProject({ id: "p", title: "Room", prompt: "Room", createdAt: "2026-01-01", initialRevisionId: "r" });
  project.assetIndex.image = { id: "image", kind: "image", name: "Room", uri: "local://room.png", createdAt: project.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  const input = { projectId: "p", sourceAssetId: "image", environmentPrompt: "Room" };
  return { project, input };
}

describe("Image Blaster integration", () => {
  it("plans only the currently supported World Labs world generation step", () => {
    const { project, input } = fixture();
    expect(planImageBlaster(project, input).steps).toEqual([expect.objectContaining({ id: "world", kind: "world", provider: "worldlabs", model: "marble-1.1", dependsOn: [] })]);
    expect(project.graph.nodes).toHaveLength(0);
  });
  it("rejects mismatched projects, missing images, duplicate objects and retired mesh/audio plans", () => {
    const { project, input } = fixture();
    expect(() => planImageBlaster(project, { ...input, projectId: "other" })).toThrow("mismatch");
    expect(() => planImageBlaster(project, { ...input, sourceAssetId: "missing" })).toThrow("image asset");
    expect(() => planImageBlaster(project, { ...input, objects: [{ id: "same", prompt: "A" }, { id: "same", prompt: "B" }] })).toThrow("Duplicate");
    expect(() => planImageBlaster(project, { ...input, objects: [{ id: "chair", prompt: "Chair" }] })).toThrow(/removed/);
    expect(() => planImageBlaster(project, { ...input, ambientPrompt: "Room tone" })).toThrow(/removed/);
  });
  it("requires approval for the one supported step and never generates after rejection", async () => {
    const { project, input } = fixture();
    const plan = planImageBlaster(project, input);
    const host = { approve: vi.fn(async () => false), generate: vi.fn(async () => []) };
    await expect(executeImageBlasterStep(plan, "world", [], host)).rejects.toThrow("approval");
    expect(host.approve).toHaveBeenCalledOnce(); expect(host.generate).not.toHaveBeenCalled();
  });
  it("isolates approval mutations and validates returned artifact formats", async () => {
    const { project, input } = fixture();
    const plan = planImageBlaster(project, input);
    const generate = vi.fn(async (_request: { step: { prompt: string } }) => [{ stepId: "world", format: "mp3" as const, localPath: "/world.mp3" }]);
    await expect(executeImageBlasterStep(plan, "world", [], { approve: async request => { request.step.prompt = "tampered"; return true; }, generate })).rejects.toThrow("Invalid");
    expect(generate).toHaveBeenCalledOnce(); expect(generate.mock.calls[0]?.[0].step.prompt).toBe("Room");
    expect(plan.steps[0].prompt).toBe("Room");
  });
});
