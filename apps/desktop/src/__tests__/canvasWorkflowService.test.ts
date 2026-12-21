import { describe, expect, it, vi } from "vitest";
import { applyProjectPatch, createVideoStudioCapabilityRegistry, formatShotTable, storyboardOperations, createEmptyVideoProject, planCanvasWorkflow, resolveCanvasAgentInputs, type StudioNode, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import { VIDEO_STUDIO_JOB_SCHEMA_VERSION, type VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { createCanvasWorkflowService } from "../canvas/workflow/canvasWorkflowService";

const NOW = "2026-09-08T00:00:00.000Z";
function fixture() {
  const project = createEmptyVideoProject({ id: "p", title: "Flow", prompt: "test", createdAt: NOW, initialRevisionId: "r" });
  const node = (id: string): StudioNode => ({ id, capabilityId: "image.generate", capabilityVersion: "1", title: id,
    position: { x: 0, y: 0 }, inputs: {}, params: { prompt: id }, status: "draft", approval: "required", outputAssetIds: [],
    providerBinding: { connectionId: "relay", modelId: "image", operationId: "image.generate" } });
  project.graph.nodes = [node("a"), node("b")];
  project.graph.edges = [{ id: "a-b", sourceNodeId: "a", sourcePortId: "image", targetNodeId: "b", targetPortId: "reference" }];
  return project;
}
function job(nodeId: string, status: VideoStudioJob["status"] = "succeeded"): VideoStudioJob {
  return { schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION, id: `job_${nodeId}`, projectId: "p", revisionId: "r", nodeId,
    capabilityId: "image.generate", connectionId: "relay", manifestId: "m", manifestVersion: 1, connectionFingerprint: "c",
    manifestFingerprint: "m", operationId: "image.generate", modelId: "image", status, inputHash: "h", idempotencyKey: nodeId,
    requestSummary: { operationId: "image.generate", method: "POST", origin: "https://example.com", path: "/images", bodyFields: [] },
    attempts: 1, retryCount: 0, outputs: status === "succeeded" ? [{ uri: `https://example.com/${nodeId}.png` }] : [], createdAt: NOW, updatedAt: NOW };
}
function setup(submit = vi.fn(async (_project, id: string) => job(id)), scheduling?:{maxPerConnection:number}) {
  const execution = { submitNode: submit, pollJob: vi.fn(async () => job("a")), resumeNode: vi.fn(async () => job("a")) };
  const validateNode = vi.fn(async () => {});
  const service = createCanvasWorkflowService({ execution, validateNode, scheduling, wait: async () => {} });
  return { execution, validateNode, service };
}
async function finished(service: ReturnType<typeof setup>["service"], id: string) {
  await vi.waitFor(async () => expect(["succeeded", "failed", "paused", "stopped"]).toContain((await service.getWorkflow(id))?.status));
  return (await service.getWorkflow(id))!;
}

describe("canvas workflow coordinator", () => {
  it('blocks a missing predecessor before billing, then reuses it when the next shot is approved', async () => {
    const input = fixture();
    input.graph.nodes.push({id:'board',title:'分镜表',capabilityId:'storyboard.plan',capabilityVersion:'1',position:{x:0,y:0},params:{prompt:'山峰\n河流'},inputs:{},outputAssetIds:[],approval:'required',status:'draft'});
    let serial = 0;
    const {operations} = storyboardOperations(input,'board',{image:{connectionId:'pic',modelId:'image',operationId:'image.generate'},
      video:{connectionId:'vid',modelId:'seedance-2-0',operationId:'video.generate'},adapter:'seedance-video',chainFromTail:false},prefix=>`${prefix}_${++serial}`);
    const project = applyProjectPatch(input,{baseRevision:'r',operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'images',now:NOW}).project;
    const [first,second] = planCanvasWorkflow(project,'board','all').executeNodeIds;
    const {service,execution} = setup();
    const one = {project,storyboardId:'board',storyboardImages:2,approvedNodeIds:[second]};
    for (const bad of [{approvedNodeIds:[first]},{approvedNodeIds:[first,second]},{storyboardImages:0},{storyboardImages:3},{storyboardId:undefined}]) {
      await expect(service.startWorkflow({...one,...bad})).rejects.toThrow();
    }
    expect(execution.submitNode).not.toHaveBeenCalled();
    await expect(service.startWorkflow(one)).rejects.toThrow('第 1 镜首帧');
    expect(execution.submitNode).not.toHaveBeenCalled();
    const single = await finished(service,(await service.startWorkflow({...one,storyboardImages:1,approvedNodeIds:[first]})).id);
    expect(single.status).toBe('succeeded');
    const batch = await finished(service,(await service.startWorkflow({project:single.project,storyboardId:'board',storyboardImages:'all',approvedNodeIds:[second]})).id);
    expect(batch.status).toBe('succeeded');
    expect(execution.submitNode.mock.calls.map(([,id])=>id)).toEqual([first,second]);
    expect(resolveCanvasAgentInputs(batch.project,second).reference).toEqual([expect.objectContaining({id:'job_'+first+'_output_1'})]);
    const videos = planCanvasWorkflow(batch.project,'board').executeNodeIds;
    expect(videos).toHaveLength(2);
    expect(videos.map(id=>resolveCanvasAgentInputs(batch.project,id).image[0])).toEqual([first,second].map(id=>expect.objectContaining({id:`job_${id}_output_1`})));
  });
  it('waits for previous output even when the same provider admits four simultaneous requests',async()=>{
    const input=fixture();
    input.graph.nodes.push({...input.graph.nodes[0],id:'board',capabilityId:'storyboard.plan',providerBinding:undefined,params:{prompt:'第一镜\n第二镜\n第三镜'}});
    let serial=0;
    const {operations}=storyboardOperations(input,'board',{image:{connectionId:'pic',modelId:'image',operationId:'image.generate'},imagesOnly:'all'},prefix=>prefix+'_'+(++serial));
    const project=applyProjectPatch(input,{baseRevision:'r',operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'stills',now:NOW}).project;
    const ids=planCanvasWorkflow(project,'board','all').executeNodeIds;
    let resolve!:()=>void;
    const gate=new Promise<void>(unlock=>{resolve=unlock;});
    const refs:unknown[]=[];
    const service=createCanvasWorkflowService({validateNode:async()=>{},scheduling:{maxPerConnection:4,maxPerWorkflow:4},
      execution:{pollJob:vi.fn(),resumeNode:vi.fn(),submitNode:async (p,id)=>{
        refs.push(resolveCanvasAgentInputs(p,id).reference?.[0]);
        if(id===ids[0])await gate;
        return job(id);
      }}});
    const run=await service.startWorkflow({project,storyboardId:'board',storyboardImages:'all',approvedNodeIds:ids});
    await vi.waitFor(()=>expect(refs).toEqual([undefined]));
    expect((await service.getWorkflow(run.id))?.activeNodeIds).toEqual([ids[0]]);
    resolve();
    expect((await finished(service,run.id)).status).toBe('succeeded');
    expect(refs).toEqual([undefined,...ids.slice(0,2).map(id=>expect.objectContaining({id:'job_'+id+'_output_1'}))]);
  });
  it('submits exactly the approved storyboard, resolves its frame before all short video tasks and leaves unrelated branches alone', async () => {
    const input = fixture();
    const prompt = formatShotTable({shared:'冬季',rows:[{description:'湖面',motion:'推近',duration:12,source:'脚本'}]});
    input.graph.nodes.push({id:'board',title:'表',capabilityId:'storyboard.plan',capabilityVersion:'1',position:{x:0,y:0},params:{prompt},inputs:{},outputAssetIds:[],approval:'required',status:'draft'});
    let serial = 0;
    const {operations} = storyboardOperations(input,'board',{image:{connectionId:'pic',modelId:'image',operationId:'image.generate'},
      video:{connectionId:'vid',modelId:'seedance-2-0',operationId:'video.generate'},adapter:'seedance-video',chainFromTail:false},prefix=>`${prefix}_${++serial}`);
    const project = applyProjectPatch(input,{baseRevision:'r',operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'auto',now:NOW}).project;
    const plan = planCanvasWorkflow(project,'board');
    expect(plan.blockers).toEqual([]);
    expect(plan.executeNodeIds).toHaveLength(4);
    expect(plan.executeNodeIds).not.toContain('a');
    const seen: number[] = [];
    const {service,execution} = setup(vi.fn(async (p,id) => {
      const node = p.graph.nodes.find((item:StudioNode) => item.id === id)!;
      if (node.capabilityId === 'video.generate') {
        expect(resolveCanvasAgentInputs(p,id).image).toEqual([expect.objectContaining({id:`job_${plan.executeNodeIds[0]}_output_1`})]);
        seen.push(node.params.duration);
      }
      return {...job(id),capabilityId:node.capabilityId};
    }));
    for (const ids of [plan.executeNodeIds.slice(1),[...plan.executeNodeIds,'a']]) {
      await expect(service.startWorkflow({project,storyboardId:'board',approvedNodeIds:ids})).rejects.toThrow('明确批准');
    }
    await expect(service.startWorkflow({project,storyboardId:'a',approvedNodeIds:plan.executeNodeIds})).rejects.toThrow('分镜');
    expect(execution.submitNode).not.toHaveBeenCalled();
    const run = await service.startWorkflow({project,storyboardId:'board',approvedNodeIds:plan.executeNodeIds});
    const result = await finished(service,run.id);
    expect(result.status).toBe('succeeded');
    expect(seen).toEqual([5,5,2]);
    expect(result.project.graph.nodes.slice(0,2)).toEqual(input.graph.nodes.slice(0,2));
    expect(planCanvasWorkflow(result.project,'board').executeNodeIds).toEqual([]);
  });
  it("plans and executes more than 64 nodes without a node-count cap", async () => {
    const project = fixture();
    const template = project.graph.nodes[0];
    project.graph.nodes = Array.from({ length: 65 }, (_, i) => ({ ...structuredClone(template), id: `n${i}`, title: `n${i}` }));
    project.graph.edges = [];
    const plan = planCanvasWorkflow(project);
    expect(plan.blockers).toEqual([]);
    expect(plan.executeNodeIds).toHaveLength(65);
    const { service, execution } = setup();
    const run = await service.startWorkflow({ project, approvedNodeIds: plan.executeNodeIds });
    expect((await finished(service, run.id)).status).toBe("succeeded");
    expect(execution.submitNode).toHaveBeenCalledTimes(65);
  });
  it("runs independent ready nodes concurrently and waits for all fan-in outputs", async () => {
    const project = fixture(); const c = structuredClone(project.graph.nodes[1]); c.id = "c"; c.title = "c";
    project.graph.nodes.push(c); project.graph.nodes[1].providerBinding!.connectionId = "other";
    project.graph.edges = ["a", "b"].map(id => ({ id: `${id}-c`, sourceNodeId: id, sourcePortId: "image", targetNodeId: "c", targetPortId: "reference" }));
    const releases = new Map<string, (job: VideoStudioJob) => void>();
    const { service, execution } = setup(vi.fn(async (p, id) => {
      if (id === "c") { expect(resolveCanvasAgentInputs(p, id).reference).toHaveLength(2); return job(id); }
      return new Promise<VideoStudioJob>(resolve => releases.set(id, resolve));
    }));
    const run = await service.startWorkflow({ project, approvedNodeIds: ["a", "b", "c"] });
    try {
      await vi.waitFor(() => expect(execution.submitNode).toHaveBeenCalledTimes(2));
      expect((await service.getWorkflow(run.id))?.activeNodeIds).toEqual(["a", "b"]);
      releases.get("b")!(job("b"));
      await vi.waitFor(async () => expect((await service.getWorkflow(run.id))?.completedNodeIds).toContain("b"));
      expect(execution.submitNode).toHaveBeenCalledTimes(2);
      releases.get("a")!(job("a"));
      const result = await finished(service, run.id); expect(result.status).toBe("succeeded");
      expect(Object.keys(result.project.assetIndex).sort()).toEqual(["job_a_output_1", "job_b_output_1", "job_c_output_1"]);
      expect(result.activeNodeIds).toEqual([]);
    } finally { await service.stopWorkflow(run.id); for (const [id, release] of releases) release(job(id)); }
  });

  it("skips a connection-blocked ready node while another connection can proceed", async () => {
    const project = fixture(); project.graph.edges = [];
    const c = structuredClone(project.graph.nodes[0]); c.id = "c"; c.providerBinding!.connectionId = "other"; project.graph.nodes.push(c);
    let release!: (job: VideoStudioJob) => void;
    const { service, execution } = setup(vi.fn(async (_p, id) => id === "a" ? new Promise<VideoStudioJob>(resolve => { release = resolve; }) : job(id)),{maxPerConnection:1});
    const run = await service.startWorkflow({ project, approvedNodeIds: ["a", "b", "c"] });
    try {
      await vi.waitFor(() => expect(execution.submitNode.mock.calls.map(call => call[1])).toEqual(["a", "c"]));
      release(job("a")); expect((await finished(service, run.id)).status).toBe("succeeded");
      expect(execution.submitNode.mock.calls.map(call => call[1])).toEqual(["a", "c", "b"]);
    } finally { await service.stopWorkflow(run.id); release?.(job("a")); }
  });
  it("publishes ordered, isolated notices and a terminal snapshot without leaking project content", async () => {
    const { service } = setup();
    const observer = vi.fn();
    service.subscribeWorkflow(() => { throw new Error("broken observer"); });
    const unsubscribe = service.subscribeWorkflow(observer);
    const project = fixture();
    project.graph.nodes[0].params.prompt = "private prompt must not be broadcast";
    const run = await service.startWorkflow({ project, approvedNodeIds: ["a", "b"] });
    const result = await finished(service, run.id);
    const events = observer.mock.calls.map(call => call[0]);
    expect(result.status).toBe("succeeded");
    expect(events.length).toBeGreaterThan(5);
    expect(events.map(event => event.sequence)).toEqual(events.map((_, index) => index + 1));
    expect(events.at(-1)?.sequence).toBe(result.sequence);
    expect(Object.keys(events[0]).sort()).toEqual(["projectId", "runId", "sequence", "type"]);
    expect(JSON.stringify(events)).not.toContain("private prompt");
    unsubscribe();
    observer.mockClear();
    await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    expect(observer).not.toHaveBeenCalled();
  });

  it("plans without granting approval and blocks incomplete configuration", () => {
    const project = fixture();
    expect(planCanvasWorkflow(project).executeNodeIds).toEqual(["a", "b"]);
    expect(project.graph.nodes.every(node => node.approval === "required")).toBe(true);
    delete project.graph.nodes[1].providerBinding;
    expect(planCanvasWorkflow(project).blockers.join()).toContain("缺少");
    project.graph.nodes[0].status = "paused";
    expect(planCanvasWorkflow(project).blockers.join()).toContain("结果未知");
  });

  it("rejects partial approval and validates the whole batch before dispatch", async () => {
    const { service, execution, validateNode } = setup();
    await expect(service.startWorkflow({ project: fixture(), approvedNodeIds: ["a"] })).rejects.toThrow("明确批准");
    validateNode.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => { throw new Error("unverified model"); });
    await expect(service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] })).rejects.toThrow("unverified model");
    expect(execution.submitNode).not.toHaveBeenCalled();
    expect(service.isProjectActive("p")).toBe(false);
  });

  it("waits for asynchronous outputs before dispatching a downstream Agent", async () => {
    const { service, execution } = setup(vi.fn(async (project, id: string) => {
      if (id === "a") return job(id, "running");
      expect(resolveCanvasAgentInputs(project, id).reference[0]).toMatchObject({ uri: "https://example.com/a.png" });
      return job(id);
    }));
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    const result = await finished(service, run.id);
    expect(result.status).toBe("succeeded");
    expect(result.completedNodeIds).toEqual(["a", "b"]);
    expect(execution.pollJob).toHaveBeenCalledOnce();
    expect(result.project.assetIndex.job_b_output_1.provenance.parentAssetIds).toEqual(["job_a_output_1"]);
    expect(planCanvasWorkflow(result.project).reusedNodeIds).toEqual(["a", "b"]);
  });

  it("stops downstream execution on an unknown upstream result", async () => {
    const { service, execution } = setup(vi.fn(async (_project, id) => job(id, "paused")));
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    expect((await finished(service, run.id)).status).toBe("paused");
    expect(execution.submitNode).toHaveBeenCalledOnce();
    expect(execution.resumeNode).not.toHaveBeenCalled();
  });

  it("exposes submission intent and stops future dispatch without claiming remote cancellation", async () => {
    let settle!: (value: VideoStudioJob) => void;
    const { service, execution } = setup(vi.fn(() => new Promise<VideoStudioJob>(resolve => { settle = resolve; })));
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    await vi.waitFor(() => expect(execution.submitNode).toHaveBeenCalledOnce());
    service.observeJob(job("a", "submitting"));
    expect((await service.getWorkflow(run.id))?.project.graph.nodes[0]).toMatchObject({ jobId: "job_a", status: "queued" });
    await expect(service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] })).rejects.toThrow("已有执行");
    expect((await service.stopWorkflow(run.id)).status).toBe("stopping");
    settle(job("a", "running"));
    expect((await finished(service, run.id)).status).toBe("stopped");
    expect(execution.submitNode).toHaveBeenCalledOnce();
    expect(execution.pollJob).not.toHaveBeenCalled();
  });

  it("marks interrupted dispatch as paused so it cannot silently be rerun", async () => {
    const { service } = setup(vi.fn(async () => { throw new Error("lost acknowledgement"); }));
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    const result = await finished(service, run.id);
    expect(result.project.graph.nodes[0].status).toBe("paused");
    expect(planCanvasWorkflow(result.project).blockers.join()).toContain("结果未知");
  });
});

