import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { projectCard, type ProjectCatalog } from "../../studioProjectInfo";
import { ProjectCenter } from "../videoStudio/projects/ProjectCenter";
const project = createEmptyVideoProject({ id: "p", title: "我的视频", prompt: "悬疑漫剧", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
const record = { project, version: 1, savedAt: project.updatedAt };
function setup(overrides: Partial<VideoStudioBridge> = {}, currentProjectId = "other", onDelete?: (card: ReturnType<typeof projectCard>) => Promise<void>) {
  const bridge = { loadProjectLibrary: vi.fn().mockResolvedValue({ projects: [record], warnings: [] }), loadProjectCatalog: vi.fn().mockResolvedValue({ projects: [projectCard(project, 1)], total: 1, limit: 12, offset: 0, warnings: [] }), getStoredProject: vi.fn().mockResolvedValue(record), ...overrides } as unknown as VideoStudioBridge;
  const props = { bridge, ready: true, currentProjectId, onRetry: vi.fn(), onOpen: vi.fn().mockResolvedValue(undefined), onCreate: vi.fn().mockResolvedValue(undefined), onEdit: vi.fn().mockResolvedValue(undefined), onArchive: vi.fn().mockResolvedValue(undefined), onDelete };
  const view = render(<ProjectCenter {...props} />); return { ...props, rerender: view.rerender };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function openActions() {
  const more = await screen.findByRole("button", { name: "更多操作：我的视频" });
  fireEvent.click(more);
  expect(more).toHaveAttribute("aria-expanded", "true");
  return more;
}

describe("project center UI", () => {
  it("shows a single preview and dismisses actions with Escape", async () => {
    setup();
    expect(await screen.findByText("最近项目")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "进入工作区" })).toHaveTextContent("继续创作");
    const more = await openActions();
    const archive = screen.getByRole("button", { name: "归档项目：我的视频" });
    archive.focus();
    fireEvent.keyDown(archive, { key: "Escape" });
    expect(more).toHaveFocus();
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "归档项目：我的视频" })).toBeNull();
  });
  it("separates connection loss from an empty library and disables stale actions", async () => {
    const props = setup();
    const open = await screen.findByRole("button", { name: "进入工作区" });
    props.rerender(<ProjectCenter {...props} ready={false} />);
    expect(open).toBeDisabled();
    expect(screen.getByRole("region", { name: "项目列表" })).toHaveAttribute("aria-busy", "true");
    props.rerender(<ProjectCenter {...props} bridge={undefined} error="上次读取失败" />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "刷新" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("未连接项目数据库");
    expect(screen.queryByText("还没有项目")).toBeNull();
    expect(screen.queryByText("我的视频")).toBeNull();
    expect(screen.getByRole("button", { name: "新建项目" })).toBeDisabled();
  });

  it("offers a first project action and restores focus after cancelling the dialog", async () => {
    const props = setup({ loadProjectCatalog: vi.fn().mockResolvedValue({ projects: [], total: 0, warnings: [] }) });
    const start = await screen.findByRole("button", { name: "创建第一个项目" });
    start.focus();
    fireEvent.click(start);
    const title = screen.getByLabelText("项目名称");
    expect(title).toHaveFocus();
    fireEvent.keyDown(title, { key: "Escape", isComposing: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(title, { key: "Escape" });
    expect(start).toHaveFocus();
    expect(props.onCreate).not.toHaveBeenCalled();
  });

  it("returns to all projects from a failed search and respects IME composition", async () => {
    const full = { projects: [projectCard(project, 1)], total: 1, warnings: [] };
    const catalog = vi.fn().mockResolvedValueOnce(full).mockResolvedValueOnce({ projects: [], total: 0, warnings: [] }).mockResolvedValue(full);
    setup({ loadProjectCatalog: catalog });
    await screen.findByText("我的视频");
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "夏天" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    fireEvent.click(await screen.findByRole("button", { name: "查看全部项目" }));
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
    await screen.findByText("我的视频");
    expect(catalog).toHaveBeenLastCalledWith({ query: "", offset: 0, limit: 12 });
    fireEvent.change(search, { target: { value: "xia" } });
    fireEvent.keyDown(search, { key: "Escape", isComposing: true });
    expect(search).toHaveValue("xia");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
  });

  it("keeps the custom preset editable and rejects blank titles before saving", async () => {
    const props = setup();
    await screen.findByText("我的视频");
    fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
    const title = screen.getByLabelText("项目名称");
    const preset = screen.getByLabelText("画幅预设");
    const width = screen.getByLabelText("画幅宽度");
    fireEvent.change(preset, { target: { value: "custom" } });
    expect(preset).toHaveValue("custom");
    fireEvent.change(width, { target: { value: "" } });
    expect(width).toHaveValue(null);
    fireEvent.change(width, { target: { value: "1440" } });
    fireEvent.change(title, { target: { value: "   " } });
    const save = screen.getByRole("button", { name: "创建并进入" });
    fireEvent.click(save);
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(title).toHaveAccessibleDescription(/不能只输入空格/);
    expect(title).toHaveFocus();
    fireEvent.change(title, { target: { value: "  夏天  " } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(props.onCreate).toHaveBeenCalledWith(expect.objectContaining({ title: "夏天", width: 1440, height: 1080 }));
  });

  it("clears stale open errors on a successful retry without repeating the open", async () => {
    const props = setup({ getStoredProject: vi.fn().mockResolvedValue(undefined) });
    fireEvent.click(await screen.findByRole("button", { name: "进入工作区" }));
    fireEvent.click(await screen.findByRole("button", { name: "重试读取" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "进入工作区" })).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(props.bridge.getStoredProject).toHaveBeenCalledOnce();
    expect(props.bridge.loadProjectCatalog).toHaveBeenCalledTimes(2);
  });

  it("announces parent deletion notices and removes them when cleared", async () => {
    const props = setup(); await screen.findByRole("heading", { name: "我的视频" });
    props.rerender(<ProjectCenter {...props} notice="删除成功；共享文件已保留。" />);
    expect(screen.getByRole("status")).toHaveTextContent("删除成功；共享文件已保留。");
    props.rerender(<ProjectCenter {...props} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("only allows confirmed deletion retry for a partially deleted project", async () => {
    const card = { ...projectCard(project, 1), status: "删除待完成" };
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const props = setup({ loadProjectCatalog: vi.fn().mockResolvedValue({ projects: [card], total: 1, offset: 0, limit: 12, warnings: [] }) }, "other", onDelete);
    await screen.findByText("删除待完成");
    await openActions();
    for (const name of ["进入工作区", "编辑项目：我的视频", "归档项目：我的视频"]) {
      const button = screen.getByRole("button", { name }); expect(button).toBeDisabled(); fireEvent.click(button);
    }
    expect(props.bridge.getStoredProject).not.toHaveBeenCalled(); expect(props.onArchive).not.toHaveBeenCalled();
    const trigger = screen.getByRole("button", { name: "删除项目：我的视频" }); expect(trigger).toBeEnabled();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "确认删除项目" });
    expect(dialog).toHaveTextContent("部分完成"); expect(dialog).toHaveTextContent("重试");
    const confirm = within(dialog).getByRole("button", { name: "确认删除" }); expect(confirm).toBeEnabled();
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onDelete).toHaveBeenCalledOnce(); expect(onDelete).toHaveBeenCalledWith(card);
  });
  it("opens a deletion warning without acting, focuses Cancel, and cancels safely", async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined); setup({}, "other", onDelete);
    const more = await openActions();
    const trigger = await screen.findByRole("button", { name: "删除项目：我的视频" });
    trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "确认删除项目" });
    expect(within(dialog).getByRole("button", { name: "取消" })).toHaveFocus();
    expect(dialog).toHaveTextContent("无法撤销");
    expect(dialog).toHaveTextContent("运行中的任务");
    expect(dialog).toHaveTextContent("项目记录、聊天和节点历史");
    expect(dialog).toHaveTextContent("本项目独占的本地媒体和浏览器副本");
    expect(dialog).toHaveTextContent("保留原始文件、已下载文件、其他项目的素材、共享素材和云端文件");
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull(); expect(more).toHaveFocus();
    expect(onDelete).not.toHaveBeenCalled();
  });
  it("confirms without typing a name, prevents duplicate deletion, and refreshes page one", async () => {
    let finish!: () => void;
    const onDelete = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const catalog = vi.fn().mockResolvedValue({ projects: [projectCard(project, 1)], total: 30, limit: 12, offset: 0, warnings: [] });
    setup({ loadProjectCatalog: catalog }, "p", onDelete);
    await screen.findByRole("heading", { name: "我的视频" });
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() => expect(catalog).toHaveBeenLastCalledWith({ query: "", offset: 12, limit: 12 }));
    await openActions();
    const trigger = screen.getByRole("button", { name: "删除项目：我的视频" });
    await waitFor(() => expect(trigger).toBeEnabled()); expect(trigger).toHaveTextContent("删除");
    expect(screen.getByRole("button", { name: "归档项目：我的视频" })).toBeDisabled();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "确认删除项目" });
    const confirm = within(dialog).getByRole("button", { name: "确认删除" });
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(confirm).toBeEnabled();
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(confirm); fireEvent.click(confirm);
    expect(onDelete).toHaveBeenCalledOnce(); expect(onDelete).toHaveBeenCalledWith(projectCard(project, 1));
    expect(confirm).toBeDisabled(); expect(trigger).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" }); expect(dialog).toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(catalog).toHaveBeenLastCalledWith({ query: "", offset: 0, limit: 12 }));
  });
  it("keeps a failed deletion visible with a safe error and never automatically retries", async () => {
    const onDelete = vi.fn().mockRejectedValue(new Error("secret /private/media/path"));
    const props = setup({}, "other", onDelete);
    await openActions();
    fireEvent.click(await screen.findByRole("button", { name: "删除项目：我的视频" }));
    const dialog = screen.getByRole("dialog", { name: "确认删除项目" });
    fireEvent.click(within(dialog).getByRole("button", { name: "确认删除" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("删除未完成");
    expect(dialog).not.toHaveTextContent("secret"); expect(dialog).toBeInTheDocument();
    expect(onDelete).toHaveBeenCalledOnce(); expect(props.bridge.loadProjectCatalog).toHaveBeenCalledOnce();
  });
  it("traps keyboard focus and Escape cancels without deletion", async () => {
    const onDelete = vi.fn(); setup({}, "other", onDelete);
    const more = await openActions();
    const trigger = await screen.findByRole("button", { name: "删除项目：我的视频" });
    trigger.focus(); fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "确认删除项目" });
    const cancel = within(dialog).getByRole("button", { name: "取消" });
    const confirm = within(dialog).getByRole("button", { name: "确认删除" });
    cancel.focus(); fireEvent.keyDown(cancel, {key:"Tab",shiftKey:true}); expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm, {key:"Tab"}); expect(cancel).toHaveFocus();
    fireEvent.keyDown(confirm, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull(); expect(more).toHaveFocus(); expect(onDelete).not.toHaveBeenCalled();
  });
  it("disables deletion without a callback and invalidates confirmation on catalog reload", async () => {
    const props = setup();
    await openActions();
    const trigger = await screen.findByRole("button", { name: "删除项目：我的视频" });
    expect(trigger).toBeDisabled();
    const onDelete = vi.fn().mockResolvedValue(undefined);
    props.rerender(<ProjectCenter {...props} onDelete={onDelete} />);
    fireEvent.click(trigger);
    props.rerender(<ProjectCenter {...props} onDelete={onDelete} ready={false} />);
    expect(trigger).toBeDisabled(); expect(screen.queryByRole("dialog")).toBeNull();
    props.rerender(<ProjectCenter {...props} onDelete={onDelete} />);
    await waitFor(() => expect(trigger).toBeEnabled());
    await openActions();
    fireEvent.click(trigger);
    expect(screen.getByRole("button", { name: "确认删除" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    props.rerender(<ProjectCenter {...props} onDelete={onDelete} bridge={{ ...props.bridge, loadProjectCatalog: vi.fn(() => new Promise<ProjectCatalog>(() => {})) }} />);
    expect(trigger).toBeDisabled(); expect(onDelete).not.toHaveBeenCalled();
  });
  it("shows project cards and loads a project only when entering the workspace", async () => {
    const props = setup(); await screen.findByRole("heading", { name: "我的视频" }); expect(props.bridge.getStoredProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "进入工作区" })); await waitFor(() => expect(props.onOpen).toHaveBeenCalledWith(record)); expect(props.onCreate).not.toHaveBeenCalled();
  });
  it("creates a project from explicit title, brief and portrait settings", async () => {
    const props = setup(); await screen.findByRole("heading", { name: "我的视频" }); fireEvent.click(screen.getByRole("button", { name: "新建项目" })); const dialog = screen.getByRole("dialog", { name: "创建独立项目" });
    fireEvent.change(within(dialog).getByLabelText("项目名称"), { target: { value: "独立项目" } }); fireEvent.change(within(dialog).getByLabelText("创作简介"), { target: { value: "新故事" } }); fireEvent.change(within(dialog).getByLabelText("画幅预设"), { target: { value: "720x1280" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "创建并进入" })); await waitFor(() => expect(props.onCreate).toHaveBeenCalledWith(expect.objectContaining({ title: "独立项目", prompt: "新故事", width: 720, height: 1280 })));
    expect(props.onEdit).not.toHaveBeenCalled();
  });
  it("edits metadata after fetching the current stored version", async () => {
    const props = setup(); await screen.findByRole("heading", { name: "我的视频" }); fireEvent.click(screen.getByRole("button", { name: "编辑项目：我的视频" }));
    const dialog = await screen.findByRole("dialog", { name: "编辑项目信息" }); fireEvent.change(within(dialog).getByLabelText("项目名称"), { target: { value: "重命名" } }); fireEvent.click(within(dialog).getByRole("button", { name: "保存项目信息" }));
    await waitFor(() => expect(props.onEdit).toHaveBeenCalledWith(record, expect.objectContaining({ title: "重命名" }))); expect(props.onOpen).not.toHaveBeenCalled();
  });
  it("requires explicit archive confirmation and prevents archiving the current project", async () => {
    const props = setup(); await openActions(); fireEvent.click(screen.getByRole("button", { name: "归档项目：我的视频" }));
    expect(props.onArchive).not.toHaveBeenCalled(); fireEvent.click(within(screen.getByRole("dialog", { name: "确认归档项目" })).getByRole("button", { name: "确认归档" })); await waitFor(() => expect(props.onArchive).toHaveBeenCalledOnce());
    cleanup(); setup({}, "p"); await openActions(); expect(screen.getByRole("button", { name: "归档项目：我的视频" })).toBeDisabled();
  });
  it("uses server-side search and pagination", async () => {
    const catalog = vi.fn().mockResolvedValue({ projects: [projectCard(project, 1)], total: 30, offset: 0, limit: 12, warnings: [] }); setup({ loadProjectCatalog: catalog }); await screen.findByRole("heading", { name: "我的视频" });
    fireEvent.click(screen.getByRole("button", { name: "下一页" })); await waitFor(() => expect(catalog).toHaveBeenLastCalledWith({ query: "", offset: 12, limit: 12 }));
    fireEvent.change(screen.getByLabelText("搜索项目名称"), { target: { value: "悬疑" } }); fireEvent.click(screen.getByRole("button", { name: "搜索" })); await waitFor(() => expect(catalog).toHaveBeenLastCalledWith({ query: "悬疑", offset: 0, limit: 12 }));
  });
  it("does not turn database failure into an empty catalog or fallback", async () => {
    const props = setup({ loadProjectCatalog: vi.fn().mockRejectedValue(new Error("数据库读取失败")) }); expect(await screen.findByRole("alert")).toHaveTextContent("数据库读取失败"); expect(props.bridge.loadProjectLibrary).not.toHaveBeenCalled(); expect(screen.queryByText("还没有项目")).toBeNull();
  });
  it("labels old-gateway recent20 fallback honestly", async () => {
    setup({ loadProjectCatalog: vi.fn().mockRejectedValue(new Error("未知的 Studio 操作。")) }); await screen.findByRole("heading", { name: "我的视频" }); expect(screen.getByText(/兼容模式/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "编辑项目：我的视频" })); const dialog = await screen.findByRole("dialog", { name: "编辑项目信息" }); expect(within(dialog).getByLabelText("项目封面")).toBeDisabled();
  });
});

