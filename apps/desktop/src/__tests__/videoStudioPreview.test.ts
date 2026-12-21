// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleStudioPreviewRequest, studioPreviewRequestAllowed } from "../videoStudioPreview";
import type { VideoStudioBridge } from "../videoStudioBridge";
import { getPiWorkspaceStatus } from "../agent/tools/workspaceTools";

const host = "127.0.0.1:62840";
const headers = { host, origin: `http://${host}`, "content-type": "application/json", "x-jarvis-studio": "1", "sec-fetch-site": "same-origin" };
describe("local Studio preview boundary", () => {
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
