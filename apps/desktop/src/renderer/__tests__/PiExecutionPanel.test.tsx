import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { PiExecutionPanel } from "../videoStudio/agents/PiExecutionPanel";
import type { PiToolAudit } from "../../agent/tools/systemTools";
const row = (requestId = "request", status = "awaiting_approval"): PiToolAudit => ({ id: `${requestId}:1`, requestId, tool: "system_file_read", status, timestamp: "2026-09-17T00:00:00Z", startedAt: "2026-09-17T00:00:00Z" });
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("Pi execution panel", () => {
  it("attaches host execution references once per call, including after cancellation", async () => {
    vi.useFakeTimers();
    const execution = { kind: "workflow" as const, id: "workflow", projectId: "project", baseRevision: "rev" };
    const getPiToolAudit = vi.fn().mockResolvedValue([{ ...row("request", "cancelled"), tool: "studio_workflow_start", execution }, { ...row("other", "completed"), execution }]);
    const onExecution = vi.fn();
    render(<PiExecutionPanel bridge={{ getPiToolAudit } as unknown as VideoStudioBridge} requestId="request" active onExecution={onExecution} />);
    await act(async () => { await Promise.resolve(); });
    expect(onExecution).toHaveBeenCalledTimes(1);
    expect(onExecution).toHaveBeenCalledWith(execution);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(onExecution).toHaveBeenCalledTimes(1);
  });
  it("shows this request's live approval status and excludes other requests", async () => {
    const getPiToolAudit = vi.fn().mockResolvedValue([row(), { ...row("other"), tool: "private_other_project" }]);
    render(<PiExecutionPanel bridge={{ getPiToolAudit } as unknown as VideoStudioBridge} requestId="request" active />);
    await screen.findByText("等待你的批准");
    expect(getPiToolAudit).toHaveBeenCalledWith("request"); expect(screen.queryByText("private_other_project")).toBeNull();
    expect(screen.getByLabelText("Pi 工具执行记录").getAttribute("open")).toBe("");
  });
  it("shows the latest host call first with its readable label, duration, and failure count", async () => {
    const getPiToolAudit=vi.fn().mockResolvedValue([
      {...row("request","failed"),id:"new",label:"读取当前节点",durationMs:1400},
      {...row("request","completed"),id:"old",label:"查询画布"}
    ]);
    render(<PiExecutionPanel bridge={{getPiToolAudit} as unknown as VideoStudioBridge} requestId="request" active={false}/>);
    await screen.findByText("1 次失败");
    expect(screen.getAllByText(/^(读取当前节点|查询画布)$/).map(el=>el.textContent)).toEqual(["读取当前节点","查询画布"]);
    expect(screen.getByText("1.4 秒")).toBeTruthy();
  });
  it("polls active executions and displays their completed duration", async () => {
    vi.useFakeTimers();
    const getPiToolAudit = vi.fn().mockResolvedValueOnce([row()]).mockResolvedValue([{ ...row("request", "completed"), durationMs: 123 }]);
    render(<PiExecutionPanel bridge={{ getPiToolAudit } as unknown as VideoStudioBridge} requestId="request" active />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("等待你的批准")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText("已完成")).toBeTruthy(); expect(screen.getByText(/123 ms/)).toBeTruthy();
  });
  it("retains final results when inactive, with the details collapsed", async () => {
    const getPiToolAudit = vi.fn().mockResolvedValue([{ ...row("request", "completed"), durationMs: 100 }]);
    render(<PiExecutionPanel bridge={{ getPiToolAudit } as unknown as VideoStudioBridge} requestId="request" active={false} />);
    await screen.findByText("已完成");
    const details = screen.getByLabelText("Pi 工具执行记录");
    expect(details.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByText("本轮工具执行 · 1 次调用"));
    expect(screen.getByText(/停止等待不代表/)).toBeTruthy();
  });
  it("ignores stale responses after a new request", async () => {
    let oldResult!: (rows: PiToolAudit[]) => void;
    const getPiToolAudit = vi.fn().mockImplementation((id: string) => id === "old" ? new Promise(resolve => { oldResult = resolve; }) : Promise.resolve([row("new", "running")]));
    const bridge = { getPiToolAudit } as unknown as VideoStudioBridge;
    const { rerender } = render(<PiExecutionPanel bridge={bridge} requestId="old" active />);
    rerender(<PiExecutionPanel bridge={bridge} requestId="new" active />);
    await screen.findByText("执行中");
    await act(async () => { oldResult([{ ...row("old"), tool: "stale_secret_tool" }]); });
    expect(screen.queryByText("stale_secret_tool")).toBeNull();
  });
  it("shows fixed recovery advice from a known failure code", async () => {
    const getPiToolAudit = vi.fn().mockResolvedValue([{ ...row("request", "failed"), durationMs: 12, failureCode: "workspace_not_found" }]);
    render(<PiExecutionPanel bridge={{ getPiToolAudit } as unknown as VideoStudioBridge} requestId="request" active />);
    await screen.findByText(/工作区内未找到这个文件或目录/);
    expect(screen.getByText(/请先列出允许目录/)).toBeTruthy();
  });
  it("shows safe validation paths for failed canvas drafts", async () => {
    const getPiToolAudit = vi.fn().mockResolvedValue([{ ...row("request", "failed"), failureCode: "canvas_proposal_invalid", failureIssues: [
      { path: "operations.2.node.inputs.brief", code: "invalid_type", message: "Expected array, received object" }
    ] }]);
    render(<PiExecutionPanel bridge={{ getPiToolAudit } as unknown as VideoStudioBridge} requestId="request" active />);
    await screen.findByText(/operations\.2\.node\.inputs\.brief/);
    expect(screen.getByText(/Expected array, received object/)).toBeTruthy();
  });
  it("surfaces audit failure without claiming nothing executed", async () => {
    const getPiToolAudit = vi.fn().mockRejectedValue(Error("private error"));
    render(<PiExecutionPanel bridge={{ getPiToolAudit } as unknown as VideoStudioBridge} requestId="request" active />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("不能据此判断任务未执行"));
    expect(screen.queryByText("private error")).toBeNull();
  });
});

