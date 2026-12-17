import { z } from "zod";
import type { StudioAsset, VideoProject } from "./model";

export const blenderRenderParamsSchema = z.object({
  modelPath: z.string().trim().min(1).max(4096),
  modelAssetId: z.string().min(1).max(200).optional(),
  modelAssetChecksum: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  width: z.number().int().min(256).max(1920).default(1024),
  height: z.number().int().min(256).max(1920).default(1024),
  azimuth: z.number().min(-180).max(180).default(35),
  elevation: z.number().min(5).max(80).default(20),
  distance: z.number().min(1.5).max(8).default(3),
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#e8e8e8"),
  durationSeconds: z.number().int().min(1).max(8).default(4),
  fps: z.number().int().min(1).max(30).default(24),
  orbitDegrees: z.number().min(-360).max(360).default(120),
  prompt: z.string().max(4000).optional()
}).strict();
export type BlenderRenderParams = z.infer<typeof blenderRenderParamsSchema>;
export type StartBlenderRenderInput = { project: VideoProject; nodeId: string; approved: true };
export type BlenderRenderJob = {
  id: string;
  projectId: string;
  nodeId: string;
  params: BlenderRenderParams;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  createdAt: string;
  updatedAt: string;
  outputFormat?: "png" | "mp4";
  modelChecksum?: string;
  error?: string;
  output?: StudioAsset;
};

/** Attach only to the same unchanged node. Never overwrite edits made during rendering. */
export function applyBlenderRenderResult(project: VideoProject, job: BlenderRenderJob): VideoProject {
  if (job.projectId !== project.id || job.status !== "succeeded" || !job.output) throw new Error("Blender render result does not match this project.");
  const node = project.graph.nodes.find(item => item.id === job.nodeId);
  if (!node || !["blender.render", "blender.video"].includes(node.capabilityId)) throw new Error("Blender node no longer exists.");
  const current = blenderRenderParamsSchema.parse(node.params);
  if (job.output.kind !== (node.capabilityId === "blender.video" ? "video" : "image")) throw new Error("建模输出类型与节点端口不匹配，未应用。");
  if (JSON.stringify(current) !== JSON.stringify(blenderRenderParamsSchema.parse(job.params))) throw new Error("渲染期间节点参数已修改，请重新渲染。");
  const next = structuredClone(project);
  next.assetIndex[job.output.id] = structuredClone(job.output);
  const target = next.graph.nodes.find(item => item.id === job.nodeId)!;
  target.outputAssetIds = [job.output.id];
  target.status = "succeeded";
  target.approval = "approved";
  target.jobId = job.id;
  next.updatedAt = job.updatedAt;
  next.headRevision = `blender_${job.id}`;
  // Downstream nodes must not reuse a result from a previous reference frame.
  const affected = new Set([target.id]);
  for (let changed = true; changed;) {
    changed = false;
    for (const edge of next.graph.edges) if (affected.has(edge.sourceNodeId) && !affected.has(edge.targetNodeId)) {
      affected.add(edge.targetNodeId); changed = true;
    }
  }
  for (const item of next.graph.nodes) if (item.id !== target.id && affected.has(item.id)) {
    if (["queued", "running", "retrying", "paused"].includes(item.status)) throw new Error("下游节点正在执行，请结束任务后再应用 Blender 素材。");
    item.status = "stale";
    delete item.lastSuccessfulHash;
  }
  return next;
}