it("shows the host's specific unresolved task count instead of hiding the blocker",async()=>{
  const message="项目仍有 4 条未结束或结果未知的任务，暂时无法删除。请先处理任务记录。";
  const onDelete=vi.fn().mockRejectedValue(Error(message));setup({},"other",onDelete);
  await openActions();
  fireEvent.click(await screen.findByRole("button",{name:"删除项目：我的视频"}));
  fireEvent.click(screen.getByRole("button",{name:"确认删除"}));
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(onDelete).toHaveBeenCalledTimes(1);
});

it("deletes selected projects sequentially and reports partial failures without replaying successes",async()=>{
  const cards=["A","B","C"].map(id=>projectCard({...project,id,title:id},1));
  let finish!:()=>void;
  const onDelete=vi.fn()
    .mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}))
    .mockRejectedValueOnce(Error("still active"))
    .mockResolvedValueOnce(undefined);
  setup({loadProjectCatalog:vi.fn().mockResolvedValue({projects:cards,total:3,offset:0,limit:12,warnings:[]})},"other",onDelete);
  fireEvent.click(await screen.findByRole("button", {name:"管理"}));
  fireEvent.click(screen.getByRole("checkbox",{name:"全选当前页"}));
  fireEvent.click(screen.getByRole("button",{name:"删除所选项目（3）"}));
  const dialog=screen.getByRole("dialog",{name:"确认删除项目"});
  expect(within(dialog).getByRole("list")).toHaveTextContent("ABC");
  expect(within(dialog).queryByRole("textbox")).toBeNull();expect(onDelete).not.toHaveBeenCalled();
  const confirm=within(dialog).getByRole("button",{name:"确认删除"});
  fireEvent.click(confirm);fireEvent.click(confirm);
  expect(onDelete).toHaveBeenCalledTimes(1);
  finish();
  await waitFor(()=>expect(onDelete).toHaveBeenCalledTimes(3));
  await screen.findByRole("region",{name:"批量删除结果"});
  expect(screen.getByRole("status")).toHaveTextContent("已删除 2 个，未删除 1 个");
  expect(onDelete.mock.calls.map(call=>call[0].id)).toEqual(["A","B","C"]);
  expect(screen.getByRole("region",{name:"批量删除结果"})).toHaveTextContent("删除未完成");
});

