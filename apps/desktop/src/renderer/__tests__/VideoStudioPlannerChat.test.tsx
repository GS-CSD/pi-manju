import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { VideoStudio } from "../videoStudio/VideoStudio";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
vi.mock("@xyflow/react", () => ({
  Background: () => null, BackgroundVariant: { Dots: "dots" }, Handle: () => null, MarkerType: { ArrowClosed: "arrowclosed" }, MiniMap: () => null, Position: { Left: "left", Right: "right" }, ReactFlow: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
}));
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
function send(text: string) {
  fireEvent.change(screen.getByLabelText("Studio prompt"), { target: { value: text } });
  fireEvent.submit(screen.getByLabelText("Studio planner composer"));
}
function piBridge(askPiStudioAgent = vi.fn().mockResolvedValue({ configured: true, text: '{"kind":"clarification","message":"当前画布有 0 个节点。"}', provider: "test", model: "test", toolCalls: 1 })) {
  return { listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), askPiStudioAgent, cancelPiStudioAgent: vi.fn().mockResolvedValue(undefined), getPiStudioAgentStatus: vi.fn().mockResolvedValue({ available: true, configured: true, model: { provider: "test", id: "test", name: "Test" }, models: [{ provider: "test", id: "test", name: "Test" }], message: "ready" }) } as unknown as VideoStudioBridge;
}
describe("studio planner conversations", () => {
  it("keeps catalog diagnostics collapsed and opens configuration without losing the draft", async () => {
    const bridge = piBridge();
    vi.mocked(bridge.getPiStudioAgentStatus!).mockResolvedValue({
      available: false, configured: false, models: [], message: "PI_NODE_EXECUTABLE 未配置"
    });
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
    const chat = within(screen.getByLabelText("Studio chat workspace"));
    const summary = await chat.findByText("模型目录暂时不可用");
    const details = chat.getByText("PI_NODE_EXECUTABLE 未配置").closest("details");
    expect(details?.open).toBe(false);
    fireEvent.click(summary);
    expect(details?.open).toBe(true);
    expect(chat.getByRole("button", {name:"重试读取目录"})).toBeTruthy();
    fireEvent.click(summary);
    const input = chat.getByLabelText("Studio prompt") as HTMLTextAreaElement;
    fireEvent.change(input, {target:{value:"未发送的分镜"}});
    fireEvent.click(chat.getByRole("button", {name:"配置模型"}));
    expect(screen.getByRole("dialog", {name:"模型与中转配置"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button", {name:"关闭配置"}));
    expect(input.value).toBe("未发送的分镜");
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
  });

  it("prefills welcome prompts and lets keyboard users browse commands without sending or interrupting IME", async () => {
    const bridge = piBridge();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
    await screen.findByText("Test");
    const input = screen.getByLabelText("Studio prompt") as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole("button", {name:"检查画布"}));
    expect(input.value).toContain("查看节点");
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, {target:{value:"/h"}});
    fireEvent.keyDown(input, {key:"ArrowDown", isComposing:true});
    fireEvent.keyDown(input, {key:"Escape", isComposing:true});
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("/h");
    fireEvent.keyDown(input, {key:"ArrowDown"});
    expect(document.activeElement?.textContent).toContain("/history");
    fireEvent.keyDown(document.activeElement!, {key:"ArrowDown"});
    expect(document.activeElement?.textContent).toContain("/help");
    fireEvent.keyDown(document.activeElement!, {key:"Escape"});
    expect(screen.queryByLabelText("对话命令")).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
  });

  it("filters history without renumbering conversations and restores focus on dismissal", async () => {
    const bridge = piBridge();
    bridge.loadStudioChat = vi.fn().mockResolvedValue({messages:[],hasMore:false,conversations:[
      {id:"",title:"初始对话"}, {id:"chat_coast",title:"海岸分镜"}
    ]});
    bridge.appendStudioChat = vi.fn();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
    await screen.findByText("聊天记录已保存");
    const history = screen.getByRole("button", {name:"对话历史"});
    fireEvent.click(history);
    const search = screen.getByLabelText("搜索项目对话");
    expect(document.activeElement).toBe(search);
    fireEvent.change(search,{target:{value:"不存在的标题"}});
    expect(screen.getByText(/未找到匹配的对话/)).toBeTruthy();
    fireEvent.keyDown(search,{key:"Escape"});
    expect(document.activeElement).toBe(screen.getByLabelText("Studio prompt"));
    fireEvent.click(history);
    const reopened = screen.getByLabelText("搜索项目对话");
    fireEvent.change(reopened,{target:{value:"海岸"}});
    fireEvent.keyDown(reopened,{key:"ArrowDown"});
    expect(document.activeElement?.textContent).toContain("海岸分镜");
    fireEvent.click(document.activeElement!);
    await waitFor(() => expect(bridge.loadStudioChat).toHaveBeenLastCalledWith(expect.objectContaining({conversationId:"chat_coast"})));
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
  });

  it("keeps long drafts intact while reading history and jumping back to the latest turn", async () => {
    render(<VideoStudio askAi={vi.fn()} providerBridge={piBridge()}/>);
    await screen.findByText("Test");
    const input = screen.getByLabelText("Studio prompt") as HTMLTextAreaElement;
    const draft = "/path/" + "画".repeat(19994);
    fireEvent.change(input, {target:{value:draft}});
    fireEvent.keyDown(input, {key:"Escape"});
    expect(screen.getByText("20000 / 20000")).toBeTruthy();
    const pane = screen.getByRole("region", {name:"Studio messages"});
    Object.defineProperties(pane, {scrollHeight:{value:1200}, clientHeight:{value:400}});
    fireEvent.scroll(pane, {target:{scrollTop:200}});
    fireEvent.click(screen.getByRole("button", {name:"回到最新"}));
    expect(pane.scrollTop).toBe(1200);
    expect(document.activeElement).toBe(pane);
    expect(screen.queryByText("回到最新")).toBeNull();
    expect(input.value).toBe(draft);
  });
  it('does not restore an incompatible model or engine from a late status refresh', async () => {
    const bridge = piBridge();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    await screen.findByText('Test');
    let finish!: (status: Awaited<ReturnType<NonNullable<VideoStudioBridge['getPiStudioAgentStatus']>>>) => void;
    vi.mocked(bridge.getPiStudioAgentStatus!).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: '对话模型' }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: '选择对话模型' }), { key: 'Escape' });
    fireEvent.change(screen.getByLabelText('Agent 引擎'), { target: { value: 'codex' } });
    finish({ available: true, configured: true, engine: 'pi', model: { provider: 'test', id: 'test', name: 'Test' }, models: [{ provider: 'test', id: 'test', name: 'Test' }], message: 'late' });
    await waitFor(() => expect(screen.getByText('Codex Agent')).toBeTruthy());
    expect((screen.getByLabelText('Agent 引擎') as HTMLSelectElement).value).toBe('codex');
    expect(screen.getByRole('button', { name: '对话模型' }).textContent).toContain('选择模型');
    send('查看节点');
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
  });
  it('dispatches the shared supplier model through the explicitly selected Codex engine', async () => {
    const bridge = piBridge();
    const model = { provider: 'shared', id: 'shared', name: 'Shared', engine: 'pi' as const, engines: ['pi', 'codex'] as ('pi' | 'codex')[] };
    vi.mocked(bridge.getPiStudioAgentStatus!).mockResolvedValue({ available: true, configured: true, models: [model], model, message: 'ready' });
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    await screen.findByText('Shared');
    fireEvent.change(screen.getByLabelText('Agent 引擎'), { target: { value: 'codex' } });
    expect(localStorage.getItem('jarvis.videoStudio.agentEngine')).toBe('codex');
    send('查看节点');
    await screen.findByText('当前画布有 0 个节点。');
    expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({ engine: 'codex', model: { provider: 'shared', id: 'shared' } }));
  });
  it('preserves DSH thinking and dispatch until the engine is explicitly switched', async () => {
    const bridge = piBridge();
    const models = [
      { provider: 'deepseek', id: 'deepseek-flash', name: 'DeepSeek Flash', engine: 'dsh' as const },
      { provider: 'openai-codex', id: 'gpt', name: 'Codex', engine: 'pi' as const }
    ];
    localStorage.setItem('jarvis.videoStudio.piThinkingLevel', 'medium');
    vi.mocked(bridge.getPiStudioAgentStatus!).mockResolvedValue({ engine: 'dsh', available: true, configured: true, model: models[0], models, message: 'ready' });
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    await screen.findByText('DSH Agent');
    expect((screen.getByLabelText('思考级别') as HTMLSelectElement).value).toBe('high');
    expect(screen.queryByRole('option', { name: /^中$/ })).toBeNull();
    send('查看节点');
    await screen.findByText('当前画布有 0 个节点。');
    expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({ engine: 'dsh', model: { provider: 'deepseek', id: 'deepseek-flash' }, thinkingLevel: 'high' }));
    fireEvent.change(screen.getByLabelText('Agent 引擎'), { target: { value: 'pi' } });
    send('未选择模型不能发送');
    expect(bridge.askPiStudioAgent).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '对话模型' })); });
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Codex/ }));
    expect(screen.getByText('Pi Agent')).toBeTruthy();
    expect((screen.getByLabelText('思考级别') as HTMLSelectElement).value).toBe('medium');
    expect(screen.getByRole('option', { name: /^中$/ })).toBeTruthy();
  });
  it("attaches a workflow started by Pi to the existing canvas status tracker without submitting again", async () => {
    const project = createEmptyVideoProject({ id: "pi_workflow", title: "Workflow", prompt: "Test", initialRevisionId: "rev", createdAt: "2026-11-14T00:00:00Z" });
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(project));
    const bridge = piBridge();
    bridge.getPiToolAudit = vi.fn().mockResolvedValue([{ id: "request:1", requestId: "dynamic", tool: "studio_workflow_start", status: "completed", timestamp: project.updatedAt, startedAt: project.updatedAt,
      execution: { kind: "workflow", id: "pi-workflow", projectId: project.id, baseRevision: project.headRevision } }]);
    vi.mocked(bridge.getPiToolAudit).mockImplementation(async requestId => [{ id: `${requestId}:1`, requestId: requestId!, tool: "studio_workflow_start", status: "completed", timestamp: project.updatedAt, startedAt: project.updatedAt,
      execution: { kind: "workflow", id: "pi-workflow", projectId: project.id, baseRevision: project.headRevision } }]);
    bridge.getWorkflow = vi.fn().mockResolvedValue({ id: "pi-workflow", projectId: project.id, baseRevision: "rev", status: "succeeded", project, plan: { executeNodeIds: [], reusedNodeIds: [], blockers: [] }, jobs: {}, completedNodeIds: [] });
    bridge.startWorkflow = vi.fn();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '对话模型' }).textContent).toContain('Test'));
    send("执行当前流程");
    await screen.findByText("流程完成");
    expect(bridge.getWorkflow).toHaveBeenCalledWith("pi-workflow");
    expect(bridge.startWorkflow).not.toHaveBeenCalled();
  });
  it("uses the explicitly selected provider and model for the next message without generating on selection", async () => {
    const bridge = piBridge();
    const models = [{ provider: "deepseek", id: "same-id", name: "DeepSeek" }, { provider: "openai-codex", id: "same-id", name: "Codex" }];
    vi.mocked(bridge.getPiStudioAgentStatus!).mockResolvedValue({ available: true, configured: true, model: models[0], models, message: "ready" });
    const askAi = vi.fn(); render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    fireEvent.click(await screen.findByRole("button", { name: "对话模型" }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Codex/ }));
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
    send("查看节点"); await screen.findByText("当前画布有 0 个节点。");
    expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({ model: { provider: "openai-codex", id: "same-id" } }));
    expect(askAi).not.toHaveBeenCalled();
  });
  it("handles the screenshot's arrange request locally and preserves non-position data", async () => {
    const project = createEmptyVideoProject({ id: "layout_chat", title: "Layout", prompt: "Keep", initialRevisionId: "revision", createdAt: "2026-09-17T00:00:00Z" });
    project.graph.nodes = ["one", "two", "three"].map(id => ({ id, title: id, capabilityId: "image.generate", capabilityVersion: "1", position: { x: 10, y: 10 }, params: { prompt: "Keep this prompt" }, inputs: {}, status: "draft", approval: "required", outputAssetIds: [] }));
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(project));
    const bridge = piBridge(), askAi = vi.fn();
    render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    send("帮我整理画布");
    await screen.findByText("本地画布操作：已整理 3 个节点，未改变内容或连线。");
    const stored = () => JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!) as typeof project;
    await waitFor(() => expect(stored().graph.nodes[0].position).not.toEqual({ x: 10, y: 10 }));
    expect(stored().graph.nodes.map(node => ({ ...node, position: { x: 10, y: 10 } }))).toEqual(project.graph.nodes);
    expect(stored().graph.edges).toEqual(project.graph.edges); expect(stored().timeline).toEqual(project.timeline); expect(stored().assetIndex).toEqual(project.assetIndex); expect(stored().brief).toEqual(project.brief);
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled(); expect(askAi).not.toHaveBeenCalled();
    send("撤销整理");
    await screen.findByText("本地画布操作：已恢复整理前的位置。");
    await waitFor(() => expect(stored().graph.nodes).toEqual(project.graph.nodes));
    send("查看节点");
    await screen.findByText("当前画布有 0 个节点。");
    expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({ project: expect.objectContaining({ id: project.id }) }));
    const payload = vi.mocked(bridge.askPiStudioAgent!).mock.calls[0][0];
    expect(JSON.stringify(payload.conversation)).not.toMatch(/帮我整理画布|撤销整理|本地画布操作/);
  });
  it("gives honest local feedback for an empty canvas", async () => {
    const bridge = piBridge(); render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    send("帮我整理画布"); await screen.findByText("本地画布操作：画布还没有节点，无需整理。");
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
  });
  it("does not pretend undo succeeded before an arrangement exists", async () => {
    const project = createEmptyVideoProject({ id: "no_undo", title: "Layout", prompt: "Keep", initialRevisionId: "revision", createdAt: "2026-09-17T00:00:00Z" });
    project.graph.nodes = [{ id: "one", title: "one", capabilityId: "image.generate", capabilityVersion: "1", position: { x: 10, y: 10 }, params: {}, inputs: {}, status: "draft", approval: "required", outputAssetIds: [] }];
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(project));
    const bridge = piBridge(); render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    send("撤销整理");
    await screen.findByText("本地画布操作：没有可撤销的整理记录，或节点位置已变化；画布未修改。");
    expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).graph.nodes).toEqual(project.graph.nodes);
  });
  it("does not turn a discussion or mixed destructive edit into automatic layout", async () => {
    const bridge = piBridge(); render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    await screen.findByText('Test');
    send("帮我整理画布并删除失败节点"); await screen.findByText("当前画布有 0 个节点。");
    expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({ request: "帮我整理画布并删除失败节点" }));
    expect(screen.queryByText(/本地画布操作/)).toBeNull();
  });
  it("uses actual Pi bridge for node queries, never the legacy askAi route", async () => {
    const bridge = piBridge(); const askAi = vi.fn(); render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    await screen.findByLabelText("对话模型"); send("查看节点"); await screen.findByText("当前画布有 0 个节点。");
    expect(askAi).not.toHaveBeenCalled(); expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({ request: "查看节点", model: { provider: "test", id: "test" } })); expect(screen.queryByRole("button", { name: "应用方案" })).toBeNull();
  });
  it("routes greetings to Pi when the Pi bridge is available", async () => {
    const bridge = piBridge(); const askAi = vi.fn(); render(<VideoStudio askAi={askAi} providerBridge={bridge} />); await screen.findByText('Test'); send("你好");
    await screen.findByText("当前画布有 0 个节点。"); expect(bridge.askPiStudioAgent).toHaveBeenCalled(); expect(askAi).not.toHaveBeenCalled();
  });
  it("does not fall back to askAi on a Pi runtime failure", async () => {
    const bridge = piBridge(vi.fn().mockRejectedValue(new Error("Pi 登录失效"))); const askAi = vi.fn(); render(<VideoStudio askAi={askAi} providerBridge={bridge} />); await screen.findByText('Test'); send("查看节点");
    await screen.findByText("Pi Agent：Pi 登录失效"); expect(askAi).not.toHaveBeenCalled();
  });
  it("drops a late Pi response after cancellation", async () => {
    let finish!: (value: unknown) => void; const bridge = piBridge(vi.fn().mockImplementation(() => new Promise(resolve => { finish = resolve; }))); render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />); await screen.findByText('Test'); send("查看节点");
    fireEvent.click(await screen.findByRole("button", { name: "停止" })); await screen.findByText("Pi Agent 已停止等待，未自动应用画布方案。已开始的工具操作不会自动撤销，请检查执行记录与任务状态。");
    finish({ configured: true, text: '{"kind":"clarification","message":"不应显示的迟到回复"}', model: "test", provider: "test", toolCalls: 0 });
    await waitFor(() => expect(screen.queryByRole("button", { name: "停止" })).toBeNull()); expect(screen.queryByText("不应显示的迟到回复")).toBeNull();
  });
  it("responds to a greeting locally without model calls or proposal errors", () => {
    const askAi = vi.fn(); render(<VideoStudio askAi={askAi} />); send("你好");
    expect(screen.getByText(/你好！我可以帮你规划和制作视频/)).toBeTruthy();
    expect(askAi).not.toHaveBeenCalled(); expect(screen.queryByText(/方案生成失败/)).toBeNull(); expect(screen.queryByRole("button", { name: "应用方案" })).toBeNull();
  });
  it("shows clarification text and supplies conversation on the next turn without mutating the canvas", async () => {
    const askAi = vi.fn().mockResolvedValueOnce({ configured: true, text: "想做什么主题的视频？" }).mockResolvedValueOnce({ configured: true, text: '{"kind":"clarification","message":"需要什么比例？"}' });
    render(<VideoStudio askAi={askAi} />); send("先帮我聊聊视频想法");
    await screen.findByText("想做什么主题的视频？"); expect(screen.queryByRole("button", { name: "应用方案" })).toBeNull();
    send("30秒的产品广告"); await screen.findByText("需要什么比例？");
    expect(askAi.mock.calls[1][0].message).toContain("先帮我聊聊视频想法");
    expect(askAi.mock.calls[1][0].message).toContain("想做什么主题的视频？");
    expect(screen.queryByText(/方案生成失败/)).toBeNull();
  });
  it("shows connection errors instead of masking them with a JSON parser failure", async () => {
    const askAi = vi.fn().mockResolvedValue({ configured: false, text: "你好", message: "请配置文本模型连接" });
    render(<VideoStudio askAi={askAi} />); send("帮我规划一个产品广告");
    await screen.findAllByText(/请配置文本模型连接/); expect(screen.queryByText(/does not contain a JSON object/)).toBeNull();
  });
  it("continues rejecting invalid structured proposals without an apply button", async () => {
    const askAi = vi.fn().mockResolvedValue({ configured: true, text: '{"operations":' });
    render(<VideoStudio askAi={askAi} />); send("做一个15秒广告");
    await screen.findByText(/方案生成失败/); expect(screen.queryByRole("button", { name: "应用方案" })).toBeNull();
  });
});

