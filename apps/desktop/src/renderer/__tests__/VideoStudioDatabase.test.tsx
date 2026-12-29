import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Session } from "node:inspector/promises";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createProjectDatabase } from "../../projectDatabase";
import {withProjectDeletion} from '../../projects/projectDeletion';
import {assetDatabase} from './fixtures/projectAssetDatabase';
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { VideoStudio } from "../videoStudio/VideoStudio";
import { DATABASE_PENDING_KEY } from "../videoStudio/projects/useProjectDatabase";
import { LEGACY_HISTORY_KEY, PROJECT_STORAGE_KEY } from "../videoStudio/projects/projectHistory";
vi.mock("@xyflow/react", () => ({
  Background: () => null, BackgroundVariant: { Dots: "dots" }, Handle: () => null, MarkerType: { ArrowClosed: "arrowclosed" }, MiniMap: () => null, Position: { Left: "left", Right: "right" },
  ReactFlow: ({ nodes, children }: { nodes: { id: string; data: { title: string } }[]; children?: React.ReactNode }) => <div data-testid="database-canvas">{nodes.map(node => <span key={node.id}>{node.data.title}</span>)}{children}</div>
}));
const NOW = "2026-09-15T00:00:00Z";
function project(id: string, title: string) {
  const p = createEmptyVideoProject({ id, title, prompt: "Product", createdAt: NOW, initialRevisionId: "r" });
  p.graph.nodes.push({ id: `${id}-node`, capabilityId: "brief.input", capabilityVersion: "1", title: `${title} canvas`, inputs: {}, params: { prompt: "Product" }, position: { x: 0, y: 0 }, approval: "required", status: "draft", outputAssetIds: [] }); return p;
}
let directory: string; let db: ReturnType<typeof createProjectDatabase>;
beforeEach(async () => { localStorage.clear(); directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-ui-db-")); db = createProjectDatabase(path.join(directory, "projects.sqlite")); });
afterEach(async () => {
  cleanup();
  await new Promise(resolve => setTimeout(resolve, 30));
  await db.close();
  vi.restoreAllMocks();
  localStorage.clear();
  // Match projectDatabase.test: libSQL's detached transactions hold Windows file locks until GC.
  if (process.platform === 'win32') {
    const session = new Session();
    session.connect();
    try { await session.post('HeapProfiler.collectGarbage'); }
    finally { session.disconnect(); }
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});
function bridge() {
  return { loadProjectCatalog: vi.fn(input => db.catalog(input)), loadProjectLibrary: vi.fn((input) => db.load(input)), saveStoredProject: vi.fn((input) => db.save(input)), getStoredProject: vi.fn((id) => db.get(id)), removeStoredProject: vi.fn((input) => db.remove(input)), listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), listJobs: vi.fn().mockResolvedValue([]), getJob: vi.fn().mockResolvedValue(undefined), submitNode: vi.fn(), resumeNode: vi.fn() };
}
describe("database-backed video studio", () => {
  it('deletes the current project through the host and browser stages without autosave resurrection', async () => {
    assetDatabase([['delete-current','asset'],['keep','other']]);
    const original=project('delete-current','Delete current');
    await db.save({project:original,expectedVersion:null,makeActive:true});
    await db.save({project:project('keep','Keep me'),expectedVersion:null});
    localStorage.setItem(PROJECT_STORAGE_KEY,JSON.stringify(original));
    const service=withProjectDeletion(bridge() as unknown as VideoStudioBridge,{directory,projects:db,execution:{assertProjectDeletable:async()=>{},deleteProjectHistory:async()=>{},otherProjectReferences:async()=>[]},isAgentBusy:()=>false});
    const askAi=vi.fn();
    const view=render(<VideoStudio initialProjectCenter askAi={askAi} providerBridge={service}/>);
    fireEvent.click(await screen.findByRole('button',{name:'更多操作：Delete current'}));
    fireEvent.click(await screen.findByRole('button',{name:'删除项目：Delete current'}));
    const dialog=screen.getByRole('dialog',{name:'确认删除项目'});
    expect(within(dialog).queryByRole('textbox')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button',{name:'确认删除'}));
    await waitFor(()=>expect(screen.queryByRole('heading',{name:'Delete current'})).toBeNull());
    await new Promise(resolve=>setTimeout(resolve,650));
    expect(await db.get(original.id)).toBeUndefined();expect(await db.get('keep')).toBeDefined();
    expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBeNull();expect(askAi).not.toHaveBeenCalled();
    view.unmount();
    render(<VideoStudio initialProjectCenter askAi={askAi} providerBridge={service}/>);
    await screen.findByRole('heading',{name:'Keep me'});
    expect(screen.queryByRole('heading',{name:'Delete current'})).toBeNull();
    vi.unstubAllGlobals();
  });
  it("hides the disconnected reconstruction launcher without invoking a provider", async () => {
    const original = project("blast-project", "3D project");
    await db.save({ project: original, expectedVersion: null, makeActive: true });
    const service = bridge();
    render(<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge} />);
    await screen.findByText("3D project canvas");
    expect(screen.queryByRole("button", { name: "打开 Image Blaster" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "项目中心" })).toHaveLength(1);
    expect(service.submitNode).not.toHaveBeenCalled();
    expect((await db.get(original.id))?.project).toEqual(original);
  });
  it("opens the project center without changing stored projects or creating a placeholder", async () => {
    const service = bridge(); render(<VideoStudio initialProjectCenter askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge} />);
    await screen.findByText("还没有项目"); await new Promise(resolve => setTimeout(resolve, 650));
    expect((await db.catalog()).total).toBe(0); expect(service.saveStoredProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "新建项目" })); const dialog = await screen.findByRole("dialog", { name: "创建独立项目" });
    fireEvent.change(within(dialog).getByLabelText("项目名称"), { target: { value: "Fresh center project" } }); fireEvent.click(within(dialog).getByRole("button", { name: "创建并进入" }));
    await screen.findByText("Fresh center project"); const library = await db.load(); expect(library.projects).toHaveLength(1); expect(library.projects[0].project.id).not.toBe("project_current"); expect(library.projects[0].project.graph.nodes).toEqual([]);
    expect((await db.getProjectPiInstance(library.projects[0].project.id)).instanceId).toMatch(/^pi_/); expect(service.submitNode).not.toHaveBeenCalled();
  });
  it("edits the current project's info without a stale autosave reverting it, preserving its Pi identity", async () => {
    const original = project("center-current", "Original title"); await db.save({ project: original, expectedVersion: null, makeActive: true }); const instance = await db.getProjectPiInstance(original.id);
    const service = bridge(); const askAi = vi.fn(); render(<VideoStudio initialProjectCenter askAi={askAi} providerBridge={service as unknown as VideoStudioBridge} />);
    await screen.findByRole("heading", { name: "Original title" }); expect(service.saveStoredProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "编辑项目：Original title" })); const dialog = await screen.findByRole("dialog", { name: "编辑项目信息" });
    fireEvent.change(within(dialog).getByLabelText("项目名称"), { target: { value: "Updated center title" } }); fireEvent.change(within(dialog).getByLabelText("画幅预设"), { target: { value: "720x1280" } }); fireEvent.click(within(dialog).getByRole("button", { name: "保存项目信息" }));
    await screen.findByRole("heading", { name: "Updated center title" }); await new Promise(resolve => setTimeout(resolve, 650));
    const stored = (await db.get(original.id))!; expect(stored.project.title).toBe("Updated center title"); expect(stored.project.graph).toEqual(original.graph); expect(stored.project.renderSettings.width).toBe(720); expect(await db.getProjectPiInstance(original.id)).toEqual(instance);
    fireEvent.click(screen.getByRole("button", { name: "进入工作区" })); await screen.findByTestId("database-canvas"); expect(await screen.findByText("Updated center title")).toBeTruthy(); expect(askAi).not.toHaveBeenCalled(); expect(service.submitNode).not.toHaveBeenCalled();
  });
  it("rejects a concurrent metadata edit without overwriting the newer database record", async () => {
    const original = project("conflict-center", "Before conflict"); await db.save({ project: original, expectedVersion: null, makeActive: true }); const service = bridge();
    render(<VideoStudio initialProjectCenter askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge} />);
    fireEvent.click(await screen.findByRole("button", { name: "编辑项目：Before conflict" })); const dialog = await screen.findByRole("dialog", { name: "编辑项目信息" });
    await db.save({ project: { ...original, title: "Newer client record" }, expectedVersion: 1 });
    fireEvent.change(within(dialog).getByLabelText("项目名称"), { target: { value: "Stale form title" } }); fireEvent.click(within(dialog).getByRole("button", { name: "保存项目信息" }));
    await within(dialog).findByRole("alert"); expect((await db.get(original.id))?.project.title).toBe("Newer client record"); expect(screen.getByRole("dialog", { name: "编辑项目信息" })).toBeTruthy();
  });
  it("archives only a confirmed inactive project and does not execute its tasks", async () => {
    await db.load({ projects: [project("a", "Current"), project("b", "Archive me")], currentProjectId: "a" }); const service = bridge();
    render(<VideoStudio initialProjectCenter askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge} />);
    fireEvent.click(await screen.findByRole('button', { name: '更多操作：Archive me' }));
    const archiveButton = await screen.findByRole("button", { name: "归档项目：Archive me" }); fireEvent.click(archiveButton);
    expect(await db.get("b")).toBeDefined(); fireEvent.click(within(screen.getByRole("dialog", { name: "确认归档项目" })).getByRole("button", { name: "确认归档" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Archive me" })).toBeNull()); expect(await db.get("b")).toBeUndefined(); expect((await db.load()).activeProjectId).toBe("a"); expect(service.getJob).not.toHaveBeenCalled(); expect(service.submitNode).not.toHaveBeenCalled();
  });
  it("automatically reads a stored project on startup without localStorage or example imports", async () => {
    await db.save({ project: project("episode", "Existing episode"), expectedVersion: null, makeActive: true });
    const service = bridge(); const askAi = vi.fn(); render(<VideoStudio askAi={askAi} providerBridge={service as unknown as VideoStudioBridge} />);
    await screen.findByText("Existing episode canvas");
    expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBeNull(); expect(askAi).not.toHaveBeenCalled(); expect(service.submitNode).not.toHaveBeenCalled(); expect(service.resumeNode).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "项目中心" }));
    await screen.findByRole("heading", {name:"Existing episode"});
  });
  it("migrates legacy history while preferring the newer database snapshot and keeping browser originals", async () => {
    const old = project("p", "Old browser version"), newer = project("p", "Database version");
    localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(old)); localStorage.setItem(LEGACY_HISTORY_KEY, JSON.stringify([old, project("other", "Other legacy")]));
    await db.save({ project: newer, expectedVersion: null, makeActive: true });
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge() as unknown as VideoStudioBridge} />);
    await screen.findByText("Database version canvas");
    expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBe(JSON.stringify(old)); expect((await db.get("other"))?.project.title).toBe("Other legacy");
  });
  it("switches to the latest full database record and remembers the active project independently of the browser", async () => {
    await db.load({ projects: [project("current", "Current"), project("other", "Other")], currentProjectId: "current" });
    const service = bridge(); render(<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge} />);
    await screen.findByText("Current canvas"); fireEvent.click(screen.getByRole("button", { name: "项目中心" }));
    fireEvent.click(within((await screen.findByRole("heading",{name:"Other"})).closest("article")!).getByRole("button",{name:"进入工作区"})); await screen.findByText("Other canvas");
    expect((await db.load()).activeProjectId).toBe("other"); expect(service.getStoredProject).toHaveBeenCalledWith("other");
    expect(service.submitNode).not.toHaveBeenCalled();
  });
  it("does not switch or overwrite the database when saving current edits fails", async () => {
    await db.load({ projects: [project("current", "Current"), project("other", "Other")], currentProjectId: "current" });
    const service = bridge(); service.saveStoredProject.mockRejectedValue(Error("数据库磁盘写入失败"));
    render(<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge} />);
    await screen.findByText("Current canvas"); fireEvent.click(screen.getByRole("button", { name: "项目中心" }));
    await screen.findByText(/数据库磁盘写入失败/);
    expect(within(screen.getByTestId("database-canvas")).queryByText("Other canvas")).toBeNull();
    expect((await db.load()).activeProjectId).toBe("current"); expect(service.getStoredProject).not.toHaveBeenCalled();
  });
  it("archives a confirmed history record in SQLite and does not resurrect it from legacy input", async () => {
    await db.load({ projects: [project("current", "Current"), project("old", "Old")], currentProjectId: "current" });
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge() as unknown as VideoStudioBridge} />);
    await screen.findByText("Current canvas"); fireEvent.click(screen.getByRole("button", { name: "项目中心" }));
    fireEvent.click(await screen.findByRole('button', { name: '更多操作：Old' }));
    fireEvent.click(await screen.findByRole("button",{name:"归档项目：Old"})); fireEvent.click(within(screen.getByRole("dialog",{name:"确认归档项目"})).getByRole("button",{name:"确认归档"}));
    await waitFor(() => expect(screen.queryByRole("heading",{name:"Old"})).toBeNull());
    expect(await db.get("old")).toBeUndefined(); expect((await db.load({ projects: [project("old", "Old")] })).projects.some(p => p.project.id === "old")).toBe(false);
  });
  it("creates a clean project with its own Pi identity and restores the old project context", async () => {
    await db.save({ project: project("old-project", "Old project"), expectedVersion: null, makeActive: true });
    await db.appendChat({ projectId: "old-project", messages: [{ id: "old-message", role: "user", text: "Old project private conversation" }] });
    const oldInstance = await db.getProjectPiInstance("old-project");
    const service = { ...bridge(), loadStudioChat: vi.fn(input => db.loadChat(input)), appendStudioChat: vi.fn(input => db.appendChat(input)), getProjectPiInstance: vi.fn(id => db.getProjectPiInstance(id)) };
    const askAi = vi.fn(); render(<VideoStudio askAi={askAi} providerBridge={service as unknown as VideoStudioBridge} />);
    await screen.findByText("Old project canvas"); await screen.findByText("Old project private conversation");
    fireEvent.click(screen.getByLabelText("项目操作")); fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
    fireEvent.change(screen.getByLabelText("新项目名称"), { target: { value: "Fresh project" } });
    fireEvent.click(screen.getByRole("button", { name: "创建独立项目" }));
    await screen.findByText("Fresh project");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建项目与 Pi 实例" })).toBeNull());
    const library = await db.load(), id = library.activeProjectId!;
    expect(id).not.toBe("old-project"); expect(id).toMatch(/^project_/);
    const fresh = (await db.get(id))!.project;
    expect(fresh.graph.nodes).toEqual([]); expect(fresh.graph.edges).toEqual([]); expect(fresh.assetIndex).toEqual({}); expect(fresh.timeline.clips).toEqual([]);
    expect((await db.loadChat({ projectId: id })).messages).toEqual([]); expect((await db.loadNodeHistory({ projectId: id })).entries).toEqual([]);
    expect((await db.getProjectPiInstance(id)).instanceId).not.toBe(oldInstance.instanceId);
    expect(screen.queryByText("Old project private conversation")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "项目中心" }));
    fireEvent.click(within((await screen.findByRole("heading",{name:"Old project"})).closest("article")!).getByRole("button",{name:"进入工作区"}));
    await screen.findByText("Old project canvas"); await screen.findByText("Old project private conversation");
    expect(await db.getProjectPiInstance("old-project")).toEqual(oldInstance); expect(askAi).not.toHaveBeenCalled(); expect(service.submitNode).not.toHaveBeenCalled();
  });
  it("keeps conflicting emergency backup contents while reading and saving the authoritative database project", async () => {
    await db.save({ project: project("p", "Initial"), expectedVersion: null, makeActive: true });
    await db.save({ project: project("p", "Newer"), expectedVersion: 1 });
    const pending = JSON.stringify({ project: project("p", "Unsubmitted edits"), expectedVersion: 1 }); localStorage.setItem(DATABASE_PENDING_KEY, pending);
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge() as unknown as VideoStudioBridge} />);
    await screen.findByText("Newer canvas"); fireEvent.click(screen.getByRole("button", { name: "项目中心" }));
    await waitFor(()=>expect(screen.queryByRole("button",{name:"历史记录"})).toBeNull());
    expect(localStorage.getItem(DATABASE_PENDING_KEY)).toBe(pending); expect((await db.get("p"))?.project.title).toBe("Newer");
  });
});

