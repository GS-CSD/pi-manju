import { applyModelNodeResult } from "./canvas/models/modelNodeResult";
import { prepareModelNodeBinding } from "./canvas/models/modelNodeBinding";
import { prepareImageBlasterHandoff } from "./imageBlasterHandoff";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { imageBlasterInputSchema } from "@jarvis/runtime/videoStudio/browser";
import type { SaveImageBlasterDraftInput } from "./imageBlasterJobs";
import type { SecretStore } from "./videoStudioSecrets";
import type { createProjectDatabase } from "./projectDatabase";
import { createImageBlasterProvider } from "./imageBlasterProvider";
import { createImageBlasterArtifactStore, validateBlasterArtifact } from "./imageBlasterArtifacts";
import { createImageBlasterService } from "./imageBlasterService";
import { createPiToolApprovals, type PiToolApprovalDecision } from "./agent/tools/approvals";
import { inlineGeneratedImage } from "./media/videoStudioLocalImages";

export type ImageBlasterStatus = { falConfigured: boolean; worldlabsConfigured: boolean; allowedHosts: string[] };
export type StartImageBlasterInput = { config: z.input<typeof imageBlasterInputSchema>; expectedRevision: string; stepId: string; dependencyJobIds: string[] };
export type ImageBlasterJobInput = { projectId: string; id: string };
export type ImageBlasterSourceInput = { projectId: string; image: string };
export type ImageBlasterKeyInput = { provider: "fal" | "worldlabs"; key: string };
const keyIds = { fal: "image-blaster-fal", worldlabs: "image-blaster-worldlabs" };
const identity = z.string().min(1).max(200);
const jobInput = z.object({ projectId: identity, id: identity }).strict();