it('prefills an editable animation request without sending it or overwriting an existing draft',async()=>{
  const bridge=piBridge();
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  await screen.findByText('Test');
  const prompt=screen.getByLabelText('Studio prompt') as HTMLTextAreaElement;
  fireEvent.click(screen.getByRole('button',{name:'代码动画'}));
  expect(prompt.value).toContain('Canvas');
  expect(document.activeElement).toBe(prompt);
  fireEvent.change(prompt,{target:{value:'用户自己的输入'}});
  fireEvent.click(screen.getByRole('button',{name:'设计运镜'}));
  expect(prompt.value).toBe('用户自己的输入');
  expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
});

it('keeps engine selection compact and plans directly without a storage check',async()=>{
  const bridge=piBridge();
  bridge.getMediaStorageStatus=vi.fn();
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  await screen.findByText('Test');
  const composer=within(screen.getByLabelText('Studio planner composer'));
  expect(composer.queryByRole('button',{name:/建模引擎 自动/})).toBeNull();
  fireEvent.change(composer.getByLabelText('选择建模引擎'),{target:{value:'three'}});
  expect(localStorage.getItem('jarvis.studio.modelingEngine')).toBe('three');
  send('生成3D建模和跟拍镜头');
  await screen.findByText('当前画布有 0 个节点。');
  expect(bridge.getMediaStorageStatus).not.toHaveBeenCalled();
  expect(bridge.askPiStudioAgent).toHaveBeenCalledOnce();
});