describe("durable workflow recovery", () => {
  function snapshot(task?: VideoStudioJob): CanvasWorkflowRun {
    return { id: "workflow_saved", projectId: "p", baseRevision: "r", sequence: 8, status: "running", project: fixture(),
      plan: planCanvasWorkflow(fixture()), jobs: task ? { a: task } : {}, activeNodeId: "a", completedNodeIds: [] };
  }
  function stored(initial: CanvasWorkflowRun[] = []) {
    let data = structuredClone(initial);
    return { load: vi.fn(async () => structuredClone(data)), save: vi.fn(async (runs: CanvasWorkflowRun[]) => { data = structuredClone(runs); }), read: () => structuredClone(data) };
  }
  const idleExecution = () => ({ submitNode: vi.fn(async (_p, id: string) => job(id)), pollJob: vi.fn(async () => job("a")), resumeNode: vi.fn(async () => job("a")) });
  it("recovers all parallel intents and does not silently reuse occupied connection capacity", async () => {
    const saved = snapshot(); saved.activeNodeIds = ["a", "b"];
    const execution = idleExecution(), store = stored([saved]);
    const service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    const recovered = (await service.getWorkflow(saved.id))!;
    expect(recovered.activeNodeIds).toEqual(["a", "b"]);
    expect(recovered.project.graph.nodes.map(node => node.status)).toEqual(["paused", "paused"]);
    expect(service.hasUnresolvedProject("p")).toBe(true);
    const other = fixture(); other.id = "other";
    const waiting = await service.startWorkflow({ project: other, approvedNodeIds: ["a", "b"] });
    await service.stopWorkflow(waiting.id); await finished(service, waiting.id);
    expect(execution.submitNode).not.toHaveBeenCalled();
  });
  it("persists both parallel intents and submitting task associations before work", async () => {
    const project = fixture(); project.graph.edges = []; project.graph.nodes[1].providerBinding!.connectionId = "other";
    const store = stored(); const execution = idleExecution();
    let service: ReturnType<typeof createCanvasWorkflowService>;
    execution.submitNode.mockImplementation(async (_p, id) => {
      expect(store.read()[0].activeNodeIds).toContain(id);
      await service.observeJob(job(id, "submitting"));
      expect(store.read()[0].jobs[id].id).toBe(`job_${id}`);
      return job(id);
    });
    service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    const run = await service.startWorkflow({ project, approvedNodeIds: ["a", "b"] });
    expect((await finished(service, run.id)).status).toBe("succeeded");
    expect(store.read()[0].completedNodeIds.sort()).toEqual(["a", "b"]);
  });
  it("persists intent before dispatch and terminal outputs before downstream dispatch", async () => {
    const store = stored(); const execution = idleExecution();
    execution.submitNode.mockImplementation(async (_p, id) => {
      const record = store.read()[0]; expect(record.activeNodeId).toBe(id);
      if (id === "b") { expect(record.completedNodeIds).toEqual(["a"]); expect(record.jobs.a.status).toBe("succeeded"); }
      return job(id);
    });
    const service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    expect((await finished(service, run.id)).status).toBe("succeeded");
    expect(store.read()[0].status).toBe("succeeded"); expect(execution.submitNode).toHaveBeenCalledTimes(2);
  });
  it("commits each completed result and release together, and serves repeated reads from that snapshot",async()=>{
    const store = stored(), execution = idleExecution(), loadJob = vi.fn(async () => undefined);
    const service = createCanvasWorkflowService({execution,store,loadJob,validateNode:async()=>{}});
    const run = await service.startWorkflow({project:fixture(),approvedNodeIds:["a","b"]});
    expect((await finished(service,run.id)).status).toBe("succeeded");
    const commits=store.save.mock.calls.map(([runs])=>runs[0]);
    for (const id of ["a","b"]) {
      const first = commits.find(row=>row.jobs[id]?.status==="succeeded")!;
      expect(first.completedNodeIds).toContain(id);
      expect(first.activeNodeIds).not.toContain(id);
    }
    const view=(await service.getWorkflow(run.id))!;
    view.completedNodeIds.length=0;
    expect((await service.getWorkflow(run.id))!.completedNodeIds).toEqual(["a","b"]);
    expect(loadJob).not.toHaveBeenCalled();
    const restarted=createCanvasWorkflowService({execution,store,loadJob,validateNode:async()=>{}});
    await restarted.ready();
    expect(loadJob).toHaveBeenCalledTimes(2);
    expect(execution.submitNode).toHaveBeenCalledTimes(2);
  });
  it("does not release dependants if the completion snapshot fails",async()=>{
    const store=stored(), execution=idleExecution();
    const save=store.save.getMockImplementation()!;
    store.save.mockImplementation(async runs=>{
      if(runs[0].completedNodeIds.includes("a"))throw Error("disk full");
      await save(runs);
    });
    const service=createCanvasWorkflowService({execution,store,validateNode:async()=>{}});
    const run=await service.startWorkflow({project:fixture(),approvedNodeIds:["a","b"]});
    expect((await finished(service,run.id)).status).toBe("paused");
    expect(execution.submitNode).toHaveBeenCalledOnce();
    expect(store.read()[0].activeNodeIds).toEqual(["a"]);
  });
  it("fails closed before submission if the initial journal write fails", async () => {
    const store = stored(); store.save.mockRejectedValue(new Error("disk full")); const execution = idleExecution();
    const service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    await expect(service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] })).rejects.toThrow("存档写入失败");
    expect(execution.submitNode).not.toHaveBeenCalled(); expect(service.isProjectActive("p")).toBe(false);
    expect(service.hasUnresolvedProject("p")).toBe(true);
  });
  it("does not submit if recording dispatch intent fails", async () => {
    const store = stored(); const save = store.save.getMockImplementation()!;
    store.save.mockImplementation(async runs => { if (runs[0].activeNodeId) throw new Error("disk full"); await save(runs); });
    const execution = idleExecution(); const service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    expect((await finished(service, run.id)).error).toContain("存档写入失败"); expect(execution.submitNode).not.toHaveBeenCalled();
  });
  it.each([undefined, job("a", "submitting"), job("a", "retrying")])("recovers unknown intent as paused and blocks a stale fresh-canvas replay", async task => {
    const store = stored([snapshot(task)]); const execution = idleExecution();
    const service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    const run = (await service.getWorkflow("workflow_saved"))!;
    expect(run.status).toBe("paused"); expect(run.sequence).toBeGreaterThan(8);
    expect(run.project.graph.nodes[0].status).toBe("paused"); expect(service.hasUnresolvedProject("p")).toBe(true);
    await expect(service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] })).rejects.toThrow("结果未知");
    expect(execution.submitNode).not.toHaveBeenCalled(); expect(execution.pollJob).not.toHaveBeenCalled(); expect(execution.resumeNode).not.toHaveBeenCalled();
    expect(store.read()[0].status).toBe("paused");
  });
  it("reconciles saved job results without polling or automatically starting downstream agents", async () => {
    const running = { ...job("a", "running"), remoteTaskId: "remote_a" }; const store = stored([snapshot(running)]);
    const execution = idleExecution(); const loadJob = vi.fn(async (_id: string) => running as VideoStudioJob);
    const service = createCanvasWorkflowService({ execution, store, loadJob, validateNode: async () => {} });
    const recovered = (await service.getWorkflow("workflow_saved"))!;
    expect(recovered.jobs.a.remoteTaskId).toBe("remote_a"); expect(recovered.status).toBe("paused");
    loadJob.mockImplementation(async id => job(id === "job_a" ? "a" : "b"));
    const reconciled = (await service.getWorkflow(recovered.id))!;
    expect(reconciled.project.assetIndex.job_a_output_1.uri).toBe("https://example.com/a.png");
    expect(reconciled.completedNodeIds).toEqual(["a"]); expect(reconciled.status).toBe("paused");
    expect(service.hasUnresolvedProject("p")).toBe(false); expect(execution.submitNode).not.toHaveBeenCalled(); expect(execution.pollJob).not.toHaveBeenCalled();
    const next = await service.startWorkflow({ project: reconciled.project, approvedNodeIds: ["b"] });
    await finished(service, next.id); expect(execution.submitNode).toHaveBeenCalledOnce(); expect(execution.submitNode.mock.calls[0][1]).toBe("b");
  });
  it("does not discard an unknown task because its separate job file is missing", async () => {
    const service = createCanvasWorkflowService({ execution: idleExecution(), store: stored([snapshot(job("a", "submitting"))]), loadJob: async () => undefined, validateNode: async () => {} });
    await service.ready(); expect(service.hasUnresolvedProject("p")).toBe(true);
  });
  it("rejects corrupt storage and mismatched persisted task ownership", async () => {
    const execution = idleExecution(); const store = stored(); store.load.mockRejectedValue(new Error("corrupt journal"));
    const service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    await expect(service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] })).rejects.toThrow("corrupt"); expect(execution.submitNode).not.toHaveBeenCalled();
    const other = createCanvasWorkflowService({ execution, store: stored([snapshot(job("a", "running"))]), loadJob: async () => job("b"), validateNode: async () => {} });
    await expect(other.ready()).rejects.toThrow("归属");
  });
  it("rechecks stop after asynchronous intent persistence, before calling the provider", async () => {
    let release!: () => void; let blocked = false; const store = stored(); const save = store.save.getMockImplementation()!;
    store.save.mockImplementation(async runs => { if (runs[0].activeNodeId && !blocked) { blocked = true; await new Promise<void>(resolve => { release = resolve; }); } await save(runs); });
    const execution = idleExecution(); const service = createCanvasWorkflowService({ execution, store, validateNode: async () => {} });
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    await vi.waitFor(() => expect(blocked).toBe(true)); const stop = service.stopWorkflow(run.id); release(); await stop;
    expect((await finished(service, run.id)).status).toBe("stopped"); expect(execution.submitNode).not.toHaveBeenCalled(); expect(service.hasUnresolvedProject("p")).toBe(false);
  });
  it("does not let polling an older task replace the current node's submitting-task association", async () => {
    let release!: (job: VideoStudioJob) => void; const execution = idleExecution();
    execution.submitNode.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const service = createCanvasWorkflowService({ execution, store: stored(), validateNode: async () => {} });
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    await vi.waitFor(() => expect(execution.submitNode).toHaveBeenCalledOnce());
    await service.observeJob({ ...job("a"), id: "older_job" });
    expect((await service.getWorkflow(run.id))?.jobs.a).toBeUndefined();
    await service.observeJob(job("a", "submitting"));
    await service.observeJob({ ...job("a"), id: "older_job" });
    expect((await service.getWorkflow(run.id))?.jobs.a.id).toBe("job_a");
    await service.stopWorkflow(run.id); release(job("a", "paused")); await finished(service, run.id);
  });
  it("does not mistake inherited object properties for known tasks", async () => {
    const saved = snapshot(); saved.project.graph.nodes[0].id = "constructor"; saved.project.graph.edges[0].sourceNodeId = "constructor";
    saved.plan.executeNodeIds[0] = "constructor"; saved.activeNodeId = "constructor";
    const service = createCanvasWorkflowService({ execution: idleExecution(), store: stored([saved]), validateNode: async () => {} });
    const recovered = await service.getWorkflow(saved.id);
    expect(recovered?.project.graph.nodes[0].status).toBe("paused"); expect(service.hasUnresolvedProject("p")).toBe(true);
  });
});

