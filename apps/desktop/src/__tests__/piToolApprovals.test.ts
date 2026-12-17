// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createPiToolApprovals } from "../agent/tools/approvals";
import { createPiSystemToolRegistry } from "../agent/tools/systemTools";
const context = () => ({ requestId: "request", signal: new AbortController().signal,
  project: createEmptyVideoProject({ id: "project", title: "Test", prompt: "Test", initialRevisionId: "rev", createdAt: "2026-01-01T00:00:00Z" }) });
afterEach(() => { vi.useRealTimers(); });
describe("Pi single-call approval", () => {
  it("waits for trusted UI approval, binds exact args, executes once, returns real result", async () => {
    const approvals = createPiToolApprovals(); const handler = vi.fn().mockResolvedValue({ cancelled: true });
    const registry = createPiSystemToolRegistry({ studio_job_cancel: handler }, { approve: (...args) => approvals.request(...args) });
    expect(registry.list().find(t => t.name === "studio_job_cancel")?.availability).toBe("approval_ready");
    const input = { id: "job1" }; const ctx = context();
    const execution = registry.execute("studio_job_cancel", input, ctx); input.id = "job2";
    const pending = approvals.list("project")[0];
    expect(pending.input).toEqual({ id: "job1" }); expect(handler).not.toHaveBeenCalled();
    expect(() => approvals.resolve({ id: pending.id, projectId: "other", baseRevision: "rev", decision: "approve" })).toThrow();
    expect(() => approvals.resolve({ id: pending.id, projectId: "project", baseRevision: "stale", decision: "approve" })).toThrow();
    approvals.resolve({ id: pending.id, projectId: "project", baseRevision: "rev", decision: "approve" });
    expect(await execution).toEqual({ status: "completed", result: { cancelled: true } });
    expect(handler).toHaveBeenCalledTimes(1); expect(handler.mock.calls[0][0]).toEqual({ id: "job1" });
    expect(() => approvals.resolve({ id: pending.id, projectId: "project", baseRevision: "rev", decision: "approve" })).toThrow();
  });
  it("rejection, cancellation and disposal never execute handler", async () => {
    for (const action of ["reject", "cancel", "dispose"]) {
      const approvals = createPiToolApprovals(); const handler = vi.fn(); const controller = new AbortController();
      const ctx = { ...context(), signal: controller.signal };
      const registry = createPiSystemToolRegistry({ studio_job_poll: handler }, { approve: (...args) => approvals.request(...args) });
      const execution = registry.execute("studio_job_poll", { id: "job" }, ctx); const pending = approvals.list("project")[0];
      if (action === "reject") approvals.resolve({ id: pending.id, projectId: "project", baseRevision: "rev", decision: "reject" });
      else if (action === "cancel") controller.abort(); else approvals.dispose();
      expect(await execution).toMatchObject({ status: action === "cancel" ? "cancelled" : "denied" });
      expect(handler).not.toHaveBeenCalled(); expect(approvals.list("project")).toEqual([]);
    }
  });
  it("reports expiry separately from rejection and never calls the backend", async () => {
    vi.useFakeTimers();
    const approvals = createPiToolApprovals(), handler = vi.fn();
    const registry = createPiSystemToolRegistry({ studio_job_poll: handler }, { approve: (...args) => approvals.request(...args) });
    const execution = registry.execute("studio_job_poll", { id: "job" }, context());
    const item = approvals.list("project")[0];
    expect(Date.parse(item.expiresAt) - Date.parse(item.createdAt)).toBe(90_000);
    await vi.advanceTimersByTimeAsync(89_999);
    expect(registry.audit()[0].status).toBe("awaiting_approval");
    await vi.advanceTimersByTimeAsync(1);
    expect(await execution).toMatchObject({ status: "approval_expired" });
    expect(registry.audit()[0]).toMatchObject({ status: "approval_expired", durationMs: 90_000 });
    expect(handler).not.toHaveBeenCalled(); expect(approvals.list("project")).toEqual([]);
  });
  it("checks the actual deadline even when timer callbacks have not fired", async () => {
    vi.useFakeTimers();
    const approvals = createPiToolApprovals(), task = approvals.request("studio_job_poll", "Poll", { id: "job" }, context());
    const item = approvals.list("project")[0];
    vi.setSystemTime(Date.parse(item.expiresAt));
    expect(() => approvals.resolve({ id: item.id, projectId: "project", baseRevision: "rev", decision: "approve" })).toThrow("expired");
    expect(await task).toEqual({ decision: "expired" }); expect(approvals.list("project")).toEqual([]);
  });
  it("cleans up stale items on reads and cannot reopen a disposed approval service", async () => {
    vi.useFakeTimers();
    const approvals = createPiToolApprovals(), pending = approvals.request("tool", "Label", {}, context());
    const item = approvals.list("project")[0];
    vi.setSystemTime(Date.parse(item.expiresAt));
    expect(approvals.list("project")).toEqual([]); expect(await pending).toEqual({ decision: "expired" });
    approvals.dispose();
    expect(await approvals.request("tool", "Label", {}, context())).toEqual({ decision: "disposed" });
    expect(approvals.list("project")).toEqual([]);
  });
  it("rejects extra decision fields and unexpected truthy approval results", async () => {
    const approvals = createPiToolApprovals(), pending = approvals.request("tool", "Label", {}, context());
    const item = approvals.list("project")[0];
    expect(() => approvals.resolve({ id: item.id, projectId: "project", baseRevision: "rev", decision: "approve", bypass: true } as never)).toThrow();
    approvals.dispose(); await pending;
    const handler = vi.fn();
    const registry = createPiSystemToolRegistry({ studio_job_poll: handler }, { approve: async () => ({ unexpected: true } as unknown as { decision: "approved" }) });
    expect(await registry.execute("studio_job_poll", { id: "job" }, context())).toMatchObject({ status: "denied" });
    expect(handler).not.toHaveBeenCalled();
  });
  it("validates arguments before approval and keeps user control tools non-executable", async () => {
    const approve = vi.fn().mockResolvedValue(true); const handler = vi.fn();
    const registry = createPiSystemToolRegistry({ studio_job_cancel: handler, system_permission_resolve: handler }, { approve });
    expect(await registry.execute("studio_job_cancel", { id: "job", projectId: "other" }, context())).toMatchObject({ status: "failed" });
    expect(await registry.execute("system_permission_resolve", {}, context())).toMatchObject({ status: "user_only" });
    expect(handler).not.toHaveBeenCalled(); expect(approve).not.toHaveBeenCalled();
  });
});
