// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createPiStudioTools } from "../agent/pi/tools";
function fixture() {
  const project = createEmptyVideoProject({ id: "project", title: "Test", prompt: "Test", initialRevisionId: "rev", createdAt: "2026-01-01T00:00:00Z" });
  project.graph.nodes.push({ id: "node", title: "Image", capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: {}, status: "draft", approval: "approved", outputAssetIds: [] });
  const job = { id: "job", projectId: "project", nodeId: "node" };
  const execution = { getJob: vi.fn().mockResolvedValue(job), cancelJob: vi.fn().mockResolvedValue({ ...job, status: "cancelled" }), pollJob: vi.fn().mockResolvedValue(job), submitNode: vi.fn().mockResolvedValue(job), resumeNode: vi.fn().mockResolvedValue(job), startWorkflow: vi.fn().mockResolvedValue({ id: "workflow", projectId: "project" }), startAutonomousNode: vi.fn().mockResolvedValue({ id: "autonomous", projectId: "project" }) };
  const providers = { listProviderConnections: vi.fn().mockResolvedValue([{ id: "provider" }]), listModels: vi.fn().mockResolvedValue([]), discoverModels: vi.fn().mockResolvedValue([]) };
  const services = { projects: { get: vi.fn().mockResolvedValue({ project }) }, execution, providers, blender: {} } as unknown as Parameters<typeof createPiStudioTools>[0];
  const tools = createPiStudioTools(services);
  const context = { requestId: "request", project, signal: new AbortController().signal };
  async function run(name: string, input: Record<string, string>) {
    const pending = tools.execute(name, input, context);
    const item = tools.approvals.list("project")[0];
    expect(item).toBeDefined(); tools.approvals.resolve({ id: item.id, projectId: "project", baseRevision: "rev", decision: "approve" });
    return pending;
  }
  return { project, job, execution, providers, tools, context, run };
}
describe("Pi real Studio execution adapters", () => {
  it("returns safe field-level issues for malformed tool arguments", async () => {
    const f = fixture();
    const result = await f.tools.execute("studio_node_get", { nodeId: 42 as unknown as string }, f.context);
    expect(result).toMatchObject({ status: "failed", code: "tool_input_invalid", issues: [expect.objectContaining({ path: "nodeId", code: "invalid_type" })] });
    expect(f.tools.audit().at(0)).toMatchObject({ tool: "studio_node_get", status: "failed", failureCode: "tool_input_invalid" });
  });
  it("calls actual task cancel/poll and node submit/resume services only after approval", async () => {
    const f = fixture();
    expect(await f.run("studio_job_cancel", { id: "job" })).toMatchObject({ status: "completed" });
    expect(await f.run("studio_job_poll", { id: "job" })).toMatchObject({ status: "completed" });
    expect(await f.run("studio_node_submit", { nodeId: "node" })).toMatchObject({ status: "completed" });
    expect(await f.run("studio_node_resume", { nodeId: "node", jobId: "job" })).toMatchObject({ status: "completed" });
    expect(f.execution.cancelJob).toHaveBeenCalledWith("job");
    expect(f.execution.submitNode).toHaveBeenCalledWith(f.project, "node", undefined, true);
    expect(f.execution.resumeNode).toHaveBeenCalledWith("job", f.project, "node");
    expect(f.tools.audit().find(row => row.tool === "studio_node_submit")?.execution).toEqual({ kind: "job", id: "job", projectId: "project", baseRevision: "rev", nodeId: "node" });
  });
  it("cannot execute another project's job even with an approved call", async () => {
    const f = fixture(); f.execution.getJob.mockResolvedValue({ ...f.job, projectId: "other" });
    expect(await f.run("studio_job_cancel", { id: "job" })).toMatchObject({ status: "failed" });
    expect(f.execution.cancelJob).not.toHaveBeenCalled();
  });
  it("does not bypass node approval or persisted revision checks", async () => {
    const f = fixture(); f.project.graph.nodes[0].approval = "required";
    expect(await f.run("studio_node_submit", { nodeId: "node" })).toMatchObject({ status: "failed" });
    expect(f.execution.submitNode).not.toHaveBeenCalled();
    f.project.graph.nodes[0].approval = "approved";
    const stored = structuredClone(f.project); stored.headRevision = "new";
    const g = createPiStudioTools({ projects: { get: async () => ({ project: stored }) }, execution: f.execution } as unknown as Parameters<typeof createPiStudioTools>[0]);
    const pending = g.execute("studio_node_submit", { nodeId: "node" }, f.context);
    const item = g.approvals.list("project")[0]; g.approvals.resolve({ id: item.id, projectId: "project", baseRevision: "rev", decision: "approve" });
    expect(await pending).toMatchObject({ status: "failed" }); expect(f.execution.submitNode).not.toHaveBeenCalled();
  });
  it("exposes assets and timeline without exposing asset URLs", async () => {
    const f = fixture();
    f.project.assetIndex.image = { id: "image", kind: "image", name: "Photo", uri: "https://private.example/secret", provenance: { source: "generated", parentAssetIds: [] }, createdAt: "2026-01-01T00:00:00Z" };
    const result = await f.tools.execute("studio_assets_list", {}, f.context);
    expect(JSON.stringify(result)).toContain("Photo"); expect(JSON.stringify(result)).not.toContain("private.example");
    expect(await f.tools.execute("studio_timeline_get", {}, f.context)).toMatchObject({ status: "completed" });
  });

  it("discovers the actual model catalog only after approval and rejects unknown connections", async () => {
    const f = fixture();
    expect(f.tools.list().find(tool => tool.name === "studio_models_discover")?.availability).toBe("approval_ready");
    expect(await f.run("studio_models_discover", { connectionId: "provider" })).toMatchObject({ status: "completed" });
    expect(f.providers.discoverModels).toHaveBeenCalledWith("provider");
    expect(await f.run("studio_models_discover", { connectionId: "missing" })).toMatchObject({ status: "failed" });
    expect(f.providers.discoverModels).toHaveBeenCalledTimes(1);
  });

  it("preflights and starts exactly the approved workflow node scope", async () => {
    const f = fixture();
    f.project.graph.nodes[0].providerBinding = { connectionId: "provider", modelId: "image", operationId: "image.generate" };
    f.project.graph.nodes[0].params.prompt = "image prompt";
    expect(await f.tools.execute("studio_workflow_plan", {}, f.context)).toMatchObject({ status: "completed", result: { executeNodeIds: ["node"], blockers: [] } });
    expect(await f.run("studio_workflow_start", { nodeIdsJson: '["node"]' })).toMatchObject({ status: "completed" });
    expect(f.execution.startWorkflow).toHaveBeenCalledWith({ project: f.project, approvedNodeIds: ["node"] });
    expect(f.tools.audit().find(row => row.tool === "studio_workflow_start")?.execution).toEqual({ kind: "workflow", id: "workflow", projectId: "project", baseRevision: "rev" });
    for (const nodeIdsJson of ['["other"]', '["node","node"]', '["node","other"]']) {
      expect(await f.run("studio_workflow_start", { nodeIdsJson })).toMatchObject({ status: "failed" });
    }
    expect(f.execution.startWorkflow).toHaveBeenCalledTimes(1);
  });

  it("starts a budgeted autonomous node with a host-owned project and approval", async () => {
    const f = fixture();
    const config = { nodeId: "node", goal: "生成参考图", controller: { connectionId: "provider", modelId: "text" }, modelIds: ["image"],
      policy: { maxRounds: 1, maxToolCalls: 1, maxTokens: 32768, maxDurationMs: 60000, maxCostMicros: 100, controllerCallCostMicros: 1, generationCostMicros: 1 } };
    expect(await f.run("studio_autonomous_start", { configJson: JSON.stringify(config) })).toMatchObject({ status: "completed" });
    expect(f.execution.startAutonomousNode).toHaveBeenCalledWith({ ...config, project: f.project, approved: true });
    expect(await f.run("studio_autonomous_start", { configJson: JSON.stringify({ ...config, project: { id: "other" } }) })).toMatchObject({ status: "failed" });
    expect(f.execution.startAutonomousNode).toHaveBeenCalledTimes(1);
  });

  it("lists every registered node and editing contract while keeping browser actions explicit", async () => {
    const f = fixture();
    const result = await f.tools.execute("studio_capabilities", {}, f.context);
    expect(result).toMatchObject({ status: "completed", result: { editing: { tool: "studio_canvas_draft", reviewRequired: true, contracts: { setCaption: {}, setClipDissolve: {}, setClipMotion: {} } }, pageActions: expect.arrayContaining([expect.objectContaining({ action: "export" }), expect.objectContaining({ action: "import" })]) } });
    expect(JSON.stringify(result)).toContain("model.generate");
    expect(JSON.stringify(result)).not.toContain("studio_learning");
  });
});
