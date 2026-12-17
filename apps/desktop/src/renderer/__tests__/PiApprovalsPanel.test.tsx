// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PiApprovalsPanel } from "../videoStudio/agents/PiApprovalsPanel";
import type { VideoStudioBridge } from "../../videoStudioBridge";
const item = { id: "approval", requestId: "request", projectId: "project", baseRevision: "rev", tool: "studio_job_cancel", label: "取消生成任务", input: { id: "job1" }, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 90_000).toISOString() };
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("Pi approval UI", () => {
  it("shows exact arguments and sends trusted project/revision-bound decision", async () => {
    const resolve = vi.fn().mockResolvedValue(undefined);
    const bridge = { getPiToolApprovals: vi.fn().mockResolvedValue([item]), resolvePiToolApproval: resolve } as unknown as VideoStudioBridge;
    render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="request" />);
    const approve = await screen.findByRole("button", { name: "批准本次执行" });
    expect(screen.getByText(/job1/)).toBeTruthy(); expect(resolve).not.toHaveBeenCalled();
    fireEvent.click(approve);
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ id: "approval", projectId: "project", baseRevision: "rev", decision: "approve" }));
  });
  it("counts down and disables approval when the deadline passes", async () => {
    vi.useFakeTimers();
    const expiring = { ...item, expiresAt: new Date(Date.now() + 2000).toISOString() };
    const resolve = vi.fn().mockResolvedValue(undefined);
    const bridge = { getPiToolApprovals: vi.fn().mockResolvedValue([expiring]), resolvePiToolApproval: resolve } as unknown as VideoStudioBridge;
    render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="request" />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("审批剩余 2 秒；超时不会执行。")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect((screen.getByRole("button", { name: "批准本次执行" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "批准本次执行" })); expect(resolve).not.toHaveBeenCalled();
    expect(screen.getByText(/审批已过期，不能批准/)).toBeTruthy();
  });
  it("fails closed for missing deadlines from old services", async () => {
    const resolve = vi.fn();
    const bridge = { getPiToolApprovals: vi.fn().mockResolvedValue([{ ...item, expiresAt: undefined }]), resolvePiToolApproval: resolve } as unknown as VideoStudioBridge;
    render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="request" />);
    const approve = await screen.findByRole("button", { name: "批准本次执行" });
    expect((approve as HTMLButtonElement).disabled).toBe(true); fireEvent.click(approve); expect(resolve).not.toHaveBeenCalled();
  });
  it("keeps rejection feedback after the request finishes", async () => {
    const bridge = { getPiToolApprovals: vi.fn().mockResolvedValue([item]), resolvePiToolApproval: vi.fn().mockResolvedValue(undefined) } as unknown as VideoStudioBridge;
    const { rerender } = render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="request" />);
    fireEvent.click(await screen.findByRole("button", { name: "拒绝" }));
    await screen.findByText("已拒绝本次请求，这次工具不会执行。Agent 将收到拒绝结果。");
    rerender(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active={false} requestId="request" />);
    expect(screen.getByRole("status").textContent).toContain("已拒绝");
  });
  it("blocks double decisions and ignores a late failure from an old request", async () => {
    let fail!: (error: Error) => void;
    const resolve = vi.fn().mockImplementation(() => new Promise((_ok, reject) => { fail = reject; }));
    const get = vi.fn().mockResolvedValue([item]);
    const bridge = { getPiToolApprovals: get, resolvePiToolApproval: resolve } as unknown as VideoStudioBridge;
    const { rerender } = render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="request" />);
    const approve = await screen.findByRole("button", { name: "批准本次执行" });
    act(() => { fireEvent.click(approve); fireEvent.click(approve); });
    expect(resolve).toHaveBeenCalledOnce();
    get.mockResolvedValue([{ ...item, id: "new", requestId: "next", label: "新请求" }]);
    rerender(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="next" />);
    await screen.findByText("新请求");
    await act(async () => { fail(Error("old private failure")); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect((screen.getByRole("button", { name: "批准本次执行" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("does not resurrect a settled approval from a delayed queue response", async () => {
    vi.useFakeTimers();
    let release!: (rows: unknown[]) => void;
    const get = vi.fn().mockResolvedValueOnce([item]).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const bridge = { getPiToolApprovals: get, resolvePiToolApproval: vi.fn().mockResolvedValue(undefined) } as unknown as VideoStudioBridge;
    render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="request" />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    fireEvent.click(screen.getByRole("button", { name: "批准本次执行" }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("status").textContent).toContain("已批准");
    await act(async () => { release([item]); });
    expect(screen.queryByRole("button", { name: "批准本次执行" })).toBeNull();
  });
  it("clears a transient queue error after a successful refresh", async () => {
    vi.useFakeTimers();
    const bridge = { getPiToolApprovals: vi.fn().mockRejectedValueOnce(Error("private")).mockResolvedValue([item]), resolvePiToolApproval: vi.fn() } as unknown as VideoStudioBridge;
    render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="rev" active requestId="request" />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("alert").textContent).toContain("审批队列读取失败");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.queryByRole("alert")).toBeNull(); expect(screen.getByRole("button", { name: "批准本次执行" })).toBeTruthy();
  });
  it("blocks stale snapshot approval but permits rejection", async () => {
    const resolve = vi.fn().mockResolvedValue(undefined);
    const bridge = { getPiToolApprovals: vi.fn().mockResolvedValue([item]), resolvePiToolApproval: resolve } as unknown as VideoStudioBridge;
    render(<PiApprovalsPanel bridge={bridge} projectId="project" revision="new" active requestId="request" />);
    const approve = await screen.findByRole("button", { name: "批准本次执行" });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ id: "approval", projectId: "project", baseRevision: "new", decision: "reject" }));
  });
});