it("restores past calls on demand without replaying execution or approval",async()=>{
  const {HistoricalToolActivity}=await import('../videoStudio/agents/PiExecutionPanel');
  const loadToolHistory=vi.fn().mockResolvedValue([{...row('pi_request_a','failed'),label:'读取当前节点',inputSummary:'节点 × 1',outputSummary:'调用失败，无成功结果',failureCode:'workspace_not_found'}]);
  render(<HistoricalToolActivity projectId="p" requestId="pi_request_a" bridge={{loadToolHistory} as unknown as VideoStudioBridge}/>);
  expect(loadToolHistory).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('查看本轮工具记录'));
  await screen.findByText('读取当前节点');
  expect(screen.getByText('节点 × 1')).toBeTruthy();expect(screen.getByText('调用失败，无成功结果')).toBeTruthy();
  expect(loadToolHistory).toHaveBeenCalledWith({projectId:'p',requestId:'pi_request_a'});
  expect(screen.queryByRole('button',{name:'批准本次执行'})).toBeNull();
});

it("shows Codex reconnection before any tool calls and clears it when the turn ends",async()=>{
  const bridge={getPiToolAudit:vi.fn().mockResolvedValue([]),getCodexReconnect:vi.fn().mockResolvedValue({attempt:1,limit:2})} as unknown as VideoStudioBridge;
  const view=render(<PiExecutionPanel bridge={bridge} requestId="test" engine="codex" active onExecution={vi.fn()}/>);
  await screen.findByText(/Codex 正在重连 · 1\/2/);
  expect(screen.queryByText(/本轮工具执行/)).toBeNull();
  await act(async()=>{view.rerender(<PiExecutionPanel bridge={bridge} requestId="test" engine="codex" active={false} onExecution={vi.fn()}/>);});
  expect(screen.queryByText(/Codex 正在重连/)).toBeNull();
});

it.each([
  ['resume',4,5,20000,'自动续跑'],
  ['rate',2,2,29000,'短期限流，等待重试'],
  ['capacity',3,4,8000,'模型繁忙，等待重试']
] as const)('shows %s retry progress and delay without a tool call',async(stage,attempt,limit,delayMs,label)=>{
  const bridge={getPiToolAudit:vi.fn().mockResolvedValue([]),getCodexReconnect:vi.fn().mockResolvedValue({stage,attempt,limit,delayMs})} as unknown as VideoStudioBridge;
  render(<PiExecutionPanel bridge={bridge} requestId="test" engine="codex" active onExecution={vi.fn()}/>);
  await screen.findByText(new RegExp(`Codex ${label} · ${attempt}/${limit} · 本次等待 ${delayMs/1000} 秒`));
});
