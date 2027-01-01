import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderConfigDialog } from "../videoStudio/providers/ProviderConfigDialog";
import type { ProviderConnectionSummary } from "../../videoStudioService";
import type { DiscoveredModel } from "@jarvis/runtime/videoStudio/providerHub";

afterEach(cleanup);
const provider: ProviderConnectionSummary = { schemaVersion: "jarvis.provider-profile.v2", id: "minimax-chat", name: "MiniMax 文本与规划", baseUrl: "https://api.minimax.cn/v1",
  manifestId: "custom-existing-chat", discoveryMode: "manual", approvedOrigins: ["https://api.minimax.cn"], allowPrivateNetwork: false,
  fixedHeaders: { "X-Workspace": "preserve" }, fixedQuery: { region: "keep" }, credentials: [{ alias: "primary", enabled: true, health: { status: "unknown", failureCount: 0 } }] };
const model: DiscoveredModel = { connectionId: provider.id, remoteId: "MiniMax-M3", displayName: "MiniMax M3", rawMetadata: {}, discoveredAt: "2026-11-13T00:00:00Z",
  capabilities: [{ id: "chat.completions", operationId: "chat.completions", verified: true, status: "confirmed", source: "manual" }] };
function fixture(providers = [provider]) {
  const props = { bridgeAvailable: true, busy: false, open: true, models: [model], providers,
    onClose: vi.fn(), onDelete: vi.fn(), onDiscover: vi.fn(), onSave: vi.fn().mockResolvedValue(provider), onAddCredential: vi.fn(),
    onSetCredentialEnabled: vi.fn(), onDeleteCredential: vi.fn(), onSetCapabilityStatus: vi.fn() };
  return props;
}
describe("minimal provider configuration", () => {
  it('offers API setup directly from empty routes without saving',()=>{
    render(<ProviderConfigDialog {...fixture([])}/>);
    fireEvent.click(screen.getByRole('button',{name:'配置 API 连接'}));
    expect(screen.getByLabelText('搜索供应商')).toBeVisible();
  });
  it('keeps the selected provider and search when returning to the list',async()=>{
    render(<ProviderConfigDialog {...fixture([provider,{...provider,id:'another',name:'其他连接'}])}/>);
    const search=screen.getByLabelText('筛选我的供应商');
    fireEvent.change(search,{target:{value:'其他'}});
    const row=screen.getByRole('button',{name:/其他连接/});
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-current','true');
    fireEvent.click(screen.getByRole('button',{name:'返回供应商与模型'}));
    expect(search).toHaveValue('其他');
    await waitFor(()=>expect(row).toHaveFocus());
  });
  it("keeps the custom form reachable for an unmatched provider search",()=>{
    render(<ProviderConfigDialog {...fixture()}/>);
    fireEvent.click(screen.getByRole("button",{name:"添加供应商"}));
    fireEvent.change(screen.getByLabelText("搜索供应商"),{target:{value:"my-unlisted-relay"}});
    fireEvent.click(screen.getByRole("button",{name:"没找到？添加自定义"}));
    expect(screen.getByLabelText("API 地址")).toBeVisible();
    expect(screen.queryByLabelText("右侧 Agent 协议")).toBeNull();
    expect(screen.getByLabelText("连接名称")).toBeVisible();
  });
  it("configures a named compatible connection from the searchable directory with its own agent protocol", async () => {
    const props=fixture();render(<ProviderConfigDialog {...props}/>);
    fireEvent.click(screen.getByRole("button",{name:"添加供应商"}));
    fireEvent.change(screen.getByLabelText("搜索供应商"),{target:{value:"openai-text"}});
    fireEvent.click(within(screen.getByRole("region",{name:"选择供应商"})).getByRole("button",{name:/OpenAI-compatible/}));
    fireEvent.change(screen.getByLabelText("连接名称"),{target:{value:"Studio relay"}});
    fireEvent.change(screen.getByLabelText("API 地址"),{target:{value:"https://relay.example/v1/responses"}});
    expect(screen.queryByLabelText("右侧 Agent 协议")).toBeNull();
    fireEvent.change(screen.getByLabelText('连接 API Key'), {target:{value:'test-only'}});
    fireEvent.click(screen.getByRole("button",{name:"保存连接"}));
    await waitFor(()=>expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({
      name:"Studio relay",templateId:"openai-text",baseUrl:"https://relay.example/v1",agentProtocol:"openai-responses",discoveryMode:'remote'
    })));
    await waitFor(() => expect(props.onDiscover).toHaveBeenCalledOnce());
    expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('manualModelIds');
  });
  it('configures official Jimeng with AK/SK and fixed service IDs without a Bearer key',async()=>{
    const props=fixture([]);render(<ProviderConfigDialog {...props}/>);
    expect(screen.getByRole('button',{name:/^官方渠道/})).toHaveAttribute('aria-expanded','true');
    expect(screen.queryByRole('button',{name:'配置 火山引擎 · 即梦图片'})).toBeNull();
    expect(screen.queryByRole('button',{name:'配置 火山引擎 · 即梦视频'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'配置 即梦 Jimeng AI'}));
    expect(screen.getByRole('button',{name:'即梦视频 3.0 Pro'})).toHaveAttribute('aria-pressed','true');
    expect(screen.queryByLabelText('连接 API Key')).toBeNull();expect(screen.queryByLabelText('API 地址')).toBeNull();
    expect(screen.queryByLabelText('手动模型 ID')).toBeNull();
    expect(screen.getByRole('button',{name:'即梦图片 4.6'})).toHaveAttribute('aria-pressed','true');
    fireEvent.change(screen.getByLabelText('即梦 Access Key'),{target:{value:'unit-ak'}});fireEvent.change(screen.getByLabelText('即梦 Secret Key'),{target:{value:'unit-secret'}});
    fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
    await waitFor(()=>expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({baseUrl:'https://visual.volcengineapi.com',accessKeyId:'unit-ak',secretAccessKey:'unit-secret',manualModelIds:['jimeng_seedream46_cvtob','jimeng_t2i_v40','jimeng_ti2v_v30_pro'],manifest:expect.objectContaining({operations:expect.objectContaining({'image.generate':expect.objectContaining({requestAdapter:'jimeng-image'})})})})));
    expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('apiKey');expect(props.onDiscover).not.toHaveBeenCalled();
  });
  it('creates an Ark Seedance account from its reusable channel template', async () => {
    const props = fixture([]); render(<ProviderConfigDialog {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'添加供应商'}));
    const directory=within(screen.getByRole('region',{name:'选择供应商'}));
    expect(directory.getByText('更多供应商')).toBeVisible();
    expect(directory.getByText('订阅账号')).toBeVisible();
    fireEvent.click(directory.getByRole('button',{name:/火山方舟 · Seedance 视频/}));
    expect(screen.queryByLabelText('API 地址')).toBeNull();
    fireEvent.change(screen.getByLabelText('连接 API Key'), { target: { value: 'ark-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存连接' }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'seedance', name: '火山方舟 · Seedance 视频', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'ark-key', discoveryMode: 'remote' })));
    expect(props.onSave.mock.calls[0][0].manifest).toMatchObject({ id: 'volcengine-seedance', operations: { 'video.generate': { requestAdapter: 'seedance-video' } } });
  });
  it('loads the same template identity with a saved local account', () => {
    const savedProvider = { ...provider, templateId: 'seedance', manifestId: 'volcengine-seedance', name: 'Ark Seedance' };
    render(<ProviderConfigDialog {...fixture([savedProvider])}/>);
    expect(screen.getByRole('button', { name: /Ark Seedance/ })).toHaveAttribute('aria-pressed','true');
    expect(screen.getByRole('button',{name:/^官方渠道/})).toHaveAttribute('aria-expanded','true');
    expect(screen.queryByRole('button', { name: '配置 火山方舟 · Seedance 视频' })).toBeNull();
  });
  it('uses the official Seedream preset and clears unsaved Jimeng credentials on interface changes',()=>{
    render(<ProviderConfigDialog {...fixture([])}/>);
    fireEvent.click(screen.getByRole('button',{name:'配置 即梦 Jimeng AI'}));
    fireEvent.change(screen.getByLabelText('即梦 Secret Key'),{target:{value:'do-not-retain'}});
    fireEvent.click(screen.getByRole('button',{name:'返回供应商列表'}));
    fireEvent.click(within(screen.getByRole('region',{name:'选择供应商'})).getByRole('button',{name:/^火山方舟 · Seedream 图片/}));
    expect(screen.getByLabelText('连接 API Key')).toHaveValue('');expect(screen.queryByLabelText('即梦 Secret Key')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'返回供应商列表'}));
    fireEvent.click(within(screen.getByRole('region',{name:'选择供应商'})).getByRole('button',{name:/^即梦 Jimeng AI/}));
    expect(screen.getByLabelText('即梦 Secret Key')).toHaveValue('');expect(screen.getAllByText(/正在下线/).length).toBeGreaterThan(0);
  });
  it("shows the saved catalog and its decisions without editable model IDs", () => {
    render(<ProviderConfigDialog {...fixture()} />);
    expect(screen.queryByLabelText("连接 API Key")).toBeNull();
    expect(screen.getByRole('button',{name:'编辑连接'})).toBeVisible();
    expect(screen.queryByLabelText('手动模型 ID')).toBeNull();
    expect(screen.getByText('MiniMax M3')).toBeVisible();
    expect(screen.getByText('已确认')).toBeVisible();
    expect(screen.queryByLabelText("API 地址")).toBeNull();
    expect(screen.queryByLabelText("连接名称")).toBeNull();
    expect(screen.queryByLabelText('模型来源')).toBeNull();
    expect(screen.queryByLabelText("接口描述 JSON")).toBeNull();
    expect(screen.getByLabelText("新 API Key")).not.toBeVisible();
    expect(screen.queryByText(/DPAPI/)).toBeNull();
  });
  it("updates Key without replacing the existing protocol, headers, models or approval", async () => {
    const props = fixture(); render(<ProviderConfigDialog {...props} />);
    fireEvent.click(screen.getByRole('button',{name:'编辑连接'}));
    fireEvent.change(screen.getByLabelText("连接 API Key"), { target: { value: "test-new-key" } });
    fireEvent.click(screen.getByRole("button", { name: "保存连接" }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ id: provider.id, apiKey: "test-new-key", fixedHeaders: provider.fixedHeaders, fixedQuery: provider.fixedQuery, discoveryMode: "manual" }));
    const input = props.onSave.mock.calls[0][0];
    expect(input).not.toHaveProperty("manifest"); expect(input).not.toHaveProperty("manualModelIds");
    await waitFor(() => expect(screen.queryByLabelText("连接 API Key")).toBeNull());
    expect(props.onDiscover).not.toHaveBeenCalled();
  });
  it("automatically supplies the correct official endpoint and protocol when adding MiniMax speech", async () => {
    const props = fixture([]); render(<ProviderConfigDialog {...props} />);
    fireEvent.click(screen.getByRole('button',{name:'配置 MiniMax 官方 · 配音'}));
    expect(screen.queryByLabelText("API 地址")).toBeNull();
    fireEvent.change(screen.getByLabelText("连接 API Key"), { target: { value: "speech-key" } });
    fireEvent.click(screen.getByRole('button', { name: 'Speech 2.8 Turbo' }));
    fireEvent.click(screen.getByRole("button", { name: "保存连接" }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://api.minimaxi.com", apiKey: "speech-key", manualModelIds: ['speech-2.8-hd'],
      manifest: expect.objectContaining({ operations: expect.objectContaining({ "audio.tts": expect.objectContaining({ path: "v1/t2a_v2", requestAdapter: "minimax-tts" }) }) }) })));
  });
  it("lists relay connections alongside official connections with distinct identities", () => {
    const relay = { ...provider, id: "relay", name: "图片中转", baseUrl: "https://relay.example/v1" };
    const props = fixture([provider, relay]); render(<ProviderConfigDialog {...props} />);
    expect(screen.getByRole("button", { name: /图片中转/ })).toBeVisible();
    expect(screen.queryByLabelText("API 地址")).toBeNull();
    expect(props.onSave).not.toHaveBeenCalled();
  });
  it("does not expose custom adapter or advanced connection settings", () => {
    const props = fixture(); render(<ProviderConfigDialog {...props} />);
    expect(screen.queryByText("高级设置")).toBeNull();
    expect(screen.queryByText("自定义 API 适配")).toBeNull();
    expect(screen.queryByLabelText("接口描述 JSON")).toBeNull();
    expect(screen.queryByLabelText("允许私有网络")).toBeNull();
  });
  it('exposes unconfigured official channels alongside existing accounts and creates a separate Seedance account', async () => {
    const props = fixture(); render(<ProviderConfigDialog {...props} />);
    const channels = screen.getByRole('region', { name: '官方渠道接入' });
    expect(within(channels).getByRole('button', { name: '配置 火山方舟 · Seedream 图片' })).toBeVisible();
    expect(within(channels).getByRole('button', { name: '配置 即梦 Jimeng AI' })).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'编辑连接'}));
    fireEvent.change(screen.getByLabelText('连接 API Key'), { target: { value: 'old-unsaved-key' } });
    fireEvent.click(screen.getByRole('button',{name:'取消'}));
    fireEvent.click(within(channels).getByRole('button', { name: '配置 火山方舟 · Seedance 视频' }));
    expect(screen.getByLabelText('连接 API Key')).toHaveValue('');
    expect(screen.getByRole('dialog',{name:/添加 · 火山方舟 · Seedance/})).toBeVisible();
    expect(props.onSave).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('连接 API Key'), { target: { value: 'ark-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存连接' }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    expect(props.onSave.mock.calls[0][0].id).not.toBe(provider.id);
    expect(props.onSave.mock.calls[0][0]).toMatchObject({ templateId: 'seedance', apiKey: 'ark-key', discoveryMode: 'remote' });
  });
  it('opens the requested channel directly and discovers its directory once after saving', async () => {
    const props = fixture(); render(<ProviderConfigDialog {...props} initialTemplateId="seedance" />);
    expect(screen.getByRole('dialog',{name:/添加 · 火山方舟 · Seedance/})).toBeVisible();
    expect(screen.queryByLabelText('模型来源')).toBeNull();
    expect(screen.queryByLabelText('手动模型 ID')).toBeNull();
    expect(props.onDiscover).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('连接 API Key'), { target: { value: 'ark-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存连接' }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'seedance', discoveryMode: 'remote' })));
    await waitFor(() => expect(props.onDiscover).toHaveBeenCalledWith(provider.id));
    expect(props.onDiscover).toHaveBeenCalledOnce();
  });
  it('supplies both image models from a single key, with no automatic approval or discovery', async () => {
    const props = fixture([]); render(<ProviderConfigDialog {...props} initialTemplateId="minimax-image"/>);
    expect(screen.queryByLabelText('手动模型 ID')).toBeNull();
    expect(screen.getByRole('button',{name:'Image 01'})).toHaveAttribute('aria-pressed','true');
    expect(screen.getByRole('button',{name:'Image 01 Live'})).toHaveAttribute('aria-pressed','true');
    fireEvent.change(screen.getByLabelText('连接 API Key'), {target:{value:'image-test'}});
    fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({manualModelIds:['image-01','image-01-live'],discoveryMode:'manual'})));
    expect(props.onDiscover).not.toHaveBeenCalled(); expect(props.onSetCapabilityStatus).not.toHaveBeenCalled();
  });
  it('keeps an existing Hailuo route and adds an H3 variant only after opting in', async () => {
    const video = {...provider,templateId:'minimax-h3',manifestId:'minimax-h3',name:'MiniMax 视频'};
    const props = fixture([video]);
    render(<ProviderConfigDialog {...props} models={[{...model,remoteId:'MiniMax-Hailuo-2.3-Fast',displayName:'Hailuo Fast'},{...model,remoteId:'MiniMax-H3',displayName:'H3'}]}/>);
    expect(screen.getByText('Hailuo Fast')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:/补充内置模型：MiniMax-H3-Max/}));
    expect(props.onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({includePresetModels:true})));
    expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('manualModelIds');
    expect(props.onDiscover).not.toHaveBeenCalled();
  });
  it('does not report success when a blocked connection is saved with a blank key', () => {
    const props = fixture([{...provider,credentials:[{alias:'primary',enabled:true,health:{status:'blocked',failureCount:1}}]}]);
    render(<ProviderConfigDialog {...props}/>);
    fireEvent.click(screen.getByRole('button',{name:'配置连接'}));
    fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
    expect(screen.getByRole('alert')).toHaveTextContent('当前没有可用凭据');
    expect(props.onSave).not.toHaveBeenCalled();
  });
  it('keeps local discovery usable without credentials and prevents empty fixed catalogs', async () => {
    const props = fixture([]); render(<ProviderConfigDialog {...props} initialTemplateId="wan27-i2v"/>);
    fireEvent.click(screen.getByRole('button',{name:'Wan 2.7 图生视频'}));
    fireEvent.change(screen.getByLabelText('连接 API Key'), {target:{value:'unit-test'}});
    fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
    expect(screen.getByRole('alert')).toHaveTextContent('至少选择一个模型');
    expect(props.onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'返回供应商列表'}));
    fireEvent.click(within(screen.getByRole('region',{name:'选择供应商'})).getByRole('button',{name:/^Ollama.*本地模型/}));
    fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
    await waitFor(()=>expect(props.onDiscover).toHaveBeenCalledOnce());
    expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('apiKey');
  });
  it('opens an existing Seedance account for reading models without making a duplicate or losing edits on catalog refresh', () => {
    const ark = { ...provider, id: 'ark', name: 'Ark account', templateId: 'seedance', manifestId: 'volcengine-seedance', discoveryMode: 'remote' as const };
    const props = fixture([provider, ark]);
    const view = render(<ProviderConfigDialog {...props} initialTemplateId="seedance" />);
    expect(screen.queryByLabelText('内置服务商适配')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'编辑连接'}));
    fireEvent.change(screen.getByLabelText('连接 API Key'), { target: { value: 'keep-unsaved' } });
    view.rerender(<ProviderConfigDialog {...props} providers={[provider, { ...ark }]} initialTemplateId="seedance" />);
    expect(screen.getByLabelText('连接 API Key')).toHaveValue('keep-unsaved');
    fireEvent.click(screen.getByRole('button',{name:'取消'}));
    fireEvent.click(screen.getByRole('button', { name: '读取模型' }));
    expect(props.onDiscover).toHaveBeenCalledWith('ark');
    expect(props.onSave).not.toHaveBeenCalled();
    view.rerender(<ProviderConfigDialog {...props} open={false} />);
    view.rerender(<ProviderConfigDialog {...props} initialTemplateId="seedream" />);
    expect(screen.getByRole('dialog',{name:/添加 · 火山方舟 · Seedream/})).toBeVisible();
    expect(screen.getByLabelText('连接 API Key')).toHaveValue('');
  });
});