describe("bounded parallel generation", () => {
  it("enforces a service-wide cap across projects, not only per workflow", async () => {
    const releases = new Map<string, () => void>(); let active = 0, peak = 0;
    const execution = { submitNode: vi.fn(async (p, id: string) => {
      active++; peak = Math.max(peak, active);
      return new Promise<VideoStudioJob>(resolve => releases.set(`${p.id}:${id}`, () => { active--; resolve({ ...job(id), projectId: p.id }); }));
    }), pollJob: vi.fn(), resumeNode: vi.fn() };
    const service = createCanvasWorkflowService({ execution, validateNode: async () => {}, scheduling: { maxActiveNodes: 2 } });
    const make = (id: string) => { const p = fixture(); p.id = id; p.graph.edges = []; p.graph.nodes.forEach(n => { n.providerBinding!.connectionId = `${id}-${n.id}`; }); return p; };
    const first = await service.startWorkflow({ project: make("first"), approvedNodeIds: ["a", "b"] });
    await vi.waitFor(() => expect(execution.submitNode).toHaveBeenCalledTimes(2));
    const second = await service.startWorkflow({ project: make("second"), approvedNodeIds: ["a", "b"] });
    try {
      expect(execution.submitNode).toHaveBeenCalledTimes(2);
      releases.get("first:a")!(); releases.delete("first:a");
      await vi.waitFor(() => expect(execution.submitNode).toHaveBeenCalledTimes(3));
      expect(peak).toBe(2);
    } finally {
      await service.stopWorkflow(first.id); await service.stopWorkflow(second.id);
      for (const release of releases.values()) release();
      await finished(service, first.id); await finished(service, second.id);
    }
  });
  it("halts all new admissions on failure but retains an already-submitted sibling", async () => {
    const project = fixture(); project.graph.edges = [];
    const c = structuredClone(project.graph.nodes[0]); c.id = "c"; project.graph.nodes.push(c);
    project.graph.nodes.forEach(n => { n.providerBinding!.connectionId = n.id; });
    const releases = new Map<string, (job: VideoStudioJob) => void>();
    const execution = { submitNode: vi.fn(async (_p, id: string) => new Promise<VideoStudioJob>(resolve => releases.set(id, resolve))), pollJob: vi.fn(), resumeNode: vi.fn() };
    const service = createCanvasWorkflowService({ execution, validateNode: async () => {}, scheduling:{maxPerWorkflow:2} });
    const run = await service.startWorkflow({ project, approvedNodeIds: ["a", "b", "c"] });
    try {
      await vi.waitFor(() => expect(execution.submitNode).toHaveBeenCalledTimes(2));
      releases.get("a")!(job("a", "failed"));
      await vi.waitFor(async () => expect((await service.getWorkflow(run.id))?.status).toBe("stopping"));
      releases.get("b")!({ ...job("b", "running"), remoteTaskId: "original_remote" });
      const result = await finished(service, run.id);
      expect(result.status).toBe("failed"); expect(result.jobs.b.remoteTaskId).toBe("original_remote");
      expect(result.activeNodeIds).toEqual(["b"]); expect(service.hasUnresolvedProject("p")).toBe(true);
      expect(execution.submitNode.mock.calls.map(call => call[1])).toEqual(["a", "b"]);
      expect(execution.pollJob).not.toHaveBeenCalled(); expect(execution.resumeNode).not.toHaveBeenCalled();
    } finally { await service.stopWorkflow(run.id); for (const [id, release] of releases) release(job(id)); }
  });
  it("does not admit downstream generation when a success has no connected output", async () => {
    const { service, execution } = setup(vi.fn(async (_p, id) => ({ ...job(id), outputs: [] })));
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    expect((await finished(service, run.id)).status).toBe("paused");
    expect(execution.submitNode).toHaveBeenCalledOnce();
  });
  it("checks deadline again after retry backoff, before a potentially billable retry", async () => {
    let time = 0;
    const execution = { submitNode: vi.fn(async () => job("a", "retrying")), pollJob: vi.fn(), resumeNode: vi.fn() };
    const service = createCanvasWorkflowService({ execution, validateNode: async () => {}, maxDurationMs: 10, nowMs: () => time, wait: async () => { time = 11; } });
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    expect((await finished(service, run.id)).status).toBe("paused");
    expect(execution.resumeNode).not.toHaveBeenCalled(); expect(execution.submitNode).toHaveBeenCalledOnce();
  });
  it("keeps a terminal observer result when an older running poll response arrives", async () => {
    const { service, execution } = setup(vi.fn(async (_p, id) => job(id, id === "a" ? "running" : "succeeded")));
    let release!: (job: VideoStudioJob) => void;
    execution.pollJob.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const run = await service.startWorkflow({ project: fixture(), approvedNodeIds: ["a", "b"] });
    await vi.waitFor(() => expect(execution.pollJob).toHaveBeenCalledOnce());
    await service.observeJob(job("a")); release(job("a", "running"));
    const result = await finished(service, run.id);
    expect(result.status).toBe("succeeded"); expect(result.jobs.a.status).toBe("succeeded");
    expect(execution.pollJob).toHaveBeenCalledOnce();
  });
  it("rejects invalid trusted scheduler limits", () => {
    for (const maxActiveNodes of [0, 5, NaN, 1.5]) expect(() => createCanvasWorkflowService({ execution: setup().execution, validateNode: async () => {}, scheduling: { maxActiveNodes } })).toThrow("并发上限");
  });
});

