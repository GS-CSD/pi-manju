import { useEffect, useState, useId } from "react";
import { Copy, Download, FileText, RotateCcw } from "lucide-react";
import type { StudioAsset } from "@jarvis/runtime/videoStudio/browser";
import { RichTextRenderer } from "../RichTextRenderer";
import { DocumentPreviewError, documentDisplay, documentRawPreview, loadDocumentText } from "./documentPreview";
import "./studioDocumentPreview.css";

export function StudioDocumentPreview({ asset, active }: { asset: StudioAsset; active: boolean }) {
  const id = useId();
  const [mode, setMode] = useState<"read" | "raw">("read"), [attempt, setAttempt] = useState(0), [notice, setNotice] = useState("");
  const [state, setState] = useState<{ id: string; uri: string; inline?: string; text?: string; error?: string }>();
  const current = state?.id === asset.id && state.uri === asset.uri && state.inline === asset.text;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController(); let disposed = false;
    const source = { id: asset.id, uri: asset.uri, inline: asset.text };
    setState(source); setMode("read"); setNotice("");
    const timeout = setTimeout(() => controller.abort(), 6000);
    void loadDocumentText(asset, controller.signal).then(text => {
      if (!disposed) setState({ ...source, text });
    }, error => {
      if (!disposed) setState({ ...source, error: error instanceof DocumentPreviewError ? error.message : controller.signal.aborted ? "文档读取超时，请重试或重新导入文件。" : "文档暂时无法读取，请重新导入原文件。项目与时间线未修改。" });
    }).finally(() => clearTimeout(timeout));
    return () => { disposed = true; controller.abort(); clearTimeout(timeout); };
  }, [asset.id, asset.uri, asset.text, asset.mimeType, active, attempt]);
  const text = current ? state?.text : undefined;
  const display = text === undefined ? undefined : documentDisplay(text);
  async function copy() {
    if (text === undefined) return;
    try { await navigator.clipboard.writeText(text); setNotice("已复制完整文档文字"); }
    catch { setNotice("复制失败，请切换原文手动选择，或下载文本。"); }
  }
  function download() {
    if (text === undefined) return;
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${asset.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 100) || "document"}.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="studio-document-preview" aria-label={`文档预览：${asset.name}`}>
    <header><div><FileText size={18} /><strong title={asset.name}>{asset.name}</strong></div><span>{display?.json ? "JSON" : asset.kind === "caption" ? "字幕文档" : "文本 / Markdown"}{text !== undefined ? ` · ${text.length.toLocaleString()} 字符` : ""}</span></header>
    <nav aria-label="文档预览操作">
      <div role="tablist" aria-label="文档查看方式" onKeyDown={event => { if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return; event.preventDefault(); const next = event.key === "Home" ? "read" : event.key === "End" ? "raw" : mode === "read" ? "raw" : "read"; setMode(next); document.getElementById(`${id}-${next}`)?.focus(); }}><button role="tab" id={`${id}-read`} aria-controls={`${id}-body`} tabIndex={mode === "read" ? 0 : -1} aria-selected={mode === "read"} type="button" onClick={() => setMode("read")}>阅读</button><button role="tab" id={`${id}-raw`} aria-controls={`${id}-body`} tabIndex={mode === "raw" ? 0 : -1} aria-selected={mode === "raw"} type="button" onClick={() => setMode("raw")}>原文</button></div>
      <div><button type="button" disabled={text === undefined} onClick={() => void copy()}><Copy size={14} />复制内容</button><button type="button" disabled={text === undefined} onClick={download}><Download size={14} />下载文本</button></div>
    </nav>
    <div className="studio-document-body" role="tabpanel" id={`${id}-body`} aria-labelledby={`${id}-${mode}`} aria-label={mode === "read" ? "文档阅读内容" : "文档原文内容"}>
      {current && state?.error ? <div className="studio-document-unavailable" role="status"><FileText size={32} /><h3>文档暂不可预览</h3><p>{state.error}</p><button type="button" onClick={() => setAttempt(value => value + 1)}><RotateCcw size={14} />重试读取</button></div>
        : text === undefined ? <p role="status">正在读取文档…</p>
        : !text.trim() ? <p role="status">文档内容为空，原素材记录仍保留。</p>
        : mode === "raw" || display?.json ? <pre>{mode === "raw" ? documentRawPreview(text) : display?.preview}</pre>
        : <RichTextRenderer text={display!.preview} allowHtml={false} />}
    </div>
    <div className="studio-document-note" role="status">{notice || (display?.truncated ? "预览已截断（最多 60,000 字符 / 1,500 行）；复制或下载保留已读取的完整文本。" : "只读预览 · 不修改项目，不加入时间线，不调用模型")}</div>
  </section>;
}
