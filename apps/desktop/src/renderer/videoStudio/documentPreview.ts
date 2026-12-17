import type { StudioAsset } from "@jarvis/runtime/videoStudio/browser";
export const DOCUMENT_MAX_BYTES = 1024 * 1024;
export const DOCUMENT_PREVIEW_CHARS = 60_000;
const textMime = (mime: string) => /^text\/(?:plain|markdown|vtt|csv|tab-separated-values)$|^application\/(?:json|x-subrip|srt)$/i.test(mime.split(";", 1)[0].trim());
export class DocumentPreviewError extends Error {}
function checkSize(text: string) {
  if (new TextEncoder().encode(text).length > DOCUMENT_MAX_BYTES) throw new DocumentPreviewError("文档超过 1 MiB 预览上限，请使用原文件工具查看；项目内容未修改。");
  return text.replace(/^\uFEFF/, "");
}
export async function loadDocumentText(asset: StudioAsset, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (typeof asset.text === "string") return checkSize(asset.text);
  if (asset.uri.startsWith("data:")) {
    if (asset.uri.length > DOCUMENT_MAX_BYTES * 4) throw new DocumentPreviewError("文档超过预览上限。");
    const comma = asset.uri.indexOf(","), header = asset.uri.slice(5, comma);
    if (comma < 0 || !textMime(header.split(";", 1)[0])) throw new DocumentPreviewError("这是二进制或暂不支持的文档格式，不会嵌入活动内容。请使用原文件工具查看。");
    try {
      const body = asset.uri.slice(comma + 1);
      if (/;base64$/i.test(header)) {
        const bytes = Uint8Array.from(atob(body), char => char.charCodeAt(0));
        if (bytes.byteLength > DOCUMENT_MAX_BYTES) throw new DocumentPreviewError("文档超过 1 MiB 预览上限。");
        return checkSize(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      }
      return checkSize(decodeURIComponent(body));
    } catch (error) { if (error instanceof DocumentPreviewError) throw error; throw new DocumentPreviewError("文档编码无法读取，请重新导入 UTF-8 文本文件。"); }
  }
  if (!asset.uri.startsWith("blob:")) throw new DocumentPreviewError("该素材尚无可读取的文档文字。原素材记录保留，请重新导入文本文件；不会自动下载远程地址或重新生成。");
  if (asset.mimeType && !textMime(asset.mimeType)) throw new DocumentPreviewError("这是二进制或暂不支持的文档格式，请使用原文件工具查看。");
  const response = await fetch(asset.uri, { signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
  if (!response.ok) throw new DocumentPreviewError("本地文档无法读取，请重新导入原文件。");
  const mime = response.headers.get("content-type");
  if (mime && !textMime(mime)) throw new DocumentPreviewError("文档不是可预览的文本格式，请使用原文件工具查看。");
  const reader = response.body?.getReader();
  if (!reader) throw new DocumentPreviewError("文档读取流不可用，请重新导入 UTF-8 文本文件。");
  const chunks: Uint8Array[] = []; let bytes = 0;
  const cancelled = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancelled, { once: true });
  try {
    while (true) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const part = await reader.read(); if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > DOCUMENT_MAX_BYTES) throw new DocumentPreviewError("文档超过 1 MiB 预览上限。");
      chunks.push(part.value);
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  } finally { signal.removeEventListener("abort", cancelled); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  const buffer = new Uint8Array(bytes); let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  try { return checkSize(new TextDecoder("utf-8", { fatal: true }).decode(buffer)); }
  catch { throw new DocumentPreviewError("文档编码无法读取，请重新导入 UTF-8 文本文件。"); }
}
export function documentRawPreview(text: string) { return text.split("\n").slice(0, 1500).join("\n").slice(0, DOCUMENT_PREVIEW_CHARS); }
export function documentDisplay(text: string) {
  let formatted = text, json = false;
  if (text.length <= 100_000 && /^[\s]*[\[{]/.test(text)) {
    try { formatted = JSON.stringify(JSON.parse(text), null, 2); json = true; } catch { /* Keep ordinary text. */ }
  }
  const preview = documentRawPreview(formatted);
  return { preview, json, truncated: preview.length < formatted.length };
}