describe('targeted canvas execution',()=>{
  it('deduplicates shared producers and rejects any expansion of the target before dispatch',async()=>{
    const project=fixture();
    for(const id of ['c','join','other','later'])project.graph.nodes.push({...structuredClone(project.graph.nodes[0]),id,title:id});
    for(const [a,b] of [['a','c'],['b','join'],['c','join'],['join','later']])
      project.graph.edges.push({...project.graph.edges[0],id:a+'-'+b,sourceNodeId:a,targetNodeId:b});
    const plan=planCanvasWorkflow(project,undefined,undefined,'join');
    expect(plan).toEqual({executeNodeIds:['a','b','c','join'],reusedNodeIds:[],blockers:[]});
    const {service,execution}=setup();
    for(const ids of [['join'],[...plan.executeNodeIds,'other']]){
      await expect(service.startWorkflow({project,targetNodeId:'join',approvedNodeIds:ids})).rejects.toThrow('明确批准');
    }
    await expect(service.startWorkflow({project,targetNodeId:'missing',approvedNodeIds:[]})).rejects.toThrow('执行目标');
    await expect(service.startWorkflow({project,targetNodeId:'join',storyboardId:'other',approvedNodeIds:[]})).rejects.toThrow('同时指定');
    expect(execution.submitNode).not.toHaveBeenCalled();
    const run=await service.startWorkflow({project,targetNodeId:'join',approvedNodeIds:plan.executeNodeIds});
    const done=await finished(service,run.id);
    expect(done.status).toBe('succeeded');
    expect(execution.submitNode.mock.calls.map(args=>args[1])).toEqual(plan.executeNodeIds);
    expect(done.project.graph.nodes.slice(-2)).toEqual(project.graph.nodes.slice(-2));
  });
  it('stops tracing at a reusable result, then reopens the upstream branch on invalidation',()=>{
    const p=fixture(),b=p.graph.nodes[1];
    p.graph.nodes.push({...structuredClone(b),id:'c'});
    p.graph.edges.push({...p.graph.edges[0],id:'b-c',sourceNodeId:'b',targetNodeId:'c'});
    b.status='cached';b.outputAssetIds=['still'];
    p.assetIndex.still={id:'still',kind:'image',uri:'https://cdn.example/ok.jpg',name:'still',createdAt:NOW,provenance:{source:'generated',parentAssetIds:[]}};
    expect(planCanvasWorkflow(p,undefined,undefined,'c')).toEqual({executeNodeIds:['c'],reusedNodeIds:['b'],blockers:[]});
    b.status='stale';
    expect(planCanvasWorkflow(p,undefined,undefined,'c').executeNodeIds).toEqual(['a','b','c']);
  });
  it('prunes a replaced image port without waiting for the original node',async()=>{
    const p=fixture(),b=p.graph.nodes[1];b.capabilityId='video.generate';
    p.graph.edges[0].targetPortId='image';b.params.firstFrameAssetId='mine';
    p.assetIndex.mine={id:'mine',kind:'image',uri:'https://cdn.example/mine.jpg',name:'mine',createdAt:NOW,provenance:{source:'upload',parentAssetIds:[]}};
    const {service,execution}=setup();
    const run=await service.startWorkflow({project:p,targetNodeId:'b',approvedNodeIds:['b']});
    expect((await finished(service,run.id)).status).toBe('succeeded');
    expect(execution.submitNode).toHaveBeenCalledOnce();
  });
  it('rejects a cycle before any parallel producer can run',async()=>{
    const p=fixture();
    p.graph.nodes.unshift({...structuredClone(p.graph.nodes[0]),id:'other'});
    p.graph.edges.push({...p.graph.edges[0],id:'loop',sourceNodeId:'b',targetNodeId:'a'});
    const {service,execution}=setup();
    await expect(service.startWorkflow({project:p,approvedNodeIds:['a','b','other']})).rejects.toThrow('a → b → a');
    expect(execution.submitNode).not.toHaveBeenCalled();
  });
});