it("limits selection to the visible page and clears it after search",async()=>{
  const cards=["A","B"].map(id=>projectCard({...project,id,title:id},1));
  const onDelete=vi.fn();
  setup({loadProjectCatalog:vi.fn().mockResolvedValue({projects:cards,total:20,offset:0,limit:12,warnings:[]})},"other",onDelete);
  fireEvent.click(await screen.findByRole("button", {name:"管理"}));
  fireEvent.click(screen.getByRole("checkbox",{name:"选择项目：A"}));
  expect((screen.getByRole("checkbox",{name:"全选当前页"}) as HTMLInputElement).indeterminate).toBe(true);
  fireEvent.change(screen.getByRole("searchbox",{name:"搜索项目名称"}),{target:{value:"B"}});
  fireEvent.click(screen.getByRole("button",{name:"搜索"}));
  await waitFor(()=>expect(screen.getByRole("button",{name:"删除所选项目"})).toBeDisabled());
  expect(onDelete).not.toHaveBeenCalled();
});

it("keeps selection and project actions when switching library views", async () => {
  const onDelete = vi.fn();
  const props = setup({}, "other", onDelete);
  try {
    const manage = await screen.findByRole('button', { name: '管理' });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText('删除所选项目')).toBeNull();
    fireEvent.click(manage);
    const select = await screen.findByRole('checkbox', {name:'选择项目：我的视频'});
    fireEvent.click(select);
    fireEvent.click(screen.getByRole('button',{name:'列表视图'}));
    expect(screen.getByRole('button',{name:'列表视图'})).toHaveAttribute('aria-pressed','true');
    expect(select).toBeChecked();
    expect(localStorage.getItem('jarvis.studio.libraryLayout')).toBe('list');
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'进入工作区'}));
    await waitFor(()=>expect(props.onOpen).toHaveBeenCalledWith(record));
  } finally { localStorage.removeItem('jarvis.studio.libraryLayout'); }
});
