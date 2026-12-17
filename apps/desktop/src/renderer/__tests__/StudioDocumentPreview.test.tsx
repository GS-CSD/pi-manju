import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioAsset } from "@jarvis/runtime/videoStudio/browser";
import { StudioSourceMonitor } from "../videoStudio/editing/StudioSourceMonitor";
import { documentDisplay, documentRawPreview, loadDocumentText } from "../videoStudio/documentPreview";
const asset = (text?: string): StudioAsset => ({ id: "brief", name: "第一集 · 创作需求 结果 1", kind: "document", uri: "jarvis-text:job", mimeType: "text/plain", text, provenance: { source: "generated", parentAssetIds: [] }, createdAt: "2026-10-12T00:00:00Z" });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("safe document source preview", () => {
  it("renders the screenshot's inline Markdown as headings and a real table without fetching", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch); const insert = vi.fn();
    render(<StudioSourceMonitor active asset={asset('# 制作需求表\n\n| 镜号 | 时长 |\n|---|---|\n| 1 | 6秒 |\n\n**风格：** 悬疑')} onInsert={insert} />);
    expect(await screen.findByRole("heading", { name: "制作需求表" })).toBeInTheDocument(); expect(screen.getByRole("table")).toBeInTheDocument(); expect(screen.getByRole("cell", { name: "6秒" })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled(); expect(insert).not.toHaveBeenCalled(); expect(screen.queryByRole("button", { name: "加入时间线" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "原文" })); expect(screen.getByLabelText("文档原文内容")).toHaveTextContent("# 制作需求表");
  });
  it("formats JSON for reading and preserves the actual raw text", async () => {
    render(<StudioSourceMonitor active asset={asset('{"title":"第一集","duration":90}')} />);
    await screen.findByText(/JSON ·/); fireEvent.click(screen.getByRole("tab", { name: "原文" }));
    expect(screen.getByLabelText("文档原文内容").querySelector("pre")!.textContent).toBe('{"title":"第一集","duration":90}');
  });
  it("never parses or executes document HTML, scripts or resource tags", async () => {
    const parser = vi.spyOn(DOMParser.prototype, "parseFromString");
    const view = render(<StudioSourceMonitor active asset={asset('<div><img src="https://untrusted.example/leak" onerror="alert(1)"><script>bad()</script></div>')} />);
    await screen.findByText(/<div>/); expect(parser).not.toHaveBeenCalled(); expect(view.container.querySelector("img,script,iframe")).toBeNull();
  });
  it("reads UTF-8 data URI locally and blocks external or binary documents", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch); const signal = new AbortController().signal;
    expect(await loadDocumentText({ ...asset(), uri: 'data:text/plain;charset=utf-8,%E7%AC%AC%E4%B8%80%E9%9B%86' }, signal)).toBe("第一集");
    await expect(loadDocumentText({ ...asset(), uri: "https://external.example/file.txt" }, signal)).rejects.toThrow(/不会自动下载/);
    await expect(loadDocumentText({ ...asset(), uri: "data:application/pdf;base64,AAAA" }, signal)).rejects.toThrow(/二进制/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not load hidden documents and drops late results after selection changes", async () => {
    let finish!: (response: unknown) => void;
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { finish = resolve; })); vi.stubGlobal("fetch", fetch);
    const old = { ...asset(), id: "old", uri: "blob:old" };
    const view = render(<StudioSourceMonitor active={false} asset={old} />); expect(fetch).not.toHaveBeenCalled();
    view.rerender(<StudioSourceMonitor active asset={old} />); expect(fetch).toHaveBeenCalledOnce();
    const signal = fetch.mock.calls[0][1].signal;
    view.rerender(<StudioSourceMonitor active asset={asset("当前文档")} />); expect(signal.aborted).toBe(true);
    await screen.findByText("当前文档");
    finish({ ok: true, headers: new Headers({ "content-type": "text/plain" }), body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("迟到的旧文档")); controller.close(); } }) });
    await new Promise(resolve => setTimeout(resolve, 0)); expect(screen.queryByText("迟到的旧文档")).toBeNull();
  });
  it("cancels a stalled Blob stream without returning partial text", async () => {
    const cancelled = vi.fn();
    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("partial text")); }, cancel: cancelled });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, headers: new Headers({ "content-type": "text/plain" }), body }));
    const controller = new AbortController(); const pending = loadDocumentText({ ...asset(), uri: "blob:stalled" }, controller.signal);
    await new Promise(resolve => setTimeout(resolve, 0)); controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" }); expect(cancelled).toHaveBeenCalled();
  });
  it("caps oversized content and truncates large display without rewriting the original", async () => {
    await expect(loadDocumentText(asset("中".repeat(400_000)), new AbortController().signal)).rejects.toThrow(/1 MiB/);
    const text = "x".repeat(70_000); expect(documentDisplay(text).truncated).toBe(true); expect(documentRawPreview(text)).toHaveLength(60_000); expect(text).toHaveLength(70_000);
  });
  it("copies the full read-only text only after a click", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined); vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<StudioSourceMonitor active asset={asset("只读文档")} />); await screen.findByText("只读文档");
    expect(writeText).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button", { name: "复制内容" }));
    await screen.findByText("已复制完整文档文字"); expect(writeText).toHaveBeenCalledWith("只读文档");
  });
});