describe('parallel generation throughput',()=>{
  function independent(connections:string[]){
    const p=fixture();
    p.graph.edges=[];
    p.graph.nodes=connections.map((connectionId,i)=>({...structuredClone(p.graph.nodes[0]),id:'n'+i,
      providerBinding:{...p.graph.nodes[0].providerBinding!,connectionId}}));
    return {project:p,approvedNodeIds:p.graph.nodes.map(n=>n.id)};
  }
  it('runs two same-connection jobs and fills four slots without waiting for the slowest branch',async()=>{
    const release=new Map<string,()=>void>();
    const {service,execution}=setup(vi.fn(async (_p,id:string)=>new Promise<VideoStudioJob>(resolve=>release.set(id,()=>resolve(job(id))))));
    const run=await service.startWorkflow(independent(['x','x','x','y','y','y']));
    try{
      await vi.waitFor(()=>expect([...release.keys()]).toEqual(['n0','n1','n3','n4']));
      expect((await service.getWorkflow(run.id))?.activeNodeIds).toHaveLength(4);
      release.get('n1')!();
      await vi.waitFor(()=>expect(release.has('n2')).toBe(true));
      expect(release.has('n5')).toBe(false);
      release.get('n4')!();
      await vi.waitFor(()=>expect(release.has('n5')).toBe(true));
      for(const done of release.values())done();
      const result=await finished(service,run.id);
      expect(result.status).toBe('succeeded');
      expect(result.completedNodeIds.sort()).toEqual(['n0','n1','n2','n3','n4','n5']);
      expect(execution.submitNode).toHaveBeenCalledTimes(6);
    }finally{
      await service.stopWorkflow(run.id);
      for(const done of release.values())done();
    }
  });
  it.each([true,false])('holds a throttled connection while another provider progresses (structured 429: %s)',async structured=>{
    let resume!:()=>void;
    const delay=new Promise<void>(resolve=>{resume=resolve;});
    const submitNode=vi.fn(async (_p,id:string)=>id==='n0'?{...job(id,'retrying'),
      diagnostics:structured?{httpStatus:429}:undefined,
      error:{code:'provider_unavailable',message:structured?'Provider temporarily rejected the submission.':'Provider job request failed with HTTP 429.',retryable:true}}:job(id));
    const service=createCanvasWorkflowService({validateNode:async()=>{},wait:async()=>delay,execution:{
      submitNode,pollJob:vi.fn(),resumeNode:async()=>job('n0')
    }});
    const run=await service.startWorkflow(independent(['one','one','one','two','two','two']));
    try{
      await vi.waitFor(()=>expect(submitNode.mock.calls.map(call=>call[1])).toContain('n5'));
      expect(submitNode.mock.calls.map(call=>call[1])).not.toContain('n2');
      resume();
      expect((await finished(service,run.id)).status).toBe('succeeded');
      expect(submitNode).toHaveBeenCalledTimes(6);
    }finally{resume();await service.stopWorkflow(run.id);}
  });
  it('limits all Codex image accounts together and does not admit queued siblings after stop',async()=>{
    const releases=new Map<string,()=>void>();
    const {service,execution}=setup(vi.fn(async(_p,id:string)=>new Promise<VideoStudioJob>(resolve=>releases.set(id,()=>resolve(job(id))))));
    const run=await service.startWorkflow(independent(['codex-image-a','codex-image-b','codex-image-c','other']));
    try{
      await vi.waitFor(()=>expect([...releases.keys()]).toEqual(['n0','n1','n3']));
      await service.stopWorkflow(run.id);
      for(const done of releases.values())done();
      expect((await finished(service,run.id)).status).toBe('stopped');
      expect(execution.submitNode).toHaveBeenCalledTimes(3);
    }finally{
      await service.stopWorkflow(run.id);
      for(const done of releases.values())done();
    }
  });
  it('rotates a single slot between projects with backlogs',async()=>{
    const starts:string[]=[];
    const release=new Map<string,()=>void>();
    const service=createCanvasWorkflowService({scheduling:{maxActiveNodes:1},validateNode:async()=>{},execution:{
      submitNode:async(project,id)=>new Promise(resolve=>{
        const key=project.id+':'+id;
        starts.push(key);
        release.set(key,()=>resolve({...job(id),id:'job_'+project.id+'_'+id,projectId:project.id}));
      }),pollJob:vi.fn(),resumeNode:vi.fn()
    }});
    const a=await service.startWorkflow(independent(['a','a']));
    await vi.waitFor(()=>expect(starts).toEqual(['p:n0']));
    const other=independent(['b','b']);
    other.project.id='other';
    const b=await service.startWorkflow(other);
    try{
      await vi.waitFor(async()=>expect((await service.getWorkflow(b.id))?.status).toBe('running'));
      const expected=['p:n0','other:n0','p:n1','other:n1'];
      for(const [index,key] of expected.entries()){
        await vi.waitFor(()=>expect(starts).toEqual(expected.slice(0,index+1)));
        release.get(key)!();
      }
      for(const run of [a,b])expect((await finished(service,run.id)).status).toBe('succeeded');
    }finally{
      for(const run of [a,b])await service.stopWorkflow(run.id);
      for(const done of release.values())done();
    }
  });
  it('serializes one LibTV canvas without blocking a different canvas or provider, and drops waiting jobs on stop',async()=>{
    const cli='libtv-cli-'+'a'.repeat(24);
    const release=new Map<string,()=>void>();
    const {service,execution}=setup(vi.fn(async(project,id:string)=>new Promise<VideoStudioJob>(resolve=>{
      release.set(project.id+':'+id,()=>resolve({...job(id),id:'job_'+project.id+'_'+id,projectId:project.id}));
    })));
    const first=await service.startWorkflow(independent([cli,cli,'relay']));
    const other=independent([cli]);
    other.project.id='other';
    const second=await service.startWorkflow(other);
    try{
      await vi.waitFor(()=>expect([...release.keys()].sort()).toEqual(['other:n0','p:n0','p:n2']));
      await service.stopWorkflow(first.id);
      for(const done of release.values())done();
      expect((await finished(service,first.id)).status).toBe('stopped');
      expect((await finished(service,second.id)).status).toBe('succeeded');
      expect(execution.submitNode).toHaveBeenCalledTimes(3);
    }finally{
      for(const run of [first,second])await service.stopWorkflow(run.id);
      for(const done of release.values())done();
    }
  });
  it('honors long provider waits and wakes on a terminal notification without another poll',async()=>{
    const wait=vi.fn(async(_ms:number,signal:AbortSignal)=>new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true})));
    const execution={submitNode:vi.fn(async()=>({...job('n0','running'),nextPollAt:new Date(75000).toISOString()})),pollJob:vi.fn(),resumeNode:vi.fn()};
    const service=createCanvasWorkflowService({execution,wait,nowMs:()=>0,validateNode:async()=>{}});
    const run=await service.startWorkflow(independent(['a']));
    try{
      await vi.waitFor(()=>expect(wait.mock.calls[0]?.[0]).toBe(75000));
      await service.observeJob(job('n0'));
      expect((await finished(service,run.id)).status).toBe('succeeded');
      expect(execution.pollJob).not.toHaveBeenCalled();
      expect(execution.resumeNode).not.toHaveBeenCalled();
    }finally{await service.stopWorkflow(run.id);}
  });
  it('holds a submission receipt until its actual result arrives before releasing a dependent',async()=>{
    const {service,execution}=setup(vi.fn(async(_project,id:string)=>job(id,id==='a'?'submitting':'succeeded')));
    const run=await service.startWorkflow({project:fixture(),approvedNodeIds:['a','b']});
    try{
      await vi.waitFor(async()=>expect((await service.getWorkflow(run.id))?.jobs.a?.status).toBe('submitting'));
      expect(execution.submitNode).toHaveBeenCalledOnce();
      expect(execution.pollJob).not.toHaveBeenCalled();
      expect(execution.resumeNode).not.toHaveBeenCalled();
      await service.observeJob(job('a'));
      expect((await finished(service,run.id)).status).toBe('succeeded');
      expect(execution.submitNode.mock.calls.map(call=>call[1])).toEqual(['a','b']);
    }finally{await service.stopWorkflow(run.id);}
  });
  it('expires a stopped workflow cooldown without replaying that job or dropping its reservation',async()=>{
    const execution={submitNode:vi.fn(async(project,id:string)=>project.id==='p'
      ? {...job(id,'retrying'),diagnostics:{httpStatus:429},nextPollAt:new Date(Date.now()+300).toISOString()}
      : {...job(id),id:'other_'+id,projectId:project.id}),pollJob:vi.fn(),resumeNode:vi.fn()};
    const service=createCanvasWorkflowService({execution,validateNode:async()=>{}});
    const first=await service.startWorkflow(independent(['relay']));
    await vi.waitFor(async()=>expect((await service.getWorkflow(first.id))?.jobs.n0?.status).toBe('retrying'));
    await service.stopWorkflow(first.id);
    expect((await finished(service,first.id)).status).toBe('stopped');
    const other=independent(['relay']);
    other.project.id='other';
    const second=await service.startWorkflow(other);
    expect((await finished(service,second.id)).status).toBe('succeeded');
    expect(service.hasUnresolvedProject('p')).toBe(true);
    expect(execution.resumeNode).not.toHaveBeenCalled();
    expect(execution.submitNode).toHaveBeenCalledTimes(2);
  });
});
