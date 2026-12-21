import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { ProjectHistoryDialog } from "../videoStudio/projects/ProjectHistoryDialog";
import type { VideoStudioBridge } from "../../videoStudioBridge";
afterEach(cleanup);
const project = (id: string, title: string) => createEmptyVideoProject({ id, title, prompt: `${title} 创意`, createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
function fixture() {
  return { project: project("current", "当前视频"), entries: [project("old", "产品广告"), project("other", "人物短片")], initialTab: "projects" as const, disabled: false, loading: false, error: "", warnings: [], localError: "", onClose: vi.fn(), onOpen: vi.fn(), onRemove: vi.fn(), onRefresh: vi.fn(), onImportExample: vi.fn(), onGenerated: vi.fn() };
}
describe("history page presentation", () => {
  it("pins the current project and supports search, filters and empty-state reset", () => {
    const props = fixture(); render(<ProjectHistoryDialog {...props} />);
    expect((screen.getByLabelText("打开项目 当前视频") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("搜索历史项目"), { target: { value: "产品" } });
    expect(screen.getByText("产品广告")).toBeTruthy(); expect(screen.queryByText("人物短片")).toBeNull();
    fireEvent.change(screen.getByLabelText("搜索历史项目"), { target: { value: "不存在" } });
    expect(screen.getByText("没有匹配的项目")).toBeTruthy();
    fireEvent.click(screen.getByText("重置搜索和筛选")); expect(screen.getByText("人物短片")).toBeTruthy();
  });
  it("never imports a bundled example on mount and confirms removal separately", () => {
    const props = fixture(); render(<ProjectHistoryDialog {...props} />);
    expect(props.onImportExample).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("移除历史 产品广告")); expect(props.onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("确认移除 产品广告")); expect(props.onRemove).toHaveBeenCalledWith("old");
    fireEvent.click(screen.getByText("导入《异兽迷城》示例")); expect(props.onImportExample).toHaveBeenCalledOnce();
  });
  it("allows read-only browsing while tasks are active but blocks opening and removal", () => {
    const props = fixture(); render(<ProjectHistoryDialog {...props} disabled />);
    fireEvent.click(screen.getByLabelText("打开项目 产品广告")); fireEvent.click(screen.getByLabelText("移除历史 产品广告"));
    expect(props.onOpen).not.toHaveBeenCalled(); expect(props.onRemove).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("搜索历史项目"), { target: { value: "产品" } }); expect(screen.getByText("产品广告")).toBeTruthy();
  });
  it("shows SQLite conversations only on request and supports per-project reads", async () => {
    const props = fixture();
    const loadStudioChat = vi.fn().mockImplementation(async ({ projectId, conversationId }) => ({ conversations:[{id:"chat_second",title:"第二段"}], messages: [{ id: "message", sequence: 1, createdAt: "2026-09-15T00:00:00Z", role: "assistant", text: `历史消息 ${projectId}${conversationId ?? ""}` }], hasMore: false }));
    const appendStudioChat = vi.fn();
    render(<ProjectHistoryDialog {...props} bridge={{ loadStudioChat, appendStudioChat } as unknown as VideoStudioBridge} />);
    expect(loadStudioChat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Agent 对话" }));
    await screen.findByText("历史消息 current");
    fireEvent.change(screen.getByLabelText("查看项目对话"), {target: {value: "chat_second"}});
    await screen.findByText("历史消息 currentchat_second");
    fireEvent.change(screen.getByLabelText("对话历史项目"), { target: { value: "old" } });
    await screen.findByText("历史消息 old"); expect(screen.queryByText("历史消息 current")).toBeNull(); expect(appendStudioChat).not.toHaveBeenCalled();
  });
  it("loads project-scoped node history only when its tab opens", async () => {
    const props = fixture(); const loadNodeHistory = vi.fn().mockResolvedValue({ entries: [{ sequence: 1, projectId: "current", nodeId: "deleted-node", title: "Deleted image", kind: "deleted", projectVersion: 2, createdAt: "2026-09-15T00:00:00Z", changedFields: ["params"] }], hasMore: false });
    render(<ProjectHistoryDialog {...props} bridge={{ loadNodeHistory } as unknown as VideoStudioBridge} />);
    expect(loadNodeHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "节点历史" })); await screen.findByText("Deleted image · 删除节点");
    expect(loadNodeHistory).toHaveBeenCalledWith({ projectId: "current" });
    fireEvent.click(screen.getByText("只看此节点")); await waitFor(() => expect(loadNodeHistory).toHaveBeenCalledWith({ projectId: "current", nodeId: "deleted-node" }));
  });
  it("supports Escape and keyboard tab navigation", () => {
    const props = fixture(); render(<ProjectHistoryDialog {...props} />);
    fireEvent.keyDown(screen.getByRole("tab", { name: "项目历史" }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "执行记录" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); expect(props.onClose).toHaveBeenCalledOnce();
  });
});
