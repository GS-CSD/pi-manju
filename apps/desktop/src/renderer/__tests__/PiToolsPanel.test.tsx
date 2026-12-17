import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PiToolsPanel } from "../videoStudio/agents/PiToolsPanel";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import type { PiWorkspaceStatus } from "../../agent/tools/workspaceTools";
const workspace: PiWorkspaceStatus = { configured: true, available: true, message: "Workspace approved scope", limits: { fileBytes: 65_536, previewCharacters: 10_000, directoryEntries: 200, searchFiles: 32, searchDirectories: 16, searchMatches: 40 } };
const bridge = (status = vi.fn().mockResolvedValue(workspace)): VideoStudioBridge => ({ getPiSystemTools: vi.fn().mockResolvedValue([]), getPiWorkspaceStatus: status } as unknown as VideoStudioBridge);
const load = () => fireEvent.click(screen.getByText("刷新工具目录"));
afterEach(cleanup);
describe("Pi tool capability and workspace panel", () => {
  it("shows workspace scope and limits without enabling writes", async () => {
    render(<PiToolsPanel bridge={bridge()} />); load();
    await screen.findByText("Workspace approved scope");
    expect(screen.getByText("文件工作区 · 可用（逐次审批）")).toBeTruthy();
    expect(screen.getByText(/64 KiB；搜索最多 32 个文件、40 个匹配/)).toBeTruthy();
    expect(screen.getByText(/文件写入和任意终端命令仍未开放/)).toBeTruthy();
  });
  it("shows configuration guidance rather than suggesting arbitrary paths", async () => {
    render(<PiToolsPanel bridge={bridge(vi.fn().mockResolvedValue({ ...workspace, configured: false, available: false, message: "请配置 JARVIS_PI_WORKSPACE_ROOT 并重启后端" }))} />); load();
    await screen.findByText(/请配置 JARVIS_PI_WORKSPACE_ROOT/);
    expect(screen.getByText("文件工作区 · 未开放")).toBeTruthy();
  });
  it("allows older bridges but explains their missing workspace API", async () => {
    render(<PiToolsPanel bridge={{ getPiSystemTools: async () => [] } as unknown as VideoStudioBridge} />); load();
    await screen.findByText("当前服务未提供工作区状态，请重启最新版本的后端。");
  });
  it("does not lose the catalog when the workspace query fails", async () => {
    const b = bridge(vi.fn().mockRejectedValue(Error("private")));
    b.getPiSystemTools = async () => [{ name: "system_workspace_get", label: "状态查询", policy: "read", availability: "ready", parameters: {} }];
    render(<PiToolsPanel bridge={b} />); load();
    await screen.findByText("状态查询");
    expect(screen.getByText(/暂时无法确认文件能力是否可用/)).toBeTruthy(); expect(screen.queryByText("private")).toBeNull();
  });
  it("handles synchronous bridge failure without getting stuck busy", async () => {
    const b = bridge(); b.getPiSystemTools = () => { throw Error("private"); };
    render(<PiToolsPanel bridge={b} />); load();
    await screen.findByText("系统工具目录读取失败，请刷新本机服务。");
    expect(screen.getByText("刷新工具目录").hasAttribute("disabled")).toBe(false);
  });
  it("ignores a late response from an old bridge", async () => {
    let finish!: (value: PiWorkspaceStatus) => void;
    const old = bridge(vi.fn().mockImplementation(() => new Promise(resolve => { finish = resolve; })));
    const { rerender } = render(<PiToolsPanel bridge={old} />); load();
    await act(async () => { await Promise.resolve(); });
    rerender(<PiToolsPanel bridge={bridge()} />); load();
    await screen.findByText("Workspace approved scope");
    await act(async () => { finish({ ...workspace, message: "stale private workspace" }); });
    expect(screen.queryByText("stale private workspace")).toBeNull();
  });

  it("searches, filters and groups the capability catalog", async () => {
    const b = bridge();
    b.getPiSystemTools = vi.fn().mockResolvedValue([
      { name: "studio_jobs_list", label: "查看当前项目任务", policy: "read", availability: "ready", parameters: {} },
      { name: "studio_node_submit", label: "提交素材生成节点", policy: "approval", availability: "approval_ready", parameters: {} },
      { name: "system_terminal_run", label: "运行终端命令", policy: "approval", availability: "approval_not_connected", parameters: {} },
      { name: "system_permission_resolve", label: "用户批准或拒绝权限", policy: "user_only", availability: "user_only", parameters: {} }
    ]);
    render(<PiToolsPanel bridge={b} />); load();
    await screen.findByText("查看当前项目任务");
    expect(screen.getByText("创作与画布")).toBeTruthy();
    expect(screen.getByText("系统与工作区")).toBeTruthy();
    expect(screen.getByText("2 已接入 / 4 已登记")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("搜索系统工具"), { target: { value: "终端" } });
    expect(screen.getByText("运行终端命令")).toBeTruthy();
    expect(screen.queryByText("查看当前项目任务")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /已接入/ }));
    expect(screen.queryByText("运行终端命令")).toBeNull();
    fireEvent.change(screen.getByLabelText("搜索系统工具"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("tab", { name: /待接入/ }));
    expect(screen.getByText("运行终端命令")).toBeTruthy();
    expect(screen.queryByText("查看当前项目任务")).toBeNull();
  });
});