it('removes duplicate creation and manual fields, keeping deletion confirmed and cancellable',async()=>{
  const props=fixture();
  render(<ProviderConfigDialog {...props}/>);
  expect(screen.queryByText('更多操作')).toBeNull();
  expect(screen.queryByText('添加同类型连接')).toBeNull();
  expect(screen.queryByRole('textbox',{name:/模型名称|模型 ID/})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'删除连接'}));
  expect(props.onDelete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'取消'}));
  expect(screen.queryByRole('button',{name:'确认删除连接'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'删除连接'}));
  fireEvent.click(screen.getByRole('button',{name:'确认删除连接'}));
  expect(props.onDelete).toHaveBeenCalledWith(provider.id);
  await waitFor(()=>expect(screen.queryByText('确认删除连接')).toBeNull());
});

it('offers OpenAI subscription or API access without binding or saving either automatically',()=>{
  const props=fixture([]);
  render(<ProviderConfigDialog {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'添加供应商'}));
  const list=within(screen.getByRole('region',{name:'选择供应商'}));
  fireEvent.click(list.getByRole('button',{name:/^OpenAI 订阅/}));
  expect(screen.getByRole('button',{name:/ChatGPT 订阅/})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:/OpenAI API/}));
  expect(screen.getByLabelText('连接 API Key')).toHaveValue('');
  expect(props.onSave).not.toHaveBeenCalled();
});

