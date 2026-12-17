import type { StudioAsset } from "@jarvis/runtime/videoStudio/browser";
import { previewMediaUri, isLocalStudioMediaUri } from "./previewMediaUri";
import { loadLocalAssetFile } from "./localAssetStore";

export const MEDIA_BYTE_LIMIT = 128 * 1024 * 1024;
export async function readStudioAssetFile(projectId: string, asset: StudioAsset, signal: AbortSignal, byteLimit = MEDIA_BYTE_LIMIT): Promise<Blob> {
  if (!Number.isSafeInteger(byteLimit) || byteLimit <= 0 || byteLimit > MEDIA_BYTE_LIMIT) throw new Error("无效的素材读取上限。");
  const limitLabel = `${byteLimit / 1024 / 1024} MB`;
  signal.throwIfAborted();
  const local = asset.uri.startsWith("blob:") ? await loadLocalAssetFile(projectId, asset.id).catch(() => undefined) : undefined;
  signal.throwIfAborted();
  if (local) { if (local.size > byteLimit) throw new Error(`「${asset.name}」超过 ${limitLabel}。`); return local; }
  const uri = previewMediaUri(asset);
  if (!/^(https?:|blob:|file:)/i.test(uri) && !isLocalStudioMediaUri(uri)) throw new Error(`「${asset.name}」没有可读取的文件地址。`);
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(() => controller.abort(new Error("读取素材超时")), 30_000);
  try {
    const response = await fetch(uri, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok || !response.body) throw new Error("读取失败");
    if (Number(response.headers.get("content-length")) > byteLimit) throw new Error("文件过大");
    const reader = response.body.getReader(); const parts: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const chunk = await reader.read(); if (chunk.done) break;
        size += chunk.value.length;
        if (size > byteLimit) { await reader.cancel(); throw new Error("文件过大"); }
        parts.push(chunk.value);
      }
    } finally { reader.releaseLock(); }
    signal.throwIfAborted(); controller.signal.throwIfAborted();
    if (!size) throw new Error("空文件");
    const type = response.headers.get("content-type") ?? asset.mimeType ?? "application/octet-stream";
    if (["image", "audio", "video"].includes(asset.kind) && /text\/html/i.test(type)) throw new Error("返回了网页而不是素材");
    return new Blob(parts, { type });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(`无法读取「${asset.name}」：地址过期、跨域限制、超时或文件超过 ${limitLabel}。请下载后重新导入。`);
  } finally { controller.abort(); clearTimeout(timeout); signal.removeEventListener("abort", cancel); }
}

export function downloadStudioBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob); const link = document.createElement("a");
  link.href = url; link.download = filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 150);
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The browser's object URL is only valid for that page. Store the bytes by
 * digest on Studio's own origin; offline and older hosts retain the IDB path. */
export async function saveBrowserPlayback(projectId:string, file:Blob, format:'mp4'|'wav', signal?:AbortSignal) {
  if (location.protocol!=='http:' || location.hostname!=='127.0.0.1' || !/^[\w-]{1,160}$/.test(projectId) ||
      !file.size || file.size>MEDIA_BYTE_LIMIT) return;
  try {
    const hash = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    const checksum=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    const uri='/api/jarvis/studio-media/'+projectId+'/playback/'+checksum+'.'+format;
    const response=await fetch(uri,{method:'POST',headers:{'X-Jarvis-Studio':'1','Content-Type':format==='mp4'?'video/mp4':'audio/wav'},
      body:file,signal,redirect:'error',credentials:'omit'});
    if (response.status===204) return uri;
  } catch { signal?.throwIfAborted(); }
}