it('restores the exact route after transient catalog failure and blocks sends while offline',async()=>{
  const bridge=piBridge();
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  await screen.findByText('Test');
  fireEvent.click(within(screen.getByLabelText('Studio chat workspace')).getByRole('button',{name:'模型与中转配置'}));
  vi.mocked(bridge.getPiStudioAgentStatus!).mockRejectedValueOnce(Error('temporary'));
  fireEvent.click(screen.getByRole('button',{name:'刷新 Agent 配置'}));
  await screen.findByText(/无法获取 Agent 配置/);
  await screen.findByText(/模型目录暂时不可用/);
  send('查看节点');
  expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'刷新 Agent 配置'}));
  await screen.findByText(/已刷新 Agent 配置/);
  fireEvent.click(screen.getByRole('button',{name:'关闭配置'}));
  await screen.findByText('Test');
  send('查看节点');
  await waitFor(()=>expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({engine:'pi',model:{provider:'test',id:'test'}})));
});
it('applies the saved provider and model effort to the next real bridge request shape',async()=>{
  const {savePreference,preferenceKey}=await import('../videoStudio/providers/cindy/modelPreferences');
  const bridge=piBridge();
  const m={id:'my-model',provider:'studio-api-account1',name:'Example provider',engine:'pi' as const,reasoning:true};
  vi.mocked(bridge.getPiStudioAgentStatus!).mockResolvedValue({engine:'pi',available:true,configured:true,models:[m],model:m,message:'ready'});
  savePreference(preferenceKey('account1',m.id),{effort:'medium'});
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  await screen.findByText(m.name);
  expect((screen.getByLabelText('思考级别') as HTMLSelectElement).value).toBe('medium');
  send('查看项目概况');
  await waitFor(()=>expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({thinkingLevel:'medium',model:{provider:m.provider,id:m.id}})));
});

