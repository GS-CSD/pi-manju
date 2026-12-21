import type { JsonObject } from "./model";
import { PROVIDER_MANIFEST_SCHEMA_VERSION, type ProviderManifest, type ModelCapabilityId } from "./providerModel";
export const AI778_API_BASE = "https://api.lk888.ai";
export function createAi778Manifest(capability: ModelCapabilityId): ProviderManifest {
  if (!["image.generate", "video.generate", "audio.tts", "audio.music"].includes(capability)) throw Error("Unsupported AI778 media capability");
  return { schemaVersion: PROVIDER_MANIFEST_SCHEMA_VERSION, id: `ai778-${capability.replace('.', '-')}`, version: 1, title: `AI778 统一媒体 · ${capability}`, status: "approved", metadataCapabilityMaps: [], capabilityRules: [],
    operations: {
      [capability]: { id: capability, capability, method: "POST", path: "v1/media/generate", requestKind: "json", responseKind: "json", requestAdapter: "ai778-media", responseAdapter: "ai778-media", jobMapping: { taskIdPath: "data.task_id", outputPaths: [], pollOperationId: `${capability}.poll` } },
      [`${capability}.poll`]: { id: `${capability}.poll`, capability, method: "GET", path: "v1/media/status", requestKind: "json", responseKind: "json", responseAdapter: "ai778-media", jobMapping: { statusPath: "state", progressPath: "progress", outputPaths: ["result_url"], errorPath: "error", statusMap: { queued: ["queued", "pending"], running: ["running", "processing"], succeeded: ["success"], failed: ["failed", "error"], cancelled: ["cancelled", "canceled"] } } }
    } };
}
export function buildAi778Request(variables: JsonObject): JsonObject {
  if (typeof variables.modelId !== "string" || !variables.modelId.trim() || typeof variables.prompt !== "string" || !variables.prompt.trim()) throw Error("AI778 requires model ID and nonempty prompt");
  const inputs = variables.inputs;
  if (inputs && typeof inputs === "object" && Object.values(inputs).some(items => (Array.isArray(items) ? items : [items]).some(item => item && typeof item === "object" && "kind" in item && ["image", "video", "audio"].includes(String(item.kind))))) throw Error("AI778 reference media parameters require model-specific schema; this route currently accepts text only, no silent media omission");
  const params = variables.params && typeof variables.params === "object" && !Array.isArray(variables.params) ? variables.params : {};
  // Explicit namespace prevents sending internal canvas metadata as provider parameters.
  const supplied = params.mediaParams;
  if (Object.keys(params).some(key => !["prompt", "mediaParams"].includes(key))) throw Error("AI778 parameters must be explicitly placed in mediaParams after checking model documentation");
  if (supplied !== undefined && (!supplied || typeof supplied !== "object" || Array.isArray(supplied))) throw Error("AI778 mediaParams must be an object");
  const encoded = JSON.stringify(supplied ?? {});
  if (encoded.length > 16_000 || /(?:data:|https?:|file:|blob:)/i.test(encoded)) throw Error("AI778 inline uploads/URLs are not enabled by this text-only adapter");
  return { model: variables.modelId.trim(), prompt: variables.prompt.trim(), params: supplied ?? {} };
}
export function normalizeAi778Response(payload: unknown, polling: boolean): JsonObject {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw Error("Invalid AI778 response");
  const envelope = payload as JsonObject;
  if (envelope.code !== undefined && envelope.code !== 200) throw Error("AI778 rejected task; check account/configuration before retrying");
  if (!polling) {
    const data = envelope.data;
    if (!data || typeof data !== "object" || Array.isArray(data) || !["string", "number"].includes(typeof data.task_id) || !/^[\w-]{1,200}$/.test(String(data.task_id))) throw Error("AI778 missing task_id; submission may be ambiguous, reconcile before resubmitting");
    return { data: { task_id: String(data.task_id) } };
  }
  const data = envelope.data && typeof envelope.data === "object" && !Array.isArray(envelope.data) ? envelope.data : envelope;
  if (typeof data.is_final !== "boolean" || typeof data.state !== "string") throw Error("AI778 missing canonical final/state fields");
  if (!data.is_final) return { state: "running", ...(data.progress != null && {progress: data.progress}) };
  if (["failed", "error", "cancelled", "canceled"].includes(data.state)) return { state: data.state, error: "AI778 task failed or cancelled; check original task" };
  if (data.state !== "success" || typeof data.result_url !== "string" || !data.result_url) throw Error("AI778 final task has no usable success output");
  const url = new URL(data.result_url);
  if (url.protocol !== "https:" || url.username || url.password) throw Error("AI778 output must be HTTPS");
  return { state: "success", result_url: url.toString(), progress: 1 };
}
