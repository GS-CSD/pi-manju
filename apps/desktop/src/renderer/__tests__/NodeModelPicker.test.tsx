import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NodeModelPicker, modelCategory } from "../videoStudio/providers/NodeModelPicker";
import type { DiscoveredModel, StudioNode } from "@jarvis/runtime/videoStudio/browser";
import type { ProviderConnectionSummary } from "../../videoStudioService";
afterEach(cleanup);
function openMenu() {
  fireEvent.click(screen.getByLabelText("选择节点模型"));
  return screen.getByRole("combobox", { name: "搜索节点模型" });
}
const node = { id: "a", capabilityId: "audio.tts", params: {} } as StudioNode;
const providers = [{ id: "p", name: "MiniMax" }] as ProviderConnectionSummary[];
const models = [{ connectionId: "p", remoteId: "speech", displayName: "Speech", capabilities: [{ id: "audio.tts", operationId: "speak", verified: false, status: "suggested" }] },
  { connectionId: "p", remoteId: "video", displayName: "Video", capabilities: [{ id: "video.generate", operationId: "video", verified: true }] }] as DiscoveredModel[];
it("classifies text and audio separately and saves an explicit choice without executing", () => {
  const onBind = vi.fn();
  render(<NodeModelPicker node={node} providers={providers} models={models} disabled={false} onBind={onBind} onConfigure={() => {}} />);
  expect(modelCategory("script.write")).toBe("文本");
  openMenu();
  expect(screen.getByText("语音模型")).toBeVisible();
  expect(screen.queryByRole("option", { name: /Video/ })).not.toBeInTheDocument();
  expect(onBind).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("option", { name: /Speech.*待确认/ }));
  expect(onBind).toHaveBeenCalledWith({ connectionId: "p", modelId: "speech", operationId: "speak" });
  expect(screen.getByLabelText("选择节点模型")).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("option", { name: /Video/ })).not.toBeInTheDocument();
});

it.each([
  ["video.generate", "视频"],
  ["audio.music", "音乐"],
  ["script.write", "文本"]
])("maps %s to the matching model family", (capabilityId, expectedCategory) => {
  expect(modelCategory(capabilityId)).toBe(expectedCategory);
});
it("keeps an unavailable saved binding instead of selecting another model", () => {
  const onBind = vi.fn();
  render(<NodeModelPicker node={{ ...node, providerBinding: { connectionId: "gone", modelId: "fixed", operationId: "old" } }} providers={providers} models={models} disabled={false} onBind={onBind} onConfigure={() => {}} />);
  expect(screen.getByLabelText("选择节点模型")).toHaveTextContent("fixed不可用");
  expect(onBind).not.toHaveBeenCalled();
});
it.each(["brief.input", "script.write"])("restricts %s to text models", capabilityId => {
  const onBind = vi.fn();
  const textModels = [{ ...models[0], remoteId: "MiniMax-M3", displayName: "MiniMax-M3", capabilities: [{ id: "chat.completions", operationId: "chat", verified: true, source: "manifest" }] }] as DiscoveredModel[];
  render(<NodeModelPicker node={{ ...node, capabilityId }} providers={providers} models={[...textModels, ...models]} disabled={false} onBind={onBind} onConfigure={() => {}} />);
  openMenu();
  expect(screen.getByText("文本模型")).toBeVisible();
  expect(screen.queryByRole("option", { name: /Speech|Video|音频|视频|图片/ })).not.toBeInTheDocument();
  expect(screen.getByRole("option", { name: /MiniMax-M3/ })).toBeEnabled();
  fireEvent.click(screen.getByRole("option", { name: "MiniMax-M3" }));
  expect(onBind).toHaveBeenCalledWith({ connectionId: "p", modelId: "MiniMax-M3", operationId: "chat" });
});
it('offers official video channels when another video provider is already configured, opening the chosen template without binding', () => {
  const onConfigure = vi.fn(), onBind = vi.fn();
  render(<NodeModelPicker node={{ ...node, capabilityId: 'video.generate' }} models={models} providers={providers} disabled={false} onBind={onBind} onConfigure={onConfigure} />);
  openMenu();
  const channels = screen.getByRole('region', { name: '可接入的视频渠道' });
  fireEvent.click(within(channels).getByRole('button', { name: /Seedance 视频/ }));
  expect(onConfigure).toHaveBeenCalledWith('seedance');
  expect(onBind).not.toHaveBeenCalled();
  expect(within(channels).queryByRole('button', { name: /Seedream|即梦图片|DeepSeek/ })).toBeNull();
});
it('makes saved Seedance models bindable while preserving other providers and hiding its redundant setup shortcut', () => {
  const ark = { id: 'ark', name: 'Ark', templateId: 'seedance', manifestId: 'volcengine-seedance' } as ProviderConnectionSummary;
  const seedance = { ...models[1], connectionId: 'ark', remoteId: 'ep-video', displayName: 'Seedance account model' };
  const onBind = vi.fn();
  render(<NodeModelPicker node={{ ...node, capabilityId: 'video.generate' }} models={[...models, seedance]} providers={[...providers, ark]} disabled={false} onBind={onBind} onConfigure={vi.fn()} />);
  openMenu();
  expect(screen.getByRole('option', { name: /Seedance account model/ })).toBeEnabled();
  expect(screen.getByRole('option', { name: /^Video/ })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /Seedance 视频/ })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: /Seedance account model/ }));
  expect(onBind).toHaveBeenCalledWith({ connectionId: 'ark', modelId: 'ep-video', operationId: 'video' });
  fireEvent.change(openMenu(), { target: { value: 'absent-model' } });
  expect(screen.getByText('没有匹配的模型，请调整搜索条件。')).toBeVisible();
  expect(screen.queryByText('暂无视频模型，请先配置对应接口。')).toBeNull();
});