it('keeps a single Codex failure in chat without a duplicate planner error',async()=>{
  const bridge=piBridge(vi.fn().mockRejectedValue(new Error('Codex 调用失败')));
  const model={provider:'shared',id:'shared',name:'Shared',engine:'codex' as const,engines:['codex' as const]};
  vi.mocked(bridge.getPiStudioAgentStatus!).mockResolvedValue({available:true,configured:true,models:[model],model,message:'ready'});
  localStorage.setItem('jarvis.videoStudio.agentEngine','codex');
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  await screen.findByText('Shared');
  send('查看节点');
  await screen.findByText('Codex Agent：Codex 调用失败');
  expect(screen.getAllByText(/Codex 调用失败/)).toHaveLength(1);
  expect(bridge.askPiStudioAgent).toHaveBeenCalledTimes(1);
});

it.each(['codex','pi','dsh'] as const)('opens routing directly from the %s chat settings icon and preserves the draft',async engine=>{
  const bridge=piBridge();
  const model={provider:engine==='dsh'?'deepseek':'studio-api-relay',id:'demo',name:'Demo',engine,engines:[engine]};
  vi.mocked(bridge.getPiStudioAgentStatus!).mockResolvedValue({available:true,configured:true,model,models:[model],message:'ready'});
  localStorage.setItem('jarvis.videoStudio.agentEngine',engine);
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  await screen.findByText('Demo');
  const draft=screen.getByLabelText('Studio prompt') as HTMLTextAreaElement;
  fireEvent.change(draft,{target:{value:'保留未发送的文字'}});
  const chat=within(screen.getByLabelText('Studio chat workspace'));
  const trigger=chat.getByRole('button',{name:'模型与中转配置'});
  fireEvent.click(trigger);
  const dialog=screen.getByRole('dialog',{name:'模型与中转配置'});
  expect(within(dialog).getByText('当前使用').parentElement?.textContent?.toLowerCase()).toContain(engine);
  expect(within(dialog).getByRole('button',{name:'刷新 Agent 配置'})).toBeTruthy();
  expect(bridge.askPiStudioAgent).not.toHaveBeenCalled();
  await act(async()=>{fireEvent.keyDown(document.activeElement!,{key:'Escape'});});
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('dialog',{name:'模型与中转配置'})).toBeNull();
  expect(draft.value).toBe('保留未发送的文字');
});