export function imageBlasterAllowedHosts(env: Readonly<Record<string, string | undefined>>): string[] {
  const hosts = (env.JARVIS_IMAGE_BLASTER_ASSET_HOSTS ?? "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  if (hosts.length > 30 || hosts.some(host => !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host))) throw new Error("Invalid Image Blaster asset host configuration.");
  return [...new Set(hosts)];
}

/** Trusted-host composition shared by fenced Electron IPC and same-origin Preview API.
 * Approval resolution is deliberately NOT exposed as an executable Agent tool.
 */
export function createImageBlasterHost(options: {
  directory: string;
  secrets: SecretStore;
  projects: ReturnType<typeof createProjectDatabase>;
  allowedHosts: string[];
  fetch?: typeof fetch;
}) {
  const approvals = createPiToolApprovals();
  const lifetime = new AbortController();
  const outputs = path.join(options.directory, "outputs");
  const allowedHosts = [...options.allowedHosts];
  const agentContexts = new Map<string, import("./agent/tools/systemTools").PiToolContext>();
  const provider = createImageBlasterProvider({
    secrets: options.secrets, secretReferences: { fal: `secret:${keyIds.fal}`, worldlabs: `secret:${keyIds.worldlabs}` }, fetch: options.fetch,
    approve: async request => {
      const stored = await options.projects.get(request.projectId);
      if (!stored) throw new Error("Image Blaster project is missing or archived.");
      const outcome = await approvals.request("image_blaster_generate", "批准单步图片上传与付费生成", {
        provider: request.step.provider, model: request.step.model, step: request.step.id,
        prompt: request.step.prompt, params: JSON.stringify(request.step.params),
        image: request.image ? `SHA256(data URI) ${createHash("sha256").update(request.image).digest("hex")}` : "无图片（仅文本音效）",
        destination: request.step.provider === "fal" ? "queue.fal.run（FAL 及其模型服务）" : "api.worldlabs.ai（World Labs）",
        cost: "费用未知，按供应商账户计费；只批准此一步，不自动重试。"
      }, agentContexts.get(request.projectId) ?? { project: stored.project, requestId: `blast_approval_${randomUUID()}`, signal: lifetime.signal });
      const latest = await options.projects.get(request.projectId);
      return outcome.decision === "approved" && latest?.project.headRevision === stored.project.headRevision;
    }
  });
  const artifacts = createImageBlasterArtifactStore({ root: outputs, allowedHosts });
  const service = createImageBlasterService({
    database: options.projects, provider, artifacts,
    readSourceImage: async (project, assetId) => {
      const asset = project.assetIndex[assetId];
      if (!asset || asset.kind !== "image") throw new Error("Image Blaster source image is missing.");
      const uri = asset.uri.startsWith("file:") ? await inlineGeneratedImage(asset.uri, outputs, project.id) : asset.uri;
      if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(uri) || uri.length > 12 * 1024 * 1024) throw new Error("请在 Image Blaster 面板导入 PNG，或选择本项目生成的 PNG；不读取任意路径或远端图片。");
      const bytes = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
      validateBlasterArtifact(bytes, "png");
      if (asset.checksum && asset.checksum !== createHash("sha256").update(bytes).digest("hex")) throw new Error("Image Blaster source checksum changed.");
      return uri;
    }
  });
  const api = {
    async applyImageBlasterModelResult(input: { projectId: string; nodeId: string; id: string; expectedRevision: string }) {
      const value = z.object({projectId:identity,nodeId:identity,id:identity,expectedRevision:identity}).strict().parse(input);
      const stored = await options.projects.get(value.projectId);
      if (!stored || stored.project.headRevision !== value.expectedRevision) throw Error("Project changed; refresh before applying mesh result");
      const job = await options.projects.getImageBlasterJob(value.projectId,value.id);
      if (!job) throw Error("Original mesh job not found");
      const project = await applyModelNodeResult(outputs,stored.project,value.nodeId,job,lifetime.signal,`revision_${randomUUID()}`);
      return { project, verifiedOnly: true as const };
    },
    async getImageBlasterStatus(): Promise<ImageBlasterStatus> {
      return { falConfigured: false, worldlabsConfigured: Boolean(await options.secrets.get(`secret:${keyIds.worldlabs}`)), allowedHosts: [...allowedHosts] };
    },
    async setImageBlasterKey(input: ImageBlasterKeyInput): Promise<void> {
      const value = z.object({ provider: z.enum(["fal", "worldlabs"]), key: z.string().max(4096) }).strict().parse(input);
      if (value.provider === "fal") throw new Error("该服务已移除，不再接受此凭据。");
      if (value.key.trim()) await options.secrets.set(value.key, keyIds[value.provider]);
      else await options.secrets.delete(`secret:${keyIds[value.provider]}`);
    },
    async importImageBlasterSource(input: ImageBlasterSourceInput) {
      const value = z.object({ projectId: identity, image: z.string().max(720 * 1024).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/) }).strict().parse(input);
      if (!await options.projects.get(value.projectId)) throw new Error("请先保存正式项目，再导入 PNG。");
      return artifacts.importPng(value.projectId, Buffer.from(value.image.slice(value.image.indexOf(",") + 1), "base64"));
    },
    async startImageBlaster(input: StartImageBlasterInput) {
      if (agentContexts.has(input?.config?.projectId)) throw Error("Agent step pending for this project");
      const value = z.object({ config: imageBlasterInputSchema, expectedRevision: identity, stepId: identity, dependencyJobIds: z.array(identity).max(20) }).strict().parse(input);
      if (!allowedHosts.length) throw new Error("请先在主进程配置 JARVIS_IMAGE_BLASTER_ASSET_HOSTS，避免付费后无法下载产物。");
      const stored = await options.projects.get(value.config.projectId);
      if (!stored || stored.project.headRevision !== value.expectedRevision) throw new Error("项目未保存或已变化，请保存并重新审阅步骤。");
      return service.start(value.config, value.stepId, value.dependencyJobIds, lifetime.signal);
    },
    async getImageBlasterDraft(projectId: string) { return options.projects.getImageBlasterDraft(identity.parse(projectId)); },
    async saveImageBlasterDraft(input: SaveImageBlasterDraftInput) { return options.projects.saveImageBlasterDraft(input); },
    async listImageBlasterJobs(projectId: string) { return options.projects.listImageBlasterJobs(identity.parse(projectId)); },
    async pollImageBlaster(input: ImageBlasterJobInput) { const value = jobInput.parse(input); return service.poll(value.projectId, value.id, lifetime.signal); },
    async cancelImageBlaster(input: ImageBlasterJobInput) { const value = jobInput.parse(input); return service.cancel(value.projectId, value.id, lifetime.signal); },
    async getImageBlasterApprovals(projectId: string) { return approvals.list(identity.parse(projectId)); },
    async resolveImageBlasterApproval(input: PiToolApprovalDecision) {
      const value = z.object({ id: identity, projectId: identity, baseRevision: identity, decision: z.enum(["approve", "reject"]) }).strict().parse(input);
      if (value.decision === "approve") {
        const stored = await options.projects.get(value.projectId);
        if (!stored || stored.project.headRevision !== value.baseRevision) throw new Error("项目已变化，请拒绝旧审批并重新审阅。");
      }
      approvals.resolve(value);
    }
  };
  return { api,
    async prepareModelBinding(id: string, context: import("./agent/tools/systemTools").PiToolContext) {
      if (!context.selectedNodeId || !context.sourceRequest) throw Error("Select the independent modeling node");
      const stored = await options.projects.get(context.project.id);
      if (!stored || stored.project.headRevision !== context.project.headRevision) throw Error("Project revision changed");
      const job = await options.projects.getImageBlasterJob(context.project.id, identity.parse(id));
      if (!job) throw Error("Original mesh task not found");
      return prepareModelNodeBinding(context.project,context.selectedNodeId,job,context.sourceRequest);
    },
    async prepareAgentHandoff(id: string, context: import("./agent/tools/systemTools").PiToolContext) {
      if (!context.selectedNodeId || !context.sourceRequest) throw Error("Select the target Blender node first");
      const stored = await options.projects.get(context.project.id);
      if (!stored || stored.project.headRevision !== context.project.headRevision) throw Error("Project changed; refresh first");
      const job = await options.projects.getImageBlasterJob(context.project.id, identity.parse(id));
      if (!job) throw Error("Original mesh job not found in current project");
      return prepareImageBlasterHandoff(outputs,context.project,job,context.selectedNodeId,context.sourceRequest,context.signal);
    },
    async pollAgentJob(id: string, context: import("./agent/tools/systemTools").PiToolContext) {
      const value = jobInput.parse({projectId:context.project.id,id});
      context.signal.throwIfAborted();
      return service.poll(value.projectId,value.id,context.signal);
    },
    async cancelAgentJob(id: string, context: import("./agent/tools/systemTools").PiToolContext) {
      const value = jobInput.parse({projectId:context.project.id,id});
      context.signal.throwIfAborted();
      return service.cancel(value.projectId,value.id,context.signal);
    },
    async startAgentStep(input: StartImageBlasterInput, context: import("./agent/tools/systemTools").PiToolContext) {
      if (context.project.id !== input.config.projectId || context.project.headRevision !== input.expectedRevision || context.signal.aborted) throw Error("Image Blaster Agent project changed or cancelled");
      if (agentContexts.has(context.project.id)) throw Error("Image Blaster Agent step already pending");
      const status = await api.getImageBlasterStatus();
      const plan = (await import("@jarvis/runtime/videoStudio/browser")).planImageBlaster(context.project, input.config);
      const step = plan.steps.find(step => step.id === input.stepId);
      if (!step || !status.allowedHosts.length || (step.provider === "fal" ? !status.falConfigured : !status.worldlabsConfigured)) throw Error("Image Blaster provider credential or artifact hosts not configured");
      agentContexts.set(context.project.id, context);
      try {
        const stored = await options.projects.get(context.project.id);
        if (!stored || stored.project.headRevision !== input.expectedRevision) throw Error("Project not saved or revision changed");
        return await service.start(input.config, input.stepId, input.dependencyJobIds, context.signal);
      } finally { agentContexts.delete(context.project.id); }
    },
    dispose() { lifetime.abort(); approvals.dispose(); } };
}