it('detects a unique API endpoint, retains its draft on back, and previews only on request',async()=>{
  const props=fixture([]);
  const discoverCatalog=vi.fn().mockResolvedValue([{id:'found-id',name:'Found'}]);
  render(<ProviderConfigDialog {...props} discoverCatalog={discoverCatalog}/>);
  fireEvent.click(screen.getByRole('button',{name:'添加供应商'}));
  fireEvent.click(screen.getByRole('button',{name:'没找到？添加自定义'}));
  fireEvent.change(screen.getByLabelText('API 地址'),{target:{value:'https://api.openai.com/v1'}});
  fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'test-only'}});
  fireEvent.click(await screen.findByRole('button',{name:'使用此渠道'}));
  expect(screen.queryByLabelText('API 地址')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'返回供应商列表'}));
  expect(screen.getByLabelText('连接 API Key')).toHaveValue('test-only');
  expect(discoverCatalog).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'获取模型列表'}));
  expect(await screen.findByText('found-id')).toBeVisible();
  expect(discoverCatalog).toHaveBeenCalledTimes(1);
  expect(props.onSave).not.toHaveBeenCalled();
});

it('filters by modality and limits bulk visibility to the filtered connection without changing capabilities',()=>{
  localStorage.removeItem('jarvis.provider-model-visibility.v1');
  const props=fixture();
  render(<ProviderConfigDialog {...props} models={[model,{...model,remoteId:'image-01',displayName:'image-01',capabilities:[{id:'image.generate',source:'manifest',verified:true,operationId:'image.generate'}]}]}/>);
  fireEvent.click(screen.getByRole('button',{name:'图像'}));
  expect(screen.queryByText('MiniMax M3')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'管理'}));
  fireEvent.click(screen.getByRole('button',{name:'全部隐藏'}));
  fireEvent.click(screen.getByRole('button',{name:'全部'}));
  expect(screen.getByRole('switch',{name:'显示模型 image-01'})).toHaveAttribute('aria-checked','false');
  expect(screen.getByRole('switch',{name:'显示模型 MiniMax-M3'})).toHaveAttribute('aria-checked','true');
  fireEvent.click(screen.getByRole('switch',{name:'显示模型 image-01'}));
  expect(props.onSetCapabilityStatus).not.toHaveBeenCalled();
  expect(props.onSave).not.toHaveBeenCalled();
});
it('recovers from empty supplier and model filters without saving or changing visibility',()=>{
  const props=fixture();
  render(<ProviderConfigDialog {...props}/>);
  const providerSearch=screen.getByLabelText('筛选我的供应商');
  fireEvent.change(providerSearch,{target:{value:'missing'}});
  fireEvent.click(screen.getByRole('button',{name:'清除供应商筛选'}));
  expect(providerSearch).toHaveValue('');
  expect(providerSearch).toHaveFocus();
  const modelSearch=screen.getByLabelText('筛选连接模型');
  fireEvent.change(modelSearch,{target:{value:'missing'}});
  fireEvent.click(screen.getByRole('button',{name:'视频'}));
  expect(screen.getByText('没有匹配的模型')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'重置筛选'}));
  expect(modelSearch).toHaveFocus();
  expect(modelSearch).toHaveValue('');
  expect(screen.getByRole('button',{name:'全部',pressed:true})).toBeVisible();
  expect(screen.getByRole('switch',{name:'显示模型 MiniMax-M3'})).toHaveAttribute('aria-checked','true');
  expect(props.onSave).not.toHaveBeenCalled();
});