it('preserves the active chat when returning through the project center without appending a synthetic history message', async () => {
  const original = project('chat-reopen','同一项目');
  await db.save({project:original,expectedVersion:null,makeActive:true});
  await db.appendChat({projectId:original.id,messages:[{id:'original-user',role:'user',text:'继续上一次的运镜'}]});
  const service={...bridge(),loadStudioChat:vi.fn(input=>db.loadChat(input)),appendStudioChat:vi.fn(input=>db.appendChat(input))};
  render(<VideoStudio initialProjectCenter askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge}/>);
  await screen.findByRole('heading',{name:'同一项目'});
  await waitFor(()=>expect(service.loadStudioChat).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button',{name:'进入工作区'}));
  await screen.findByText('同一项目 canvas');
  expect(screen.getByText('继续上一次的运镜')).toBeTruthy();
  expect(service.appendStudioChat).not.toHaveBeenCalled();
});

it.each(['running','settling'] as const)('reopens a %s project from the center without rewriting its host revision',async phase=>{
  const original=project('busy','自动创作项目');
  await db.save({project:original,expectedVersion:null,makeActive:true});
  const task={id:'existing',kind:'blender',projectId:'busy',nodeId:'busy-node',baseRevision:'r',currentRevision:'r',
    phase:'creating',status:phase==='running'?'running':'completed',settling:true,history:[],modelCalls:8,toolCalls:1,repairs:0,
    policy:{maxToolCalls:32,maxRepairs:3,maxDurationMs:2400000},createdAt:NOW,updatedAt:NOW};
  const service={...bridge(),getNodeAgentTask:vi.fn(async()=>structuredClone(task)),cancelNodeAgentTask:vi.fn(),startFullSceneAutomation:vi.fn()};
  render(<VideoStudio initialProjectCenter askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge}/>);
  const open=await screen.findByRole('button',{name:'进入工作区'});
  await waitFor(()=>expect(service.getNodeAgentTask.mock.calls.length).toBeGreaterThan(1));
  fireEvent.click(open);
  await screen.findByTestId('database-canvas');
  expect(screen.getByRole('button',{name:'查看 Agent 执行进度'})).toBeTruthy();
  expect(screen.getByRole('button',{name:'停止自动任务'})).toBeTruthy();
  expect(service.saveStoredProject).not.toHaveBeenCalled();
  expect(service.startFullSceneAutomation).not.toHaveBeenCalled();
  expect(service.cancelNodeAgentTask).not.toHaveBeenCalled();
  expect((await db.get(original.id))?.project.headRevision).toBe('r');
});

