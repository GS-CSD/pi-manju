import { z } from "zod";
import type { ImageBlasterStep } from "@jarvis/runtime/videoStudio/browser";
import type { SecretStore } from "./videoStudioSecrets";

const WORLD = "https://api.worldlabs.ai/marble/v1";
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
export const imageBlasterStepSchema = z.object({
  id: z.string().min(1).max(200), kind: z.enum(["clean-plate", "object-reference", "world", "mesh", "sound"]),
  provider: z.enum(["fal", "worldlabs"]), model: z.string(), prompt: z.string().trim().min(1).max(4000),
  dependsOn: z.array(z.string()),
  params: z.object({ faceCount: z.number().int().min(40000).max(1500000).optional(), enablePbr: z.boolean().optional(), loop: z.boolean().optional() }).strict()
}).strict();
export const imageBlasterTaskSchema = z.object({
  projectId: z.string().min(1), stepId: z.string().min(1), provider: z.enum(["fal", "worldlabs"]),
  requestId: idSchema, statusUrl: z.string(), resultUrl: z.string(), cancelUrl: z.string().optional()
}).strict();
export type ImageBlasterRemoteTask = z.infer<typeof imageBlasterTaskSchema>;
export class ImageBlasterApprovalDeniedError extends Error {
  constructor() { super("Image Blaster approval required."); }
}
export type ImageBlasterRemoteResult = { status: "queued" | "running" | "succeeded" | "failed"; result?: unknown };
export type ImageBlasterSubmit = { projectId: string; sourceAssetId: string; step: ImageBlasterStep; image?: string };

/** Network-only host adapter. Never expose this object or secret store to the renderer.
 * Callers must persist returned task handles before polling; POST is never retried.
 */
export function createImageBlasterProvider(options: {
  secrets: SecretStore;
  secretReferences: { fal: string; worldlabs: string };
  approve(request: ImageBlasterSubmit): Promise<boolean>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}) {
  const fetcher = options.fetch ?? globalThis.fetch;
  function checkedTask(input: ImageBlasterRemoteTask): ImageBlasterRemoteTask {
    const task = imageBlasterTaskSchema.parse(input);
    if (task.provider !== "worldlabs") throw new Error("Removed provider: legacy task retained for history only; network access disabled.");
    if (task.statusUrl !== `${WORLD}/operations/${task.requestId}` || task.resultUrl !== task.statusUrl || task.cancelUrl) throw new Error("Untrusted World Labs task URL.");
    return task;
  }
  async function request(provider: "fal" | "worldlabs", url: string, method: string, body?: unknown, signal?: AbortSignal): Promise<any> {
    if (provider !== "worldlabs") throw new Error("Removed provider; network access disabled.");
    // All destinations were constructed locally or checked before resolving credentials.
    if (signal?.aborted) throw new Error("Image Blaster request cancelled.");
    let key: string | undefined;
    try { key = await options.secrets.get(options.secretReferences[provider]); }
    catch { throw new Error("Image Blaster secure storage is unavailable."); }
    if (!key?.trim()) throw new Error(`Image Blaster ${provider} key is not configured.`);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(abort, options.timeoutMs ?? 30000);
    try {
      const response = await fetcher(url, {
        method, redirect: "error", signal: controller.signal,
        headers: { "Content-Type": "application/json", "WLT-Api-Key": key },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      if (!response.ok) throw new Error(`Image Blaster API HTTP ${response.status}.`);
      // Bound result metadata; do not fetch arbitrary artifact URLs in this adapter.
      if (!response.body) return {};
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 2 * 1024 * 1024) throw new Error("Image Blaster response too large.");
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => undefined); }
      if (!size) return {};
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (error) {
      // Never forward provider bodies, keys, input images or fetch error URLs.
      if (error instanceof Error && /^Image Blaster (API HTTP \d+\.|response too large\.)$/.test(error.message)) throw error;
      throw new Error("Image Blaster network request failed or was cancelled; check task status before resubmitting.");
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
  }
  function imageValue(value: string | undefined): string {
    if (!value || value.length > 14 * 1024 * 1024) throw new Error("Image Blaster requires an image (maximum 14 MiB encoded).");
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value;
    // External URLs could cause provider-side SSRF. Local paths are not accepted either.
    throw new Error("Image Blaster requires a host-validated PNG/JPEG/WebP data URI.");
  }
  return {
    async submit(input: ImageBlasterSubmit, signal?: AbortSignal): Promise<ImageBlasterRemoteTask> {
      const projectId = z.string().min(1).parse(input.projectId);
      const sourceAssetId = z.string().min(1).parse(input.sourceAssetId);
      const step = imageBlasterStepSchema.parse(input.step);
      if (step.provider !== "worldlabs" || step.kind !== "world" || step.model !== "marble-1.1") throw new Error("This generation provider was removed. No mesh generation backend is configured.");
      const image = imageValue(input.image);
      const approvedInput = { projectId, sourceAssetId, step, ...(image ? { image } : {}) };
      if (!await options.approve(structuredClone(approvedInput))) throw new ImageBlasterApprovalDeniedError();
      if (step.kind === "world") {
        const match = image!.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/)!;
        const data = await request("worldlabs", `${WORLD}/worlds:generate`, "POST", {
          display_name: step.id, model: "marble-1.1", world_prompt: { type: "image", text_prompt: step.prompt, image_prompt: { source: "data_base64", data_base64: match[2], extension: match[1], mime_type: `image/${match[1]}` } }
        }, signal);
        const requestId = idSchema.parse(String(data.operation_id ?? data.id ?? data.name ?? "").split("/").at(-1));
        return { projectId, stepId: step.id, provider: "worldlabs", requestId, statusUrl: `${WORLD}/operations/${requestId}`, resultUrl: `${WORLD}/operations/${requestId}` };
      }
      throw new Error("Unsupported generation step.");
    },
    async poll(input: ImageBlasterRemoteTask, signal?: AbortSignal): Promise<ImageBlasterRemoteResult> {
      const task = checkedTask(input);
      const data = await request(task.provider, task.statusUrl, "GET", undefined, signal);
      if (task.provider === "worldlabs") {
        if (data.error) return { status: "failed" };
        if (data.done) return data.response ? { status: "succeeded", result: data.response } : { status: "failed" };
        return { status: "running" };
      }
      throw new Error("Removed provider task; network access disabled.");
    },
    async cancel(_input: ImageBlasterRemoteTask, _signal?: AbortSignal): Promise<void> {
      throw new Error("Remote cancellation is not available. Existing task records were retained; check the provider console.");
    }
  };
}