it('reorders the provider list without renaming or saving accounts',()=>{
  const props=fixture([provider,{...provider,id:'second',name:'第二个连接'}]);
  render(<ProviderConfigDialog {...props}/>);
  const rail=within(screen.getByLabelText('我的供应商'));
  fireEvent.keyDown(rail.getByRole('button',{name:/第二个连接/}),{key:'ArrowUp',altKey:true});
  expect(rail.getAllByRole('button',{name:/个模型/})[0]).toHaveTextContent('第二个连接');
  expect(props.onSave).not.toHaveBeenCalled();
  localStorage.removeItem('jarvis.providers.order.v1');
});
it('imports only names and safe endpoints as unsaved drafts',async()=>{
 const {readConnectionDrafts}=await import('../videoStudio/providers/cindy/ProviderImportDialog');
 expect(readConnectionDrafts({providers:[{name:'A',baseURL:'https://model.example/v1',apiKey:'secret'}, {baseUrl:'file:///test'},{baseUrl:'https://model.example/?token=key'}]})).toEqual([{name:'A',url:'https://model.example/v1'}]);
});

it('reads the provider window and effort, isolates prices, and restores metadata after reload',()=>{
  localStorage.clear();
  const props=fixture();
  const meta={context_window:1048576,effort:{supported_levels:['low','high','max'],default_level:'high'},cost:{input:0.3,output:1.5}};
  const ui=<ProviderConfigDialog {...props} piModels={[{provider:'studio-api-'+provider.id,id:model.remoteId,name:model.displayName,engine:'pi'}]} models={[{...model,rawMetadata:meta}]}/>;
  const view=render(ui);
  expect(screen.getByText('1,048,576')).toBeVisible();
  expect(screen.getByText('高')).toBeVisible();
  const configure=()=>fireEvent.click(screen.getByRole('button',{name:'配置模型 '+model.remoteId}));
  configure();
  expect(within(screen.getByLabelText('默认推理强度')).queryByText('中')).toBeNull();
  fireEvent.change(screen.getByLabelText('输入单价'),{target:{value:'0'}});
  fireEvent.change(screen.getByLabelText('默认推理强度'),{target:{value:'max'}});
  fireEvent.click(screen.getByRole('button',{name:'保存偏好'}));
  view.unmount();
  render(ui);
  expect(screen.getByText('$0')).toBeVisible();
  expect(screen.getByText('最大')).toBeVisible();
  configure();
  fireEvent.click(screen.getByRole('button',{name:'恢复目录值'}));
  expect(screen.getByText('$0.3')).toBeVisible();
  expect(props.onSave).not.toHaveBeenCalled();
  expect(props.onSetCapabilityStatus).not.toHaveBeenCalled();
  localStorage.clear();
});