it("starts a fresh Agent conversation on the same canvas and restores each history independently", async () => {
  const p=project("test_thread","Shared");
  await db.save({project:p,expectedVersion:null,makeActive:true});
  await db.appendChat({projectId:p.id,messages:[{id:"a",role:"user",text:"旧对话的秘密台词"}]});
  const service={...bridge(),loadStudioChat:vi.fn(input=>db.loadChat(input)),appendStudioChat:vi.fn(input=>db.appendChat(input)),
    getPiStudioAgentStatus:vi.fn().mockResolvedValue({available:true,configured:true,models:[{provider:"test",id:"fixture",name:"Fixture",engine:"pi"}],model:{provider:"test",id:"fixture",name:"Fixture",engine:"pi"}}),
    askPiStudioAgent:vi.fn().mockResolvedValue({configured:true,text:'{"kind":"clarification","message":"新的答复"}'})};
  const app=<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge}/>;
  const view=render(app);
  await screen.findByText("旧对话的秘密台词");
  const button=()=>screen.getByRole("button",{name:"新对话"}) as HTMLButtonElement;
  await waitFor(()=>expect(button().disabled).toBe(false));
  fireEvent.click(button());
  await waitFor(()=>expect(button().disabled).toBe(false));
  expect(screen.queryByText("旧对话的秘密台词")).toBeNull();
  expect(screen.getByTestId("database-canvas").textContent).toContain("Shared canvas");
  fireEvent.change(screen.getByLabelText("Studio prompt"),{target:{value:"设计一段新的对白"}});
  fireEvent.submit(screen.getByLabelText("Studio planner composer"));
  await screen.findByText("新的答复");
  expect(service.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({conversationId:expect.stringMatching(/^chat_/),conversation:[]}));
  await waitFor(()=>expect(button().disabled).toBe(false));
  view.unmount();
  render(app);
  await screen.findByText("新的答复");
  expect(screen.queryByText("旧对话的秘密台词")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"对话历史"}));
  fireEvent.click(within(screen.getByLabelText("项目对话")).getByRole("button",{name:/旧对话的秘密台词/}));
  await screen.findByText("旧对话的秘密台词");
  expect(screen.queryByText("新的答复")).toBeNull();
  expect(service.askPiStudioAgent).toHaveBeenCalledOnce();
  expect(service.submitNode).not.toHaveBeenCalled();
});
