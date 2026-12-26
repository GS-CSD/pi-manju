import "@testing-library/jest-dom/vitest";
import { useLayoutEffect } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PiModelPicker, piStudioModelKey } from "../videoStudio/providers/PiModelPicker";

afterEach(cleanup);
const models = [
  { provider: "deepseek", id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
  { provider: "deepseek", id: "deepseek-flash", name: "DeepSeek Flash" },
  { provider: "openai-codex", id: "gpt-6-sol", name: "GPT-6 Sol" },
  { provider: "relay", id: "gpt-6-sol", name: "GPT-6 Sol" }
];
function setup() {
  const props = { models, value: piStudioModelKey(models[0]), onChange: vi.fn() };
  const view = render(<PiModelPicker {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "对话模型" }));
  return { ...view, props };
}
describe("conversation model picker", () => {
  it("groups the actual catalog and shows current selection without changing it on open", () => {
    const { props } = setup();
    expect(screen.getByRole("combobox", { name: "搜索对话模型" })).toHaveFocus();
    expect(screen.getAllByRole("option")).toHaveLength(4);
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("DeepSeek V4 Pro");
    expect(within(screen.getByRole("listbox")).getByRole("group", { name: /OpenAI Codex/ })).toBeTruthy();
    expect(props.onChange).not.toHaveBeenCalled();
  });
  it('distinguishes an entirely hidden catalog from an empty one and restores focus on close', async () => {
    const {setVisibility,visibilityKey}=await import('../videoStudio/providers/cindy/modelVisibility');
    const keys=models.map(model=>visibilityKey(model.provider,model.id));
    setVisibility(keys,false);
    try {
      const {props}=setup();
      expect(screen.getByRole('status')).toHaveTextContent('所有模型均已隐藏');
      expect(screen.getByText('0 个可用')).toBeVisible();
      fireEvent.click(screen.getByRole('button',{name:'已隐藏'}));
      expect(screen.getAllByRole('option')).toHaveLength(4);
      fireEvent.click(screen.getByRole('button',{name:'关闭对话模型选择'}));
      expect(screen.getByRole('button',{name:'对话模型'})).toHaveFocus();
      expect(props.onChange).not.toHaveBeenCalled();
    } finally { cleanup(); setVisibility(keys,true); }
  });
  it("searches names, identifiers and provider names, and resets an empty filter", () => {
    setup(); const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "OPENAI sol" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "no-model" } });
    expect(screen.getByRole("status")).toHaveTextContent("没有找到匹配模型");
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(screen.getAllByRole("option")).toHaveLength(4);
  });
  it("filters by provider and preserves provider identity for identical model names", () => {
    const { props } = setup();
    fireEvent.click(within(screen.getByRole("group", { name: "按服务商筛选" })).getByRole("button", { name: /relay/ }));
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.click(screen.getByRole("option", { name: /GPT-6 Sol/ }));
    expect(props.onChange).toHaveBeenCalledWith(JSON.stringify(["relay", "gpt-6-sol"]));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "对话模型" })).toHaveFocus();
  });
  it("navigates filtered models with the keyboard and does not submit the parent form", () => {
    const { props } = setup(); const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "deepseek" } });
    fireEvent.keyDown(input, { key: "End" });
    const activeId = input.getAttribute("aria-activedescendant")!;
    expect(document.getElementById(activeId)).toHaveTextContent("DeepSeek Flash");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(props.onChange).toHaveBeenCalledWith(piStudioModelKey(models[1]));
  });
  it("closes on Escape and outside interaction without changing the model", () => {
    const { props } = setup();
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "对话模型" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "对话模型" }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull(); expect(props.onChange).not.toHaveBeenCalled();
  });
  it("closes when disabled and does not replace a selection missing from the new catalog", () => {
    const { props, rerender } = setup();
    rerender(<PiModelPicker {...props} disabled />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "对话模型" })).toBeDisabled();
    rerender(<PiModelPicker {...props} models={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "对话模型" }));
    expect(screen.getByRole("status")).toHaveTextContent("暂无可用模型");
    expect(props.onChange).not.toHaveBeenCalled();
  });
  it("shows V4.1 metadata while returning the unchanged official Flash model ID", () => {
    const flash = { provider: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash", version: "V4.1", contextWindow: 1_000_000, reasoning: true, inputModalities: ["text", "image"] as ("text" | "image")[] };
    const onChange = vi.fn(); render(<PiModelPicker models={[flash]} value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "对话模型" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "4.1" } });
    const option = screen.getByRole("option");
    expect(option).toHaveTextContent("V4.1"); expect(option).toHaveTextContent("支持思考"); expect(option).toHaveTextContent("图片输入"); expect(option).toHaveTextContent("1M 上下文");
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith(JSON.stringify(["deepseek", "deepseek-flash"]));
  });
});

it('keeps the picker open when Enter confirms an IME composition',()=>{
  const {props}=setup();
  fireEvent.keyDown(screen.getByRole('combobox'), {key:'Enter', isComposing:true});
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(props.onChange).not.toHaveBeenCalled();
});
it('can temporarily reveal a hidden model without permanently changing its visibility',async()=>{
 const {setVisibility,visibilityKey}=await import('../videoStudio/providers/cindy/modelVisibility');
 const id=visibilityKey('relay','gpt-6-sol');
 setVisibility([id],false);
 const {props}=setup();
 expect(screen.getAllByRole('option')).toHaveLength(3);
 fireEvent.click(screen.getByRole('button',{name:'已隐藏'}));
 expect(screen.getAllByRole('option')).toHaveLength(4);
 fireEvent.click(screen.getAllByRole('option')[3]);
 expect(props.onChange).toHaveBeenCalledWith(piStudioModelKey(models[3]));
 fireEvent.click(screen.getByRole('button',{name:'对话模型'}));
 expect(screen.getAllByRole('option')).toHaveLength(3);
 cleanup();setVisibility([id],true);
});

it('keeps a new selection dialog opened as the initial catalog switches engines', () => {
  function Catalog({engine}: {engine:'pi'|'codex'}) {
    // Click as soon as the new engine is visible, before passive effects flush.
    useLayoutEffect(() => {
      if (engine === 'pi') screen.getByRole('button', {name:'对话模型'}).click();
    }, [engine]);
    return <PiModelPicker engine={engine} models={models} value="" onChange={vi.fn()}/>;
  }
  const view=render(<Catalog engine="codex"/>);
  view.rerender(<Catalog engine="pi"/>);
  expect(screen.getByRole('dialog',{name:'选择对话模型'})).toBeVisible();
  view.rerender(<Catalog engine="codex"/>);
  expect(screen.queryByRole('dialog',{name:'选择对话模型'})).toBeNull();
});
