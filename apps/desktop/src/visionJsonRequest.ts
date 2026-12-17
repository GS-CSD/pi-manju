import { assertProviderUrlAllowed, buildProviderUrl } from "@jarvis/runtime/videoStudio/providerHub";
import { providerConnectionForExecution, type VideoStudioProviderStore } from "./videoStudioService";
import type { SecretStore } from "./videoStudioSecrets";

export type VisionRequestDependencies = { providers: VideoStudioProviderStore; secrets: SecretStore; fetchImpl: typeof fetch };
/** One bounded, non-retried model call. Media is explicitly supplied, never fetched from model-supplied URLs. */
export async function requestVisionJson(deps: VisionRequestDependencies, input: {
  connectionId: string; modelId: string; system: string; text: string; images: string[]; maxTokens?: number;
}, external?: AbortSignal): Promise<{ value: unknown; totalTokens?: number }> {
  const catalog = await deps.providers.load();
  const profile = catalog.connections.find(item => item.id === input.connectionId);
  const available = (models: typeof catalog.models) => models.some(model => model.connectionId === input.connectionId && model.remoteId === input.modelId
    && model.capabilities.some(cap => cap.id === "chat.completions" && cap.verified && cap.status !== "rejected"));
  if (!profile || !available(catalog.models)) throw new Error("请选择已验证的聊天模型连接。");
  const connection = providerConnectionForExecution(profile);
  if (!catalog.manifests.some(item => item.id === connection.manifestId && item.status === "approved")) throw new Error("模型服务商协议尚未批准。");
  if (Object.keys(connection.fixedHeaders).length || Object.keys(connection.fixedQuery).length) throw new Error("图像分析仅支持标准 Bearer Chat Completions 连接。");
  const secret = connection.secretRef ? await deps.secrets.get(connection.secretRef) : undefined;
  if (!secret) throw new Error("模型连接缺少可用 API Key。");
  const fresh = await deps.providers.load(); const current = fresh.connections.find(item => item.id === input.connectionId);
  if (!current || JSON.stringify(providerConnectionForExecution(current)) !== JSON.stringify(connection) || !available(fresh.models)
    || !fresh.manifests.some(item => item.id === connection.manifestId && item.status === "approved")
    || !connection.secretRef || await deps.secrets.get(connection.secretRef) !== secret) throw new Error("模型连接已变更，请重新选择后再分析。");
  const url = new URL(buildProviderUrl(connection.baseUrl, "chat/completions")); assertProviderUrlAllowed(url, connection);
  const controller = new AbortController(); const abort = () => controller.abort(external?.reason);
  external?.addEventListener("abort", abort, { once: true }); if (external?.aborted) abort();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    controller.signal.throwIfAborted();
    const response = await deps.fetchImpl(url, { method: "POST", redirect: "error", signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ model: input.modelId, stream: false, max_completion_tokens: input.maxTokens ?? 1400, response_format: { type: "json_object" }, messages: [
        { role: "system", content: input.system }, { role: "user", content: [{ type: "text", text: input.text }, ...input.images.map(image => ({ type: "image_url", image_url: { url: image, detail: "low" } }))] }
      ] }) });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) { await response.body?.cancel(); throw new Error("模型未接受图片分析请求；请确认此模型和 API 支持图像输入。"); }
    const reader = response.body?.getReader(); if (!reader) throw new Error("模型响应缺失。");
    const chunks: Uint8Array[] = []; let size = 0;
    try { while (true) { controller.signal.throwIfAborted(); const part = await reader.read(); if (part.done) break; size += part.value.byteLength;
      if (size > 64 * 1024) { await reader.cancel(); throw new Error("模型响应过大。"); } chunks.push(part.value); } }
    finally { reader.releaseLock(); }
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")); const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || payload.choices?.[0]?.finish_reason !== "stop") throw new Error("模型没有返回完整结果。");
    return { value: JSON.parse(content), ...(Number.isSafeInteger(payload.usage?.total_tokens) && payload.usage.total_tokens >= 0 ? { totalTokens: payload.usage.total_tokens as number } : {}) };
  } finally { clearTimeout(timer); external?.removeEventListener("abort", abort); }
}