it('preserves sort order, restores visibility and does not show a balance or sharing placeholders',()=>{
  localStorage.clear();
  const props=fixture();
  const ui=<ProviderConfigDialog {...props} models={[{...model,remoteId:'z',displayName:'Z'},{...model,remoteId:'a',displayName:'A'}]}/>;
  const view=render(ui);
  expect(screen.queryByText('可用余额')).toBeNull();
  expect(screen.queryByText('远程与分享')).toBeNull();
  fireEvent.change(screen.getByLabelText('排列模型'),{target:{value:'model'}});
  fireEvent.click(screen.getByRole('switch',{name:'显示模型 z'}));
  view.unmount();
  render(ui);
  expect(screen.getByLabelText('排列模型')).toHaveValue('model');
  expect(screen.getAllByRole('switch')[0]).toHaveAccessibleName('显示模型 a');
  expect(screen.getByRole('switch',{name:'显示模型 z'})).toHaveAttribute('aria-checked','false');
  fireEvent.click(screen.getByRole('button',{name:'管理'}));
  fireEvent.click(screen.getByRole('button',{name:'恢复默认显示'}));
  expect(screen.getAllByRole('switch',{checked:true})).toHaveLength(2);
  localStorage.clear();
});

it('imports only supported connection fields from nested application configs',async()=>{
  const {readConnectionDrafts,readCodexToml}=await import('../videoStudio/providers/cindy/importDrafts');
  expect(readCodexToml('[model_providers.a]\nbase_url = "https://relay.example/v1"\nwire_api="responses"\nenv_key="private"')).toEqual([
    {name:'a',url:'https://relay.example/v1',protocol:'openai-responses'}]);
  expect(readConnectionDrafts({provider:{demo:{options:{baseURL:'https://demo.example/v1',apiKey:'private'}}}})).toEqual([{name:'demo',url:'https://demo.example/v1'}]);
  expect(readConnectionDrafts({name:'Studio',endpoints:[{baseUrl:'https://demo.example/v1',protocol:'openai-chat',headers:{a:'private'}},{baseUrl:'https://user:pass@example.org'}]}))
    .toEqual([{name:'Studio',url:'https://demo.example/v1',protocol:'openai-completions'}]);
});

