import { createHash, randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { constants } from "node:fs";
import { z } from "zod";
import { planImageBlaster, imageBlasterInputSchema, type VideoProject, type ImageBlasterStep } from "@jarvis/runtime/videoStudio/browser";
import { ImageBlasterApprovalDeniedError, type createImageBlasterProvider } from "./imageBlasterProvider";
import type { imageBlasterJobRepository, ImageBlasterJob } from "./imageBlasterJobs";
import { validateBlasterArtifact, type createImageBlasterArtifactStore, type RemoteBlasterArtifact } from "./imageBlasterArtifacts";

type Repository = ReturnType<typeof imageBlasterJobRepository> & { get(projectId: string): Promise<{ project: VideoProject } | undefined> };
const file = z.object({ url: z.string().min(1) });

/** Parse only known output fields, never recursively download arbitrary response URLs. */
export function imageBlasterRemoteArtifacts(step: ImageBlasterStep, value: unknown): RemoteBlasterArtifact[] {
  if (step.kind === "clean-plate" || step.kind === "object-reference") {
    const data = z.object({ images: z.array(file).min(1).max(4) }).parse(value);
    return [{ format: "png", url: data.images[0].url }];
  }
  if (step.kind === "mesh") {
    const data = z.object({ model_glb: file.optional(), model_urls: z.object({ glb: z.string().optional() }).optional() }).parse(value);
    const url = data.model_glb?.url ?? data.model_urls?.glb;
    if (!url) throw new Error("Image Blaster result has no supported GLB output.");
    return [{ format: "glb", url }];
  }
  if (step.kind === "sound") {
    const data = z.object({ audio: file }).parse(value);
    return [{ format: "mp3", url: data.audio.url }];
  }
  const data = z.object({ assets: z.object({
    mesh: z.object({ collider_mesh_url: z.string().optional() }).optional(),
    splats: z.object({ spz_urls: z.record(z.string()) }).optional()
  }) }).parse(value);
  const artifacts: RemoteBlasterArtifact[] = [];
  if (data.assets.mesh?.collider_mesh_url) artifacts.push({ format: "glb", url: data.assets.mesh.collider_mesh_url });
  for (const url of Object.values(data.assets.splats?.spz_urls ?? {})) artifacts.push({ format: "spz", url });
  if (!artifacts.length || artifacts.length > 20) throw new Error("Image Blaster world has no supported outputs or too many outputs.");
  return artifacts;
}

/** Explicit, project-owned coordination. No background resume or automatic paid retries.
 * Instantiate only with a trusted approval-enabled provider and source-image resolver.
 */
export function createImageBlasterService(options: {
  database: Repository;
  provider: ReturnType<typeof createImageBlasterProvider>;
  artifacts: ReturnType<typeof createImageBlasterArtifactStore>;
  readSourceImage(project: VideoProject, assetId: string): Promise<string>;
}) {
  const locks = new Set<string>();
  async function locked<T>(key: string, operation: () => Promise<T>): Promise<T> {
    if (locks.has(key)) throw new Error("Image Blaster job is busy.");
    locks.add(key);
    try { return await operation(); } finally { locks.delete(key); }
  }
  async function job(projectId: string, id: string): Promise<ImageBlasterJob> {
    const result = await options.database.getImageBlasterJob(projectId, id);
    if (!result) throw new Error("Image Blaster job was not found in this project.");
    return result;
  }
  async function save(current: ImageBlasterJob, patch: Partial<Pick<ImageBlasterJob, "status" | "task" | "artifacts">>) {
    return options.database.updateImageBlasterJob({ ...current, ...patch, updatedAt: new Date().toISOString() });
  }
  return {
    get: job,
    async start(input: z.input<typeof imageBlasterInputSchema>, stepId: string, dependencyJobIds: string[] = [], signal?: AbortSignal): Promise<ImageBlasterJob> {
      const config = imageBlasterInputSchema.parse(input);
      const stored = await options.database.get(config.projectId);
      if (!stored) throw new Error("Image Blaster project is missing or archived.");
      const plan = planImageBlaster(stored.project, config);
      const step = plan.steps.find(item => item.id === stepId);
      if (!step) throw new Error("Unknown Image Blaster step.");
      if (!Array.isArray(dependencyJobIds) || dependencyJobIds.length !== step.dependsOn.length || new Set(dependencyJobIds).size !== dependencyJobIds.length) throw new Error("Image Blaster dependency jobs do not match the plan.");
      const dependencies: ImageBlasterJob[] = [];
      for (const id of dependencyJobIds) {
        const dependency = await job(config.projectId, id);
        const expected = plan.steps.find(item => item.id === dependency.step.id);
        if (dependency.status !== "succeeded" || dependency.sourceAssetId !== config.sourceAssetId || dependency.sourceRevision !== stored.project.headRevision || !step.dependsOn.includes(dependency.step.id) || JSON.stringify(expected) !== JSON.stringify(dependency.step)) throw new Error("Image Blaster dependency is stale or belongs to another plan.");
        dependencies.push(dependency);
      }
      if (new Set(dependencies.map(item => item.step.id)).size !== step.dependsOn.length) throw new Error("Duplicate Image Blaster dependency step.");
      let image: string | undefined;
      if (step.kind !== "sound") {
        if (dependencies.length) {
          const artifact = dependencies[0].artifacts.find(item => item.format === "png");
          if (!artifact) throw new Error("Missing Image Blaster reference PNG.");
          const handle = await open(artifact.localPath, constants.O_RDONLY | constants.O_NOFOLLOW);
          let bytes: Buffer;
          try {
            const info = await handle.stat();
            if (!info.isFile() || info.size > 10 * 1024 * 1024) throw new Error("Image Blaster reference image too large.");
            // Bound reads even if the file is concurrently enlarged.
            const buffer = Buffer.alloc(info.size + 1);
            let offset = 0;
            while (offset < buffer.length) {
              const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
              if (!bytesRead) break;
              offset += bytesRead;
            }
            if (offset !== info.size) throw new Error("Image Blaster reference image changed.");
            bytes = buffer.subarray(0, offset);
          } finally { await handle.close(); }
          if (createHash("sha256").update(bytes).digest("hex") !== artifact.checksum) throw new Error("Image Blaster reference image changed.");
          validateBlasterArtifact(bytes, "png");
          image = `data:image/png;base64,${bytes.toString("base64")}`;
        } else image = await options.readSourceImage(stored.project, config.sourceAssetId);
      }
      if (signal?.aborted) throw new Error("Image Blaster start cancelled.");
      const workKey = createHash("sha256").update(JSON.stringify({ projectId: config.projectId, sourceAssetId: config.sourceAssetId, revision: stored.project.headRevision, step, dependencyJobIds: [...dependencyJobIds].sort(), image })).digest("hex");
      const now = new Date().toISOString();
      let current = await options.database.createImageBlasterJob({ id: `blast_${randomUUID()}`, projectId: config.projectId, sourceAssetId: config.sourceAssetId, sourceRevision: stored.project.headRevision, workKey, step, status: "submitting", artifacts: [], createdAt: now, updatedAt: now, version: 1 });
      return locked(`${config.projectId}:${current.id}`, async () => {
        try {
          const task = await options.provider.submit({ projectId: config.projectId, sourceAssetId: config.sourceAssetId, step, ...(image ? { image } : {}) }, signal);
          current = await save(current, { status: "queued", task });
          return current;
        } catch (error) {
          if (error instanceof ImageBlasterApprovalDeniedError) return save(current, { status: "rejected" });
          // A lost POST response may still be billed: retain intent and block duplicate work.
          await save(current, { status: "unknown" });
          throw new Error(`Image Blaster submission outcome is unknown. Job ${current.id}; reconcile before resubmitting.`);
        }
      });
    },
    async poll(projectId: string, id: string, signal?: AbortSignal): Promise<ImageBlasterJob> {
      return locked(`${projectId}:${id}`, async () => {
        let current = await job(projectId, id);
        if (["succeeded", "failed", "rejected"].includes(current.status)) return current;
        if (!current.task) {
          if (current.status === "submitting") current = await save(current, { status: "unknown" });
          throw new Error("Image Blaster has no persisted remote handle; reconcile with provider, do not automatically resubmit.");
        }
        const result = await options.provider.poll(current.task, signal);
        if (result.status === "failed") return save(current, { status: "failed" });
        if (result.status !== "succeeded") return save(current, { status: current.status === "cancel-requested" ? "cancel-requested" : result.status });
        const remote = imageBlasterRemoteArtifacts(current.step, result.result);
        current = await save(current, { status: "downloading" });
        const artifacts = await options.artifacts.download(projectId, id, current.step.id, remote, signal);
        return save(current, { status: "succeeded", artifacts });
      });
    },
    async cancel(projectId: string, id: string, signal?: AbortSignal): Promise<ImageBlasterJob> {
      return locked(`${projectId}:${id}`, async () => {
        let current = await job(projectId, id);
        if (["succeeded", "failed", "rejected"].includes(current.status)) return current;
        if (!current.task) throw new Error("Image Blaster has no remote handle to cancel; reconcile with provider.");
        current = await save(current, { status: "cancel-requested" });
        await options.provider.cancel(current.task!, signal);
        // Request accepted != stopped or refunded. Keep querying the remote outcome.
        return current;
      });
    }
  };
}
