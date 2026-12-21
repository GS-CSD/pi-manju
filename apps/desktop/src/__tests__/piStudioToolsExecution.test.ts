// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createPiStudioTools } from "../agent/pi/tools";
function fixture() {
  const project = createEmptyVideoProject({ id: "project", title: "Test", prompt: "Test", initialRevisionId: "rev", createdAt: "2026-01-01T00:00:00Z" });
  project.graph.nodes.push({ id: "node", title: "Image", capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: {}, status: "draft", approval: "approved", outputAssetIds: [] });
  const job = { id: "job", projectId: "project", nodeId: "node" };
  const execution = { getJob: vi.fn().mockResolvedValue(job), listJobs: vi.fn().mockResolvedValue([]), cancelJob: vi.fn().mockResolvedValue({ ...job, status: "cancelled" }), pollJob: vi.fn().mockResolvedValue(job), submitNode: vi.fn().mockResolvedValue(job), resumeNode: vi.fn().mockResolvedValue(job), startWorkflow: vi.fn().mockResolvedValue({ id: "workflow", projectId: "project" }), startAutonomousNode: vi.fn().mockResolvedValue({ id: "autonomous", projectId: "project" }) };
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
  it("routes a Skill CLI call through the registered Studio interface", async () => {
    const f = fixture();
    const result = await f.tools.execute("studio_skill_cli", { skillId: "object-to-3d", command: "studio_3d_capabilities", argsJson: "{}" }, f.context);
    expect(result).toMatchObject({ status: "completed", result: { result: expect.objectContaining({ fullScene: expect.any(Object) }) } });
    expect(f.tools.audit().some(row => row.tool === "studio_3d_capabilities" && row.status === "completed")).toBe(true);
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

  it("exposes job progress and output availability for follow-up tasks", async () => {
    const f = fixture();
    f.execution.listJobs.mockResolvedValue([{ ...f.job, status: "succeeded", progress: 100, remoteTaskId: "remote-1", outputs: [{ uri: "file:///video.mp4" }] }]);
    const result = await f.tools.execute("studio_jobs_list", {}, f.context);
    expect(JSON.stringify(result)).toContain('"progress":100');
    expect(JSON.stringify(result)).toContain('"remoteTaskId":"remote-1"');
    expect(JSON.stringify(result)).toContain('"outputCount":1');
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
      expect(await f.tools.execute("studio_workflow_start", { nodeIdsJson }, f.context)).toMatchObject({ status: "failed", code:"workflow_not_ready" });
      expect(f.tools.approvals.list("project")).toHaveLength(0);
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

it('scopes Agent planning and execution to the same target and excludes the unrelated failed generation',async()=>{
  const f=fixture();
  const source=f.project.graph.nodes[0];
  source.providerBinding={connectionId:'provider',modelId:'image',operationId:'image.generate'};
  source.params.prompt='start';
  f.project.graph.nodes.push({...structuredClone(source),id:'end'},{...structuredClone(source),id:'old',status:'failed'});
  f.project.graph.edges.push({id:'input',sourceNodeId:'node',sourcePortId:'image',targetNodeId:'end',targetPortId:'reference'});
  const targetNodeId='end';
  expect(await f.tools.execute('studio_workflow_plan',{targetNodeId},f.context)).toMatchObject({
    status:'completed',result:{targetNodeId,executeNodeIds:['node','end'],blockers:[]}});
  for(const nodeIdsJson of ['["end"]','["node","end","old"]']){
    expect(await f.tools.execute('studio_workflow_start',{targetNodeId,nodeIdsJson},f.context)).toMatchObject({status:'failed',code:'workflow_not_ready'});
    expect(f.tools.approvals.list('project')).toHaveLength(0);
  }
  expect(f.execution.startWorkflow).not.toHaveBeenCalled();
  expect(await f.run('studio_workflow_start',{targetNodeId,nodeIdsJson:'["node","end"]'})).toMatchObject({status:'completed'});
  expect(f.execution.startWorkflow).toHaveBeenCalledWith({project:f.project,targetNodeId,approvedNodeIds:['node','end']});
  expect(f.tools.audit()[0].execution?.kind).toBe('workflow');
});

it('offers a reviewed MP4 export through the editing Skill without submitting jobs',async()=>{
  const f=fixture();
  const source=f.project.graph.nodes[0];
  source.status='succeeded';source.outputAssetIds=['image'];
  f.project.assetIndex.image={id:'image',kind:'image',name:'Pic',uri:'https://private.example/secret',provenance:{source:'generated',parentAssetIds:[]},createdAt:f.project.createdAt};
  f.project.graph.nodes.push({...source,id:'edit',capabilityId:'timeline.compose',status:'draft',outputAssetIds:[]});
  const input={skillId:'studio-editing',command:'studio_editing_export',argsJson:'{"fps":"24"}'};
  const result=await f.tools.execute('studio_skill_cli',input,f.context);
  expect(result).toMatchObject({status:'completed',result:{status:'completed',result:{executed:false,reviewOnly:true,
    editing:{assetIds:['image'],nodeId:'edit',exportMp4:true,fps:24}}}});
  expect(JSON.stringify(result)).not.toContain('private.example');
  expect(f.execution.submitNode).not.toHaveBeenCalled();
  expect(f.project.graph.edges).toHaveLength(0);
});

it("fetches the current video tail via Skill CLI with no approval, billable job, or raw path",async()=>{
  const f=fixture(), node=f.project.graph.nodes[0];
  node.capabilityId='video.generate';node.status='succeeded';node.outputAssetIds=['clip'];
  f.project.assetIndex.clip={id:'clip',kind:'video',uri:'file:///private/test.mp4',name:'v',createdAt:f.project.createdAt,
    provenance:{nodeId:node.id,source:'generated',parentAssetIds:[]}};
  const getVideoTail=vi.fn().mockResolvedValue({id:'tail_123',uri:'file:///private/tail.jpg',checksum:'a'.repeat(64),provenance:{params:{sampledAtSeconds:3,decodedFrameCount:73,frameIndex:72}}});
  const tools=createPiStudioTools({getVideoTail,execution:f.execution} as unknown as Parameters<typeof createPiStudioTools>[0]);
  const result=await tools.execute('studio_skill_cli',{skillId:'studio-editing',command:'studio_video_tail',argsJson:'{"nodeId":"node"}'},f.context);
  expect(result).toMatchObject({result:{status:'completed',result:{sourceAssetId:'clip',frameIndex:72}}});
  expect(JSON.stringify(result)).not.toContain('/private/');
  expect(tools.approvals.list('project')).toHaveLength(0);
  expect(tools.audit().find(r=>r.tool==='studio_video_tail')?.execution).toMatchObject({nodeId:'node',kind:'tail'});
  expect(f.execution.submitNode).not.toHaveBeenCalled();
});

it('a declined workflow through Skill CLI never reaches dispatch or reports success',async()=>{
  const f=fixture();
  f.project.graph.nodes[0].providerBinding={connectionId:'provider',modelId:'image',operationId:'image.generate'};
  f.project.graph.nodes[0].params.prompt='test';
  const pending=f.tools.execute('studio_skill_cli',{skillId:'studio-workflow',command:'studio_workflow_start',argsJson:JSON.stringify({nodeIdsJson:'["node"]'})},f.context);
  const approvals=f.tools.approvals.list(f.project.id);
  expect(approvals).toHaveLength(1);
  expect(approvals[0].tool).toBe('studio_workflow_start');
  expect(f.execution.startWorkflow).not.toHaveBeenCalled();
  f.tools.approvals.resolve({id:approvals[0].id,projectId:f.project.id,baseRevision:f.project.headRevision,decision:'reject'});
  expect(await pending).toMatchObject({status:'denied'});
  expect(f.execution.startWorkflow).not.toHaveBeenCalled();
  expect(f.tools.audit().map(r=>r.status)).toEqual(['denied','denied']);
});