it('filters by provider, navigates via keyboard and keeps the operation of the selected model', () => {
  const onBind = vi.fn();
  const second = { ...models[0], remoteId: 'speech-v2', displayName: 'Voice 2' };
  render(<NodeModelPicker node={node} models={[...models, second]} providers={providers} disabled={false} onBind={onBind} onConfigure={vi.fn()}/>);
  const search = openMenu();
  expect(search).toHaveFocus();
  fireEvent.change(search, {target: {value: 'minimax'}});
  expect(screen.getAllByRole('option')).toHaveLength(2);
  fireEvent.keyDown(search, {key:'ArrowDown'});
  fireEvent.keyDown(search, {key:'Enter', isComposing:true});
  expect(onBind).not.toHaveBeenCalled();
  fireEvent.keyDown(search, {key:'Enter'});
  expect(onBind).toHaveBeenCalledWith({connectionId:'p', modelId:'speech-v2', operationId:'speak'});
  expect(screen.getByLabelText('选择节点模型')).toHaveFocus();
});
it('opens by keyboard, clears an empty search and jumps to either end without binding', () => {
  const onBind = vi.fn();
  const second = { ...models[0], remoteId: 'second', displayName: 'Second' };
  render(<NodeModelPicker node={node} models={[...models, second]} providers={providers} disabled={false} onBind={onBind} onConfigure={vi.fn()}/>);
  fireEvent.keyDown(screen.getByLabelText('选择节点模型'), {key:'ArrowDown'});
  const input = screen.getByRole('combobox');
  fireEvent.change(input,{target:{value:'absent'}});
  expect(screen.getByRole('status')).toHaveTextContent('没有匹配的模型');
  fireEvent.click(screen.getByRole('button',{name:'清空节点模型搜索'}));
  expect(input).toHaveFocus();
  expect(input).toHaveValue('');
  fireEvent.keyDown(input,{key:'End'});
  expect(document.getElementById(input.getAttribute('aria-activedescendant')!)).toHaveTextContent('Second');
  fireEvent.keyDown(input,{key:'Home'});
  expect(document.getElementById(input.getAttribute('aria-activedescendant')!)).toHaveTextContent('Speech');
  expect(onBind).not.toHaveBeenCalled();
});

it('preserves the binding during search and dismissal, and allows explicit clearing', () => {
  const onBind = vi.fn();
  const fixed = {...node,providerBinding:{connectionId:'p',modelId:'speech',operationId:'speak'}};
  render(<NodeModelPicker node={fixed} models={models} providers={providers} disabled={false} onBind={onBind} onConfigure={vi.fn()}/>);
  const search = openMenu();
  expect(screen.getByRole('option')).toHaveAttribute('aria-selected','true');
  fireEvent.change(search,{target:{value:'none'}});
  fireEvent.keyDown(search,{key:'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
  openMenu();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onBind).not.toHaveBeenCalled();
  openMenu();
  fireEvent.click(screen.getByRole('button',{name:'解除绑定'}));
  expect(onBind).toHaveBeenCalledWith(undefined);
});
