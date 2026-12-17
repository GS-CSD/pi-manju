import { describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createPiSystemToolRegistry, sanitizePiToolResult } from "../agent/tools/systemTools";
import { PiToolError } from "../agent/tools/errors";
const context = () => ({ requestId: "request", signal: new AbortController().signal, project: createEmptyVideoProject({ id: "project", title: "Pi test", prompt: "Product ad", createdAt: "2026-09-17T00:00:00.000Z", initialRevisionId: "rev" }) });
describe("Pi system tool registry", () => {
  it("reports actual readiness separately from approval and user control", () => {
    const registry = createPiSystemToolRegistry({ studio_jobs_list: async () => [] });
    const list = registry.list();
    expect(new Set(list.map(tool => tool.name)).size).toBe(list.length);
    expect(list.find(tool => tool.name === "studio_jobs_list")?.availability).toBe("ready");
    expect(list.find(tool => tool.name === "system_terminal_run")?.availability).toBe("approval_not_connected");
    expect(list.find(tool => tool.name === "system_permission_resolve")?.availability).toBe("user_only");
    expect(list.find(tool => tool.name === "system_memory_get")?.availability).toBe("not_connected");
  });
  it("executes a registered backend and records a value-free audit", async () => {
    const handler = vi.fn().mockResolvedValue({ title: "actual backend result" });
    const registry = createPiSystemToolRegistry({ studio_project_get: handler });
    expect(await registry.execute("studio_project_get", {}, context())).toEqual({ status: "completed", result: { title: "actual backend result" } });
    expect(handler).toHaveBeenCalledOnce(); expect(registry.audit("request")[0].status).toBe("completed");
    expect(JSON.stringify(registry.audit())).not.toContain("actual backend result");
  });
  it("never executes write or credential handlers even if supplied", async () => {
    const handler = vi.fn(); const registry = createPiSystemToolRegistry({ studio_node_submit: handler, system_permission_resolve: handler });
    expect(await registry.execute("studio_node_submit", {}, context())).toMatchObject({ status: "approval_not_connected" });
    expect(await registry.execute("system_permission_resolve", {}, context())).toMatchObject({ status: "user_only" });
    expect(handler).not.toHaveBeenCalled();
  });
  it("rejects unknown names and context/project injection", async () => {
    const handler = vi.fn(); const registry = createPiSystemToolRegistry({ studio_jobs_list: handler });
    expect(await registry.execute("__proto__", {}, context())).toMatchObject({ status: "unknown_tool" });
    expect(await registry.execute("studio_jobs_list", { projectId: "other" }, context())).toMatchObject({ status: "failed" });
    expect(handler).not.toHaveBeenCalled();
  });
  it("does not return raw provider failures, secrets or asset URLs", async () => {
    const registry = createPiSystemToolRegistry({ studio_project_get: async () => { throw Error("Bearer sk-private-secret-value"); } });
    const value = JSON.stringify(await registry.execute("studio_project_get", {}, context()));
    expect(value).not.toContain("sk-private");
    const sanitized = JSON.stringify(sanitizePiToolResult({ apiKey: "private", nested: { headers: { Authorization: "secret" }, rawMetadata: { key: "secret" }, uri: "https://private.example/path?signature=secret" } }));
    expect(sanitized).not.toContain("signature"); expect(sanitized).not.toContain("private.example"); expect(sanitized).not.toContain('"private"');
  });
  it("exposes running status before completion and keeps stable value-free call identity", async () => {
    let finish!: (value: unknown) => void;
    const registry = createPiSystemToolRegistry({ studio_project_get: () => new Promise(resolve => { finish = resolve; }) });
    const pending = registry.execute("studio_project_get", {}, context());
    const running = registry.audit()[0];
    expect(running.status).toBe("running"); expect(running.durationMs).toBeUndefined();
    finish({ privateResult: "result-not-in-audit" }); await pending;
    expect(registry.audit()[0]).toMatchObject({ id: running.id, status: "completed", durationMs: expect.any(Number) });
    expect(JSON.stringify(registry.audit())).not.toContain("result-not-in-audit");
  });
  it("records unknown and cancelled requests truthfully", async () => {
    const registry = createPiSystemToolRegistry(); const ctx = context(), controller = new AbortController();
    await registry.execute("invented_tool", {}, ctx);
    expect(registry.audit()[0]).toMatchObject({ tool: "unknown_tool", status: "unknown_tool" });
    controller.abort(); ctx.signal = controller.signal;
    await registry.execute("studio_project_get", {}, ctx);
    expect(registry.audit()[0].status).toBe("cancelled");
  });
  it("uses host-owned messages, not altered error text or arbitrary error codes", async () => {
    const error = new PiToolError("workspace_path_denied"); error.message = "PRIVATE altered message";
    const registry = createPiSystemToolRegistry({ system_workspace_get: async () => { throw error; } });
    const result = await registry.execute("system_workspace_get", {}, context());
    expect(result).toMatchObject({ status: "failed", code: "workspace_path_denied" });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    const unknown = createPiSystemToolRegistry({ system_workspace_get: async () => { throw Object.assign(Error("PRIVATE"), { code: "workspace_path_denied" }); } });
    const unknownResult = await unknown.execute("system_workspace_get", {}, context());
    expect(unknownResult).toMatchObject({status:"failed",code:"tool_execution_failed"});
    expect(JSON.stringify(unknownResult)).not.toContain("PRIVATE");
  });
  it("does not execute cancelled requests", async () => {
    const handler = vi.fn(); const registry = createPiSystemToolRegistry({ studio_project_get: handler }); const ctx = context(); const controller = new AbortController(); controller.abort(); ctx.signal = controller.signal;
    expect(await registry.execute("studio_project_get", {}, ctx)).toMatchObject({ status: "cancelled" }); expect(handler).not.toHaveBeenCalled();
  });
});

it('derives worker fields and source budgets from the host contract without sharing mutable descriptors',()=>{
  const registry=createPiSystemToolRegistry();
  const catalog=registry.list();
  const scene=catalog.find(tool=>tool.name==='studio_web_scene_draft')!;
  expect(scene.parameters).toMatchObject({required:['planJson'],properties:{planJson:{maxLength:256000},nodeId:{maxLength:200}}});
  expect(scene.resultMaxBytes).toBe(256*1024);
  const read=catalog.find(tool=>tool.name==='studio_script_read')!;
  expect(read.parameters).toMatchObject({properties:{startLine:{maxLength:6}}});
  expect(read.resultMaxBytes).toBeUndefined();
  scene.parameters.required=[];
  expect(registry.list().find(tool=>tool.name===scene.name)?.parameters.required).toEqual(['planJson']);
});
