// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleStudioPreviewRequest, studioPreviewRequestAllowed } from "../videoStudioPreview";
import { VIDEO_STUDIO_CHANNELS, type VideoStudioBridge } from "../videoStudioBridge";
import * as canvas from "../canvas/workflow/canvasWorkflowService";
import { createVideoStudioExecutionService, createMemoryVideoStudioJobStore } from "../videoStudioExecutionService";
import { createStudioPreviewBridge } from "../renderer/videoStudio/previewBridge";
import { getPiWorkspaceStatus } from "../agent/tools/workspaceTools";

const host = "127.0.0.1:62840";
const headers = { host, origin: `http://${host}`, "content-type": "application/json", "x-jarvis-studio": "1", "sec-fetch-site": "same-origin" };
describe("local Studio preview boundary", () => {
  it('only checks scoped video tasks, accepts no provider parameters and redacts failures',async()=>{
    const checkOriginalVideo=vi.fn().mockResolvedValue('pending');
    const call=(input:unknown)=>invoke(JSON.stringify({method:'checkOriginalVideo',input}),{checkOriginalVideo});
    const query={projectId:'p',nodeId:'v',jobId:'job'};
    for(const bad of [null,{},'job',{...query,jobId:'../job'},{...query,remoteTaskId:'other'},{...query,projectId:''}]){
      const {response,getBridge}=await call(bad);
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(getBridge).not.toHaveBeenCalled();
    }
    expect(JSON.parse((await call(query)).response.end.mock.calls[0][0])).toEqual({result:'pending'});
    checkOriginalVideo.mockResolvedValueOnce('private').mockRejectedValueOnce(Error('private'));
    for(let i=0;i<2;i++)expect((await call(query)).response.end.mock.calls[0][0]).not.toContain('private');
  });
  it("only probes saved identifiers and strips private diagnostics", async () => {
    const probeProvider=vi.fn().mockResolvedValue({state:'ok',count:2,elapsedMs:18,debug:'private'});
    const call=(input:unknown)=>invoke(JSON.stringify({method:'probeProvider',input}),{probeProvider});
    for (const input of [null,{},'https://example.invalid','constructor','..','a'.repeat(129)]) {
      const {response,getBridge}=await call(input);
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(getBridge).not.toHaveBeenCalled();
    }
    const {response}=await call('local_demo');
    expect(JSON.parse(response.end.mock.calls[0][0])).toEqual({result:{state:'ok',count:2,elapsedMs:18}});
    probeProvider.mockRejectedValueOnce(Error('private')).mockResolvedValueOnce({state:'private',elapsedMs:4});
    for (let i=0;i<2;i++) {
      const {response}=await call('local_demo');
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(response.end.mock.calls[0][0]).not.toContain('private');
    }
  });
  const identity = { runId: "run", projectId: "project", baseRevision: "rev", sequence: 2 };
  const pause = { ...identity, type: "pause" } as const;
  const policy = { ...identity, type: "policy", connectionId: "provider", adaptive: false, perMinute: 0 };
  const priority = { ...identity, type: "priority", nodeId: "node", priority: 5 };
  const query = { projectId: "project", minutes: 5, connectionId: "conn-1" };
  const performanceBody = (input: unknown) => JSON.stringify({ method: "getWorkflowPerformance", input });
  const receipt = {
    projectId: "project", now: 100, startedAt: 1, truncated: false, success: 1, failed: 0, cancelled: 0,
    attempts: 1, retries: 0, rateLimited: 0, perMinute: 1, queueMs: { n: 1, p50: 3, raw: "private" }, executionMs: { n: 0 },
    shared: [{ connectionId: "conn-1", querying: 1, queryLimit: 2, waiting: 1, perMinute: 10, owner: "private" }],
    connections: ["conn-1"], issues: [{ nodeId: "n", reason: "/private/token", at: 10, connectionId: "conn-1", job: "private" }],
    live: { paused: false, now: 100, nodes: [{ nodeId: "n", phase: "done", priority: 0, critical: false, prompt: "private" }],
      slots: { submitting: 0, remote: 0, polling: 0, maxSubmitting: 1, maxRemote: 2, maxPolling: 3, raw: "private" },
      connections: [{ connectionId: "conn-1", perMinute: 1, adaptive: false, limit: 1, busy: 0, state: "closed", key: "private" }] },
    project: "private",
  };

  it("rejects unscoped workflow performance requests before dispatch and only returns public fields", async () => {
    const getWorkflowPerformance = vi.fn().mockResolvedValue(receipt);
    for (const input of [null, { minutes: 5 }, ...[{ projectId: "*" }, { projectId: ["p"] }, { minutes: 2 }, { minutes: "5" },
      { workspaceId: "other" }, { projectIds: [] }, { connectionId: "../x" }, { connectionId: "constructor" }, { connectionId: null }]
      .map(fields => ({ ...query, ...fields }))]) {
      const { response, getBridge } = await invoke(performanceBody(input), { getWorkflowPerformance });
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(getBridge).not.toHaveBeenCalled();
    }
    const denied = await invoke(performanceBody(query), { getWorkflowPerformance }, { ...headers, origin: "https://other.example" });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403);
    expect(getWorkflowPerformance).not.toHaveBeenCalled();
    for (const minutes of [1, 5, 15, 60]) {
      const { response } = await invoke(performanceBody({ ...query, minutes }), { getWorkflowPerformance });
      expect(response.writeHead.mock.calls[0][0]).toBe(200);
      expect(getWorkflowPerformance).toHaveBeenLastCalledWith({ ...query, minutes });
      expect(response.end.mock.calls[0][0]).not.toContain("private");
    }
    for (const bad of [{ querying: -1 }, { waiting: 1.5 }, { queryLimit: 0 }, { connectionId: 'sk-private' }]) {
      getWorkflowPerformance.mockResolvedValueOnce({ ...receipt, shared: [{ ...receipt.shared[0], ...bad }] });
      const { response } = await invoke(performanceBody(query), { getWorkflowPerformance });
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(response.end.mock.calls[0][0]).not.toContain("private");
    }
    getWorkflowPerformance.mockResolvedValueOnce({ ...receipt, projectId: "other" }).mockRejectedValueOnce(Error("private"));
    for (let i = 0; i < 2; i++) {
      const { response } = await invoke(performanceBody(query), { getWorkflowPerformance });
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(response.end.mock.calls[0][0]).not.toContain("private");
    }
  });

  it("requires explicit workspace access before reading workflow performance", async () => {
    const getWorkflowPerformance = vi.fn().mockResolvedValue(receipt);
    const factory = vi.spyOn(canvas, "createCanvasWorkflowService").mockReturnValue({ getWorkflowPerformance } as unknown as canvas.CanvasWorkflowService);
    try {
      const deps = { jobs: createMemoryVideoStudioJobStore(), fetchImpl: vi.fn(), outputDirectory: ".", providerStore: {} as never, secrets: {} as never };
      await expect(createVideoStudioExecutionService(deps).getWorkflowPerformance(query)).rejects.toThrow();
      const execution = createVideoStudioExecutionService({ ...deps, canReadWorkflowPerformance: async id => id === "project" });
      await expect(execution.getWorkflowPerformance({ ...query, projectId: "other" })).rejects.toThrow();
      await expect(execution.getWorkflowPerformance({ ...query, minutes: 3 })).rejects.toThrow();
      expect(getWorkflowPerformance).not.toHaveBeenCalled();
      const result = await execution.getWorkflowPerformance(query);
      expect(getWorkflowPerformance).toHaveBeenCalledWith(query);
      expect(result.queueMs).toEqual({ n: 1, p50: 3 });
      expect(JSON.stringify(result)).not.toContain("private");
    } finally { factory.mockRestore(); }
  });

  it("sends only scoped performance queries via the browser bridge", async () => {
    expect(VIDEO_STUDIO_CHANNELS.getWorkflowPerformance).toBe("jarvis:videoStudio:getWorkflowPerformance");
    const request = vi.fn().mockResolvedValue(Response.json({ result: receipt }));
    vi.stubGlobal("window", { location: { protocol: "http:", hostname: "127.0.0.1" } });
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("fetch", request);
    try {
      const bridge = createStudioPreviewBridge()!;
      await expect(bridge.getWorkflowPerformance!({ ...query, minutes: 3 })).rejects.toThrow();
      expect(request).not.toHaveBeenCalled();
      await bridge.getWorkflowPerformance!(query);
      expect(JSON.parse(request.mock.calls[0][1].body)).toEqual(JSON.parse(performanceBody(query)));
    } finally { vi.unstubAllGlobals(); }
  });

  const queueBody = (input: unknown) => JSON.stringify({ method: "controlWorkflow", input });

  it("only forwards valid queue commands from the same origin and hides private failures", async () => {
    const controlWorkflow = vi.fn().mockResolvedValue({ id: "run" });
    for (const input of [pause, { ...pause, type: "resume" }, { ...pause, type: "reconcile" }, priority,
      { ...priority, priority: -5 }, policy, { ...policy, perMinute: 1 }, { ...policy, perMinute: 600, adaptive: true }]) {
      const { response } = await invoke(queueBody(input), { controlWorkflow });
      expect(response.writeHead.mock.calls[0][0]).toBe(200);
      expect(controlWorkflow).toHaveBeenLastCalledWith(input);
    }
    controlWorkflow.mockClear();
    for (const input of [null, { ...pause, type: "constructor" }, { ...pause, sequence: -1 }, { ...pause, projectId: "" },
      { ...pause, apiKey: "private-token" }, { ...policy, adaptive: 1 }, { ...policy, connectionId: " " },
      ...[-1, 0.5, 601, "1"].map(perMinute => ({ ...policy, perMinute })),
      ...[-6, 2.5, 6, "0"].map(value => ({ ...priority, priority: value }))]) {
      const { response, getBridge } = await invoke(queueBody(input), { controlWorkflow });
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(response.end.mock.calls[0][0]).not.toContain("private-token");
      expect(getBridge).not.toHaveBeenCalled();
    }
    const denied = await invoke(queueBody(pause), { controlWorkflow }, { ...headers, origin: "https://other.example" });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403);
    const unknown = await invoke(JSON.stringify({ method: "constructor", input: pause }), { controlWorkflow });
    expect(unknown.getBridge).not.toHaveBeenCalled();
    expect(controlWorkflow).not.toHaveBeenCalled();
    controlWorkflow.mockRejectedValue(Error("/private/token"));
    const failed = await invoke(queueBody(pause), { controlWorkflow });
    expect(failed.response.writeHead.mock.calls[0][0]).toBe(400);
    expect(failed.response.end.mock.calls[0][0]).not.toContain("/private/token");
    expect(controlWorkflow).toHaveBeenCalledOnce();
  });

  it("checks run ownership and snapshot version before forwarding to the scheduler", async () => {
    const run = { ...identity, id: identity.runId, project: { id: identity.projectId } };
    const controlWorkflow = vi.fn().mockResolvedValue(run);
    const getWorkflow = vi.fn().mockResolvedValue(run);
    const factory = vi.spyOn(canvas, "createCanvasWorkflowService").mockReturnValue({ getWorkflow, controlWorkflow } as unknown as canvas.CanvasWorkflowService);
    try {
      const execution = createVideoStudioExecutionService({ jobs: createMemoryVideoStudioJobStore(), fetchImpl: vi.fn(),
        outputDirectory: ".", providerStore: {} as never, secrets: {} as never });
      await expect(execution.controlWorkflow({ ...pause, sequence: -1 })).rejects.toThrow();
      expect(getWorkflow).not.toHaveBeenCalled();
      for (const changes of [{ projectId: "other" }, { baseRevision: "old" }, { sequence: 1 }, { runId: "other" }]) {
        await expect(execution.controlWorkflow({ ...pause, ...changes })).rejects.toThrow();
      }
      expect(controlWorkflow).not.toHaveBeenCalled();
      await expect(execution.controlWorkflow(pause)).resolves.toEqual(run);
      expect(controlWorkflow).toHaveBeenCalledWith(pause);
    } finally { factory.mockRestore(); }
  });

  it("uses a fixed channel and only sends the command through the browser bridge", async () => {
    expect(VIDEO_STUDIO_CHANNELS.controlWorkflow).toBe("jarvis:videoStudio:controlWorkflow");
    const request = vi.fn().mockResolvedValue(Response.json({ result: { id: "run" } }));
    vi.stubGlobal("window", { location: { protocol: "http:", hostname: "127.0.0.1" } });
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("fetch", request);
    try {
      await expect(createStudioPreviewBridge()!.controlWorkflow!(pause)).resolves.toEqual({ id: "run" });
      expect(request).toHaveBeenCalledWith("/api/jarvis/video-studio", expect.objectContaining({ method: "POST", body: queueBody(pause) }));
    } finally { vi.unstubAllGlobals(); }
  });

  it('rejects the retired cloud settings operation even for local callers',async()=>{
    const result=await invoke(JSON.stringify({method:'saveMediaStorage',input:{}}),{});
    expect(result.response.writeHead.mock.calls[0][0]).toBe(400);
    expect(String(result.response.end.mock.calls[0][0])).toContain('未知的 Studio 操作');
  });
  it('exposes only scoped evidence summaries through the same-origin allowlist', async () => {
    const listSceneReviewEvidence = vi.fn().mockResolvedValue([{ id: 'evidence', current: false }]);
    const input = { project: { id: 'p' }, nodeId: 'scene' };
    const result = await invoke(JSON.stringify({ method: 'listSceneReviewEvidence', input }), { listSceneReviewEvidence });
    expect(result.response.writeHead.mock.calls[0][0]).toBe(200);
    expect(listSceneReviewEvidence).toHaveBeenCalledWith(input);
    listSceneReviewEvidence.mockClear();
    const denied = await invoke(JSON.stringify({ method: 'listSceneReviewEvidence', input }), { listSceneReviewEvidence }, { ...headers, origin: 'https://evil.example' });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403);
    expect(listSceneReviewEvidence).not.toHaveBeenCalled();
    const failed = await invoke(JSON.stringify({ method: 'listSceneReviewEvidence', input }), { listSceneReviewEvidence: async () => { throw Error('/private/secret'); } });
    expect(failed.response.writeHead.mock.calls[0][0]).toBe(400);
    expect(String(failed.response.end.mock.calls[0][0])).not.toContain('/private/secret');
  });
  it.each(['getCodexReconnect','inspectLibTVJob','recoverLibTVJob','getSceneStartState','getProviderLayout','updateProviderLayout','startNodeAgentTask','getNodeAgentTask','cancelNodeAgentTask','startFullSceneAutomation','getFullSceneAutomation','cancelFullSceneAutomation','deleteStoredProject', 'finishStoredProjectDeletion', 'recordMediaEvidence', 'reviewMediaEvidence', 'getBlenderGatewayStatus', 'captureBlenderEvidence', 'reviewBlenderEvidence'] as const)('protects %s with the same-origin boundary', async method => {
    const handler = vi.fn().mockResolvedValue({ evidenceId: 'test' });
    const input = { nodeId: 'video' };
    const result = await invoke(JSON.stringify({ method, input }), { [method]: handler });
    expect(result.response.writeHead.mock.calls[0][0]).toBe(200);
    expect(handler).toHaveBeenCalledWith(input);
    handler.mockClear();
    const denied = await invoke(JSON.stringify({ method, input }), { [method]: handler }, { ...headers, origin: 'https://other.example' });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });
  it.each(['getProviderLayout','updateProviderLayout','startNodeAgentTask','getNodeAgentTask','cancelNodeAgentTask','startFullSceneAutomation','getFullSceneAutomation','cancelFullSceneAutomation'] as const)('redacts private errors for %s and never retries the task',async method=>{
    const handler=vi.fn().mockRejectedValue(Error('/private/secret-token-state'));
    const failed=await invoke(JSON.stringify({method,input:{projectId:'p'}}),{[method]:handler});
    expect(failed.response.writeHead.mock.calls[0][0]).toBe(400);
    expect(String(failed.response.end.mock.calls[0][0])).not.toContain('/private/secret');expect(handler).toHaveBeenCalledTimes(1);
  });
  it('returns a safe task conflict code without echoing private payloads or retrying', async () => {
    const handler = vi.fn().mockRejectedValue(Error('NODE_AGENT_TASK_BUSY'));
    const result = await invoke(JSON.stringify({ method: 'startNodeAgentTask', input: { projectId: 'p' } }), { startNodeAgentTask: handler });
    expect(result.response.writeHead.mock.calls[0][0]).toBe(409); expect(String(result.response.end.mock.calls[0][0])).toContain('NODE_AGENT_TASK_BUSY'); expect(handler).toHaveBeenCalledOnce();
  });
  it('gives a safe capacity message without starting a retry or leaking storage paths', async () => {
    const askPiStudioAgent = vi.fn().mockRejectedValue(Object.assign(Error('/private/evidence/full'), { code: 'SCENE_REVIEW_CAPACITY' }));
    const result = await invoke(JSON.stringify({ method: 'askPiStudioAgent', input: {} }), { askPiStudioAgent });
    expect(result.response.writeHead.mock.calls[0][0]).toBe(400);
    const body = String(result.response.end.mock.calls[0][0]);
    expect(body).toContain('容量上限');
    expect(body).not.toContain('/private/evidence');
    expect(askPiStudioAgent).toHaveBeenCalledOnce();
  });
  it('exposes reference image upload only through the same-origin allowlist', async () => {
    const uploadReferenceImage = vi.fn().mockResolvedValue({ assetId: 'image', localUri: '/api/jarvis/studio-image/p/reference_images/a.png' });
    const input = { projectId: 'p', approved: true, base64: 'fake' };
    const allowed = await invoke(JSON.stringify({ method: 'uploadReferenceImage', input }), { uploadReferenceImage });
    expect(allowed.response.writeHead.mock.calls[0][0]).toBe(200); expect(uploadReferenceImage).toHaveBeenCalledWith(input);
    uploadReferenceImage.mockClear();
    const denied = await invoke(JSON.stringify({ method: 'uploadReferenceImage', input }), { uploadReferenceImage }, { ...headers, origin: 'https://evil.example' });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403); expect(uploadReferenceImage).not.toHaveBeenCalled();
  });
  it('accepts a reference image request larger than 8 MB within the expanded media request budget', async () => {
    const uploadReferenceImage = vi.fn().mockResolvedValue({ assetId: 'image' });
    const input = { projectId: 'p', approved: true, base64: 'a'.repeat(13 * 1024 * 1024) };
    const allowed = await invoke(JSON.stringify({ method: 'uploadReferenceImage', input }), { uploadReferenceImage });
    expect(allowed.response.writeHead.mock.calls[0][0]).toBe(200);
    expect(uploadReferenceImage).toHaveBeenCalledWith(input);
  });
  it("accepts only same-origin JSON POST requests with a custom header", () => {
    expect(studioPreviewRequestAllowed({ method: "POST", headers }, host)).toBe(true);
    for (const changes of [{ host: "evil.example" }, { origin: "https://evil.example" }, { origin: undefined }, { "x-jarvis-studio": undefined }, { "sec-fetch-site": "cross-site" }, { "content-type": "text/plain" }]) {
      expect(studioPreviewRequestAllowed({ method: "POST", headers: { ...headers, ...changes } }, host)).toBe(false);
    }
    expect(studioPreviewRequestAllowed({ method: "GET", headers }, host)).toBe(false);
  });
  async function invoke(body: string, bridge: Partial<VideoStudioBridge>, requestHeaders = headers) {
    const request = Object.assign(Readable.from([Buffer.from(body)]), { method: "POST", headers: requestHeaders }) as unknown as IncomingMessage;
    const response = { writeHead: vi.fn(), end: vi.fn() };
    const getBridge = vi.fn(() => bridge as VideoStudioBridge);
    await handleStudioPreviewRequest(request, response as unknown as ServerResponse, host, getBridge);
    return { response, getBridge };
  }
  it("returns Native-only workspace guidance through the protected status endpoint", async () => {
    const status = vi.fn(() => getPiWorkspaceStatus("/private/server/root", false));
    const result = await invoke(JSON.stringify({ method: "getPiWorkspaceStatus" }), { getPiWorkspaceStatus: status });
    expect(result.response.writeHead.mock.calls[0][0]).toBe(200);
    expect(String(result.response.end.mock.calls[0][0])).toContain("native_required");
    expect(String(result.response.end.mock.calls[0][0])).not.toContain("/private/server/root");
    status.mockClear();
    const denied = await invoke(JSON.stringify({ method: "getPiWorkspaceStatus" }), { getPiWorkspaceStatus: status }, { ...headers, origin: "https://evil.example" });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403); expect(status).not.toHaveBeenCalled();
  });
  it("dispatches paged project catalog through the same-origin boundary", async () => {
    const loadProjectCatalog = vi.fn().mockResolvedValue({ projects: [], total: 0, offset: 0, limit: 12, warnings: [] });
    const input = { query: "故事", offset: 12, limit: 12 };
    const allowed = await invoke(JSON.stringify({ method: "loadProjectCatalog", input }), { loadProjectCatalog });
    expect(allowed.response.writeHead.mock.calls[0][0]).toBe(200); expect(loadProjectCatalog).toHaveBeenCalledWith(input);
    loadProjectCatalog.mockClear();
    const denied = await invoke(JSON.stringify({ method: "loadProjectCatalog", input }), { loadProjectCatalog }, { ...headers, origin: "https://evil.example" });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403); expect(loadProjectCatalog).not.toHaveBeenCalled();
  });
  it("dispatches a whitelisted operation", async () => {
    const listProviders = vi.fn(async () => []);
    const { response } = await invoke(JSON.stringify({ method: "listProviders" }), { listProviders });
    expect(listProviders).toHaveBeenCalledOnce();
    expect(response.end).toHaveBeenCalledWith('{"result":[]}');
  });
  it("dispatches keyframe analysis only through the local bridge allowlist", async () => {
    const analyzeShot = vi.fn().mockResolvedValue({ summary: "No issue", issues: [] });
    const input = { connectionId: "deepseek", modelId: "deepseek-flash", confirmedImageInput: true, frames: [] };
    const allowed = await invoke(JSON.stringify({ method: "analyzeShot", input }), { analyzeShot });
    expect(allowed.response.writeHead.mock.calls[0][0]).toBe(200); expect(analyzeShot).toHaveBeenCalledWith(input);
    analyzeShot.mockClear();
    const denied = await invoke(JSON.stringify({ method: "analyzeShot", input }), { analyzeShot }, { ...headers, origin: "https://evil.example" });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403); expect(analyzeShot).not.toHaveBeenCalled();
  });
  it("keeps next-shot context and drafting behind the same-origin allowlist", async () => {
    for (const method of ["getShotContinuationContext", "draftShotContinuation"] as const) {
      const action = vi.fn().mockResolvedValue({}); const bridge = { [method]: action } as Partial<VideoStudioBridge>;
      const allowed = await invoke(JSON.stringify({ method, input: { nodeId: "shot1" } }), bridge);
      expect(allowed.response.writeHead.mock.calls[0][0]).toBe(200);
      expect(action).toHaveBeenCalledOnce(); action.mockClear();
      const denied = await invoke(JSON.stringify({ method, input: {} }), bridge, { ...headers, origin: "https://evil.example" });
      expect(denied.response.writeHead.mock.calls[0][0]).toBe(403); expect(action).not.toHaveBeenCalled();
    }
  });
  it("exposes autonomous reads through the same local allowlist without invoking generation", async () => {
    const listAutonomousNodes = vi.fn(async () => []);
    const { response } = await invoke(JSON.stringify({ method: "listAutonomousNodes", input: "project" }), { listAutonomousNodes });
    expect(listAutonomousNodes).toHaveBeenCalledWith("project");
    expect(response.writeHead.mock.calls[0][0]).toBe(200);
  });
  it("rejects retired Blender execution even for same-origin callers", async () => {
    const startBlenderRender = vi.fn(async () => ({ id: "blender_job", status: "queued" }));
    const input = { project: {}, nodeId: "render", approved: true };
    const { response } = await invoke(JSON.stringify({ method: "startBlenderRender", input }), { startBlenderRender } as unknown as Partial<VideoStudioBridge>);
    expect(startBlenderRender).not.toHaveBeenCalled();
    expect(response.writeHead.mock.calls[0][0]).toBe(400);
    startBlenderRender.mockClear();
    const forbidden = await invoke(JSON.stringify({ method: "startBlenderRender", input }), { startBlenderRender } as unknown as Partial<VideoStudioBridge>, { ...headers, origin: "https://evil.example" });
    expect(forbidden.response.writeHead.mock.calls[0][0]).toBe(403);
    expect(startBlenderRender).not.toHaveBeenCalled();
  });
  it("rejects every retired Image Blaster method before invoking handlers", async () => {
    for (const method of ["getImageBlasterDraft", "saveImageBlasterDraft", "importImageBlasterSource", "getImageBlasterStatus", "setImageBlasterKey", "startImageBlaster", "listImageBlasterJobs", "pollImageBlaster", "cancelImageBlaster", "getImageBlasterApprovals", "resolveImageBlasterApproval"]) {
      const handler = vi.fn().mockResolvedValue(undefined);
      const bridge = { [method]: handler } as Partial<VideoStudioBridge>;
      const allowed = await invoke(JSON.stringify({ method, input: { projectId: "p" } }), bridge);
      expect(allowed.response.writeHead.mock.calls[0][0]).toBe(400);
      expect(handler).not.toHaveBeenCalled();
      handler.mockClear();
      const forbidden = await invoke(JSON.stringify({ method, input: { projectId: "p" } }), bridge, { ...headers, origin: "https://evil.example" });
      expect(forbidden.response.writeHead.mock.calls[0][0]).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    }
  });
  it("redacts Image Blaster validation errors including submitted keys", async () => {
    const result = await invoke(JSON.stringify({ method: "setImageBlasterKey", input: { key: "secret-key" } }), { setImageBlasterKey: vi.fn().mockRejectedValue(new Error("secret-key")) });
    expect(result.response.writeHead.mock.calls[0][0]).toBe(400);
    expect(String(result.response.end.mock.calls[0][0])).not.toContain("secret-key");
  });
  it("loads and appends chat only through the same-origin allowlist", async () => {
    const loadStudioChat = vi.fn().mockResolvedValue({ messages: [], hasMore: false });
    const appendStudioChat = vi.fn().mockResolvedValue(undefined);
    const reading = await invoke(JSON.stringify({ method: "loadStudioChat", input: { projectId: "p" } }), { loadStudioChat });
    expect(reading.response.writeHead.mock.calls[0][0]).toBe(200); expect(loadStudioChat).toHaveBeenCalledWith({ projectId: "p" });
    const input = { projectId: "p", messages: [{ id: "m", role: "user", text: "hello" }] };
    const writing = await invoke(JSON.stringify({ method: "appendStudioChat", input }), { appendStudioChat });
    expect(writing.response.writeHead.mock.calls[0][0]).toBe(200); expect(appendStudioChat).toHaveBeenCalledWith(input);
    appendStudioChat.mockClear();
    const denied = await invoke(JSON.stringify({ method: "appendStudioChat", input }), { appendStudioChat }, { ...headers, origin: "https://evil.example" });
    expect(denied.response.writeHead.mock.calls[0][0]).toBe(403); expect(appendStudioChat).not.toHaveBeenCalled();
  });
  it("rejects prototype methods and cross-origin callers before touching services", async () => {
    for (const method of ["__proto__", "constructor", "toString"]) {
      const { response, getBridge } = await invoke(JSON.stringify({ method }), {});
      expect(response.writeHead.mock.calls[0][0]).toBe(400);
      expect(getBridge).not.toHaveBeenCalled();
    }
    const { response, getBridge } = await invoke('{"method":"listProviders"}', {}, { ...headers, origin: "https://evil.example" });
    expect(response.writeHead.mock.calls[0][0]).toBe(403);
    expect(getBridge).not.toHaveBeenCalled();
  });
  it("does not echo key-bearing validation errors", async () => {
    const { response } = await invoke('{"method":"saveProvider","input":{}}', { saveProvider: vi.fn(async () => { throw new Error("secret-test-key"); }) });
    expect(response.writeHead.mock.calls[0][0]).toBe(400);
    expect(String(response.end.mock.calls[0][0])).not.toContain("secret-test-key");
  });
  it("returns actionable messages for missing provider secrets and stale bindings", async () => {
    const missingSecret = await invoke('{"method":"submitNode","input":{}}', { submitNode: vi.fn(async () => { throw new Error("Provider secret is unavailable."); }) });
    expect(String(missingSecret.response.end.mock.calls[0][0])).toContain("API Key 不可用");
    const staleBinding = await invoke('{"method":"submitNode","input":{}}', { submitNode: vi.fn(async () => { throw new Error("Provider connection old-provider was not found."); }) });
    expect(String(staleBinding.response.end.mock.calls[0][0])).toContain("模型连接或模型已不存在");
    const discoveryFailure = await invoke('{"method":"discoverModels","input":"deepseek"}', { discoverModels: vi.fn(async () => { throw new Error("Provider discovery request failed."); }) });
    expect(String(discoveryFailure.response.end.mock.calls[0][0])).toContain("DeepSeek 模型目录读取失败");
  });
  it("bounds request bodies", async () => {
    const { response, getBridge } = await invoke("x".repeat(2 * 1024 * 1024 + 1), {});
    expect(response.writeHead.mock.calls[0][0]).toBe(413);
    expect(getBridge).not.toHaveBeenCalled();
  });
});