it('saves a display name without credentials or a connection update',async()=>{
  const props=fixture([{...provider,credentials:[]}]);
  const update=vi.fn().mockResolvedValue(true);
  const layout={data:{version:1 as const,revision:0,order:[],aliases:{}},status:'ready' as const,update,reload:vi.fn()};
  render(<ProviderConfigDialog {...props} layout={layout}/>);
  fireEvent.click(screen.getByRole('button',{name:'配置连接'}));
  fireEvent.change(screen.getByLabelText('连接名称'),{target:{value:'新名称'}});
  fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
  await waitFor(()=>expect(screen.queryByLabelText('连接名称')).toBeNull());
  expect(update).toHaveBeenCalledWith({kind:'rename',id:'connection:'+provider.id,name:'新名称'});
  expect(props.onSave).not.toHaveBeenCalled();
  expect(props.onDiscover).not.toHaveBeenCalled();
});

it('configures Kling video and image models together without manual IDs or legacy credentials',async()=>{
  const props=fixture([]);render(<ProviderConfigDialog {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'配置 可灵 Kling AI'}));
  expect(screen.queryByLabelText('API 地址')).toBeNull();
  for(const name of ['Kling 4.5 Preview','Kling 4.0','Kling 4.0 Flash','Kling Image 4.0'])
    expect(screen.getByRole('button',{name})).toHaveAttribute('aria-pressed','true');
  fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'test-key'}});
  fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
  await waitFor(()=>expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({
    baseUrl:'https://api-beijing.klingai.com',apiKey:'test-key',manualModelIds:['kling-4.5-preview','kling-4.0','kling-4.0-flash','kling-image-4.0']})));
  expect(props.onDiscover).not.toHaveBeenCalled();
});

