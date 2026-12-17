import { z } from "zod";
import type { VideoProject } from "./model";
import { blenderRenderParamsSchema } from "./blender";

/** Reference: neilsonnn/image-blaster; host adapters own credentials and network IO. */
export const imageBlasterInputSchema = z.object({
  projectId: z.string().min(1),
  sourceAssetId: z.string().min(1),
  environmentPrompt: z.string().trim().min(1).max(4000),
  objects: z.array(z.object({
    id: z.string().regex(/^[a-zA-Z0-9_-]+$/),
    prompt: z.string().trim().min(1).max(4000),
    soundPrompt: z.string().trim().min(1).max(4000).optional()
  }).strict()).max(20).default([]),
  ambientPrompt: z.string().trim().min(1).max(4000).optional(),
  faceCount: z.number().int().min(40000).max(1500000).default(50000),
  enablePbr: z.boolean().default(true)
}).strict();
export type ImageBlasterStep = {
  id: string;
  kind: "clean-plate" | "object-reference" | "world" | "mesh" | "sound";
  provider: "fal" | "worldlabs";
  model: string;
  prompt: string;
  dependsOn: string[];
  params: { faceCount?: number; enablePbr?: boolean; loop?: boolean };
};
export type ImageBlasterPlan = {
  projectId: string;
  sourceAssetId: string;
  steps: ImageBlasterStep[];
};
export type ImageBlasterArtifact = {
  stepId: string;
  format: "png" | "glb" | "obj" | "spz" | "mp3";
  /** Host-managed local path; remote downloads must be validated by the host. */
  localPath: string;
};

export function planImageBlaster(project: VideoProject, input: z.input<typeof imageBlasterInputSchema>): ImageBlasterPlan {
  const config = imageBlasterInputSchema.parse(input);
  if (config.projectId !== project.id) throw new Error("Image Blaster project mismatch.");
  if (project.assetIndex[config.sourceAssetId]?.kind !== "image") throw new Error("Image Blaster requires a project image asset.");
  if (new Set(config.objects.map(object => object.id)).size !== config.objects.length) throw new Error("Duplicate object ID.");
  if (config.objects.length) throw new Error("Object mesh provider removed; existing plans remain historical. No replacement mesh backend is configured.");
  if (config.ambientPrompt) throw new Error("Audio provider removed; existing plans remain historical. No replacement audio backend is configured.");
  const steps: ImageBlasterStep[] = [{
    id: "world", kind: "world", provider: "worldlabs", model: "marble-1.1",
    prompt: config.environmentPrompt, dependsOn: [], params: {}
  }];
  return { projectId: config.projectId, sourceAssetId: config.sourceAssetId, steps };
}

/** Trusted host approval must cover this exact step, source and dependency artifacts.
 * One invocation executes ONE step. No implicit retries or automatic paid fan-out.
 */
export async function executeImageBlasterStep(
  plan: ImageBlasterPlan,
  stepId: string,
  artifacts: ImageBlasterArtifact[],
  host: {
    approve(request: { projectId: string; sourceAssetId: string; step: ImageBlasterStep; dependencies: ImageBlasterArtifact[] }): Promise<boolean>;
    generate(request: { projectId: string; sourceAssetId: string; step: ImageBlasterStep; dependencies: ImageBlasterArtifact[] }): Promise<ImageBlasterArtifact[]>;
  }
): Promise<ImageBlasterArtifact[]> {
  const snapshot = structuredClone(plan);
  const step = snapshot.steps.find(item => item.id === stepId);
  if (!step) throw new Error("Unknown Image Blaster step.");
  const dependencies = structuredClone(artifacts.filter(item => step.dependsOn.includes(item.stepId)));
  for (const id of step.dependsOn) {
    if (!dependencies.some(item => item.stepId === id && item.format === "png" && item.localPath.trim())) throw new Error(`Missing image dependency: ${id}`);
  }
  const request = { projectId: snapshot.projectId, sourceAssetId: snapshot.sourceAssetId, step, dependencies };
  if (!await host.approve(structuredClone(request))) throw new Error("Image Blaster approval required.");
  const result = await host.generate(structuredClone(request));
  const formats = step.kind === "world" ? ["spz", "glb", "png"] : step.kind === "mesh" ? ["glb", "obj"] : step.kind === "sound" ? ["mp3"] : ["png"];
  if (!result.length || result.some(item => item.stepId !== stepId || !formats.includes(item.format) || !item.localPath.trim())) throw new Error("Invalid Image Blaster artifacts.");
  return structuredClone(result);
}

/** Explicit handoff to existing local Blender nodes; does not execute Blender. */
export function attachImageBlasterModel(project: VideoProject, plan: ImageBlasterPlan, artifact: ImageBlasterArtifact, nodeId: string): VideoProject {
  if (plan.projectId !== project.id || artifact.format !== "glb" || !artifact.localPath.trim() || !plan.steps.some(step => step.id === artifact.stepId && step.kind === "mesh")) throw new Error("Expected a model from this project's mesh step.");
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node || !["blender.render", "blender.video"].includes(node.capabilityId)) throw new Error("Select a Blender node.");
  const affected = new Set([nodeId]);
  for (let changed = true; changed;) {
    changed = false;
    for (const edge of project.graph.edges) if (affected.has(edge.sourceNodeId) && !affected.has(edge.targetNodeId)) { affected.add(edge.targetNodeId); changed = true; }
  }
  if (project.graph.nodes.some(item => affected.has(item.id) && ["queued", "running", "retrying", "paused"].includes(item.status))) throw new Error("Blender branch has active jobs.");
  const next = structuredClone(project);
  const target = next.graph.nodes.find(item => item.id === nodeId)!;
  target.params = blenderRenderParamsSchema.parse({ ...target.params, modelPath: artifact.localPath });
  for (const item of next.graph.nodes) if (affected.has(item.id)) {
    item.status = "stale";
    item.approval = "required";
    delete item.lastSuccessfulHash;
    delete item.jobId;
  }
  return next;
}