it('configures Vidu through one API key and four built-in models',async()=>{
  const props=fixture([]);render(<ProviderConfigDialog {...props}/>);
  fireEvent.change(screen.getByLabelText('筛选我的供应商'),{target:{value:'vidu'}});
  expect(screen.queryByRole('button',{name:'配置 可灵 Kling AI'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'配置 Vidu'}));
  for(const name of ['Vidu Q4 Preview','Vidu Q3 Pro','Vidu Q3 Turbo','Vidu Q2 图片'])
    expect(screen.getByRole('button',{name})).toHaveAttribute('aria-pressed','true');
  fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'Token test-key'}});
  fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
  expect(props.onSave).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'test-key'}});
  fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
  await waitFor(()=>expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({templateId:'vidu',
    baseUrl:'https://api.vidu.cn',manualModelIds:['viduq4-preview','viduq3-pro','viduq3-turbo','viduq2']})));
  expect(props.onDiscover).not.toHaveBeenCalled();
});

it('configures LibTV with the LiblibAI AK/SK pair and built-in image and video routes',async()=>{
  const props=fixture([]);render(<ProviderConfigDialog {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'配置 LibTV · LiblibAI'}));
  expect(screen.queryByLabelText('连接 API Key')).toBeNull();
  for(const name of ['LibDream 4.5','可灵 O1 · LiblibAI'])
    expect(screen.getByRole('button',{name})).toHaveAttribute('aria-pressed','true');
  fireEvent.change(screen.getByLabelText('LiblibAI Access Key'),{target:{value:'test-ak'}});
  fireEvent.change(screen.getByLabelText('LiblibAI Secret Key'),{target:{value:'test-secret'}});
  fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
  await waitFor(()=>expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({templateId:'liblibai',baseUrl:'https://openapi.liblibai.cloud',
    accessKeyId:'test-ak',secretAccessKey:'test-secret',manualModelIds:expect.arrayContaining(['liblib-dream45','liblib-kling-video-o1'])})));
  expect(props.onDiscover).not.toHaveBeenCalled();
});

it('offers CLI browser login in model providers without API credentials or a duplicate connection',async()=>{
  const libtvAccount=vi.fn().mockResolvedValueOnce({installed:true,loggedIn:false,version:'1.2.1',images:0,videos:0})
    .mockResolvedValue({installed:true,loggedIn:true,version:'1.2.1',images:27,videos:43,connectionId:'account'});
  const changed=vi.fn();
  render(<ProviderConfigDialog {...fixture([])} storageBridge={{libtvAccount} as unknown as import('../../videoStudioBridge').VideoStudioBridge} onCatalogChanged={changed}/>);
  fireEvent.click(screen.getByRole('button',{name:/LibTV CLI 登录/}));
  await screen.findByText('已安装 · 等待登录');
  expect(screen.queryByLabelText('连接 API Key')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'浏览器登录'}));
  expect(await screen.findByText(/已登录 · 27 个图片模型 · 43 个视频模型/)).toBeVisible();
  expect(libtvAccount).toHaveBeenCalledWith('login');
  expect(changed).toHaveBeenCalledOnce();
});
