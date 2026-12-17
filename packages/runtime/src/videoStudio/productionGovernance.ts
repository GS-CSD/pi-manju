import { z } from "zod";
import { sha256 } from "@noble/hashes/sha256";
import type { StudioNode, VideoProject } from "./model";

export const PRODUCTION_STAGES = ["brief", "script", "storyboard", "assets"] as const;
export type ProductionStage = typeof PRODUCTION_STAGES[number];
export const PRODUCTION_STAGE_TITLES: Record<ProductionStage, string> = { brief: "方案与报价", script: "脚本", storyboard: "分镜与角色", assets: "素材联系表" };
export const productionPlanSchema = z.object({
  version: z.literal(1),
  pipeline: z.enum(["product-3d", "general-video"]),
  renderer: z.literal("browser-mp4"),
  motionRequired: z.boolean(),
  minVideoCoverage: z.number().min(0).max(1),
  estimates: z.record(z.number().int().nonnegative().max(100_000_000)),
  reviews: z.array(z.object({
    stage: z.enum(PRODUCTION_STAGES), decision: z.enum(["approved", "rejected"]),
    snapshot: z.string().regex(/^[a-f0-9]{64}$/), at: z.string().datetime(),
    note: z.string().max(1000)
  }).strict()).max(200)
}).strict();
export type ProductionPlan = z.infer<typeof productionPlanSchema>;
export type ProductionGate = { stage: ProductionStage; applicable: boolean; ready: boolean; approved: boolean; issues: string[] };
const SCRIPT = new Set(["script.write"]);
const STORYBOARD = new Set(["storyboard.plan", "character.design", "scene.design"]);
const MEDIA = (node: StudioNode) => /^(image\.|video\.|audio\.)/.test(node.capabilityId) || ["blender.render", "blender.video"].includes(node.capabilityId);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => compare(a, b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
};
const digest = (value: unknown) => Array.from(sha256(new TextEncoder().encode(canonical(value))), byte => byte.toString(16).padStart(2, "0")).join("");

export function enableProduction(project: VideoProject, pipeline: ProductionPlan["pipeline"] = "general-video"): VideoProject {
  const next = structuredClone(project);
  next.production = { version: 1, pipeline, renderer: "browser-mp4", motionRequired: true, minVideoCoverage: 0.7, estimates: {}, reviews: [] };
  return next;
}
function stageNodes(project: VideoProject, stage: ProductionStage): StudioNode[] {
  return project.graph.nodes.filter(node => stage === "script" ? SCRIPT.has(node.capabilityId) : stage === "storyboard" ? STORYBOARD.has(node.capabilityId) : stage === "assets" ? MEDIA(node) || node.capabilityId === "asset.import" : false).sort((a, b) => compare(a.id, b.id));
}
function assetSummary(project: VideoProject, id: string) {
  const asset = project.assetIndex[id];
  return asset ? { id, kind: asset.kind, uri: asset.uri, checksum: asset.checksum, text: asset.text, width: asset.width, height: asset.height, durationSeconds: asset.durationSeconds } : { id, missing: true };
}
export function productionStageSnapshot(project: VideoProject, stage: ProductionStage): string {
  const plan = project.production;
  const predecessor = PRODUCTION_STAGES.indexOf(stage) - 1;
  return digest({ projectId: project.id, stage,
    previous: predecessor >= 0 ? productionStageSnapshot(project, PRODUCTION_STAGES[predecessor]) : null,
    ...(stage === "brief" ? { brief: project.brief, policy: plan && { pipeline: plan.pipeline, renderer: plan.renderer, motionRequired: plan.motionRequired, minVideoCoverage: plan.minVideoCoverage }, renderSettings: project.renderSettings, budget: project.budget, estimates: plan?.estimates,
      providers: project.graph.nodes.filter(node => node.providerBinding).map(node => ({ id: node.id, capabilityId: node.capabilityId, binding: node.providerBinding })).sort((a, b) => compare(a.id, b.id)) } : {}),
    nodes: stageNodes(project, stage).map(node => ({ id: node.id, capabilityId: node.capabilityId, params: node.params, inputs: node.inputs, binding: node.providerBinding, outputs: node.outputAssetIds.map(id => assetSummary(project, id)) })),
    ...(stage === "assets" ? { timelineAssets: [...new Set(project.timeline.clips.map(clip => clip.assetId))].sort().map(id => assetSummary(project, id)) } : {})
  });
}
export function productionEstimateIssues(project: VideoProject): string[] {
  if (!project.production) return [];
  const issues: string[] = [];
  const nodes = project.graph.nodes.filter(node => node.providerBinding);
  for (const node of nodes) if (!Object.hasOwn(project.production.estimates, node.id)) issues.push(`「${node.title}」缺少本轮预计费用（分）。`);
  const total = nodes.reduce((sum, node) => sum + (project.production!.estimates[node.id] ?? 0), 0);
  if (project.budget.limitCents === undefined) issues.push("请设置本轮预计费用上限（分）。");
  else if (total > project.budget.limitCents) issues.push(`本轮预计费用 ${total} 分超过上限 ${project.budget.limitCents} 分。`);
  return issues;
}
export function productionGates(project: VideoProject): ProductionGate[] {
  if (!project.production) return [];
  const gates: ProductionGate[] = [];
  for (const stage of PRODUCTION_STAGES) {
    const nodes = stageNodes(project, stage);
    const applicable = stage === "brief" || nodes.length > 0 || (stage === "assets" && project.timeline.clips.length > 0);
    const issues = stage === "brief" ? productionEstimateIssues(project) : [];
    for (const node of nodes) {
      const localText = stage !== "assets" && !node.providerBinding && typeof node.params.prompt === "string" && Boolean(node.params.prompt.trim());
      const outputReady = ["succeeded", "cached"].includes(node.status) && node.outputAssetIds.length > 0 && node.outputAssetIds.every(id => {
        const asset = project.assetIndex[id];
        return Boolean(asset && (stage === "assets" || (asset.kind === "text" && asset.text?.trim())));
      });
      if (!localText && !outputReady) issues.push(`「${node.title}」尚无可审阅的最新产物。`);
    }
    if (stage === "assets" && !nodes.length && !project.timeline.clips.length) issues.push("没有可审阅素材。");
    const review = [...project.production!.reviews].reverse().find(item => item.stage === stage);
    const approved = !applicable || Boolean(!issues.length && gates.every(gate => !gate.applicable || gate.approved)
      && review?.decision === "approved" && review.snapshot === productionStageSnapshot(project, stage));
    gates.push({ stage, applicable, ready: !issues.length, approved, issues });
  }
  return gates;
}
export function reviewProductionStage(project: VideoProject, stage: ProductionStage, decision: "approved" | "rejected", at: string, note = ""): VideoProject {
  if (!project.production) throw new Error("请先启用生产流程。");
  const gates = productionGates(project);
  const index = PRODUCTION_STAGES.indexOf(stage);
  const gate = gates[index];
  if (!gate || !gate.applicable) throw new Error("该阶段不适用于当前项目。");
  if (decision === "approved") {
    if (!gate.ready) throw new Error(gate.issues.join("\n"));
    const pending = gates.slice(0, index).filter(item => item.applicable && !item.approved);
    if (pending.length) throw new Error(`请先批准：${pending.map(item => PRODUCTION_STAGE_TITLES[item.stage]).join("、")}。`);
  }
  const next = structuredClone(project);
  if (decision === "approved" && (stage === "script" || stage === "storyboard")) {
    // Manual text is the reviewed artifact, not an obsolete generated output.
    for (const node of stageNodes(next, stage)) if (!node.providerBinding && typeof node.params.prompt === "string" && node.params.prompt.trim()) {
      node.status = "draft";
      node.outputAssetIds = [];
      delete node.jobId;
      delete node.lastSuccessfulHash;
    }
  }
  next.production!.reviews.push({ stage, decision, snapshot: productionStageSnapshot(next, stage), at, note });
  next.production = productionPlanSchema.parse(next.production);
  next.updatedAt = at;
  next.headRevision = `production_${digest(next.production)}`;
  return next;
}
export function productionNodeIssues(project: VideoProject, nodeId: string): string[] {
  if (!project.production) return [];
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node) return ["生产节点不存在。"];
  return issuesForProductionNode(node, productionGates(project));
}

export function issuesForProductionNode(node: StudioNode, gates: ProductionGate[]): string[] {
  const required: ProductionStage[] = ["brief"];
  if (!SCRIPT.has(node.capabilityId)) required.push("script");
  if (MEDIA(node)) required.push("storyboard");
  return gates.filter(gate => required.includes(gate.stage) && gate.applicable && !gate.approved)
    .map(gate => `请在生产看板批准当前版本的「${PRODUCTION_STAGE_TITLES[gate.stage]}」。`);
}
export function assertProductionNodeAllowed(project: VideoProject, nodeId: string): void {
  const issues = productionNodeIssues(project, nodeId);
  if (issues.length) throw new Error(issues.join("\n"));
}

/** Timeline metadata preflight only: video coverage is NOT proof of perceptual motion. */
export function productionDeliveryPreflight(project: VideoProject): { ok: boolean; issues: string[]; durationSeconds: number; videoCoverage: number } {
  const issues: string[] = [];
  const durationSeconds = project.timeline.clips.reduce((end, clip) => Math.max(end, clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds), 0);
  const visuals = project.timeline.tracks.filter(track => track.kind === "video").flatMap(track => project.timeline.clips.filter(clip => clip.trackId === track.id && !clip.captionText));
  const boundaries = [...new Set([0, durationSeconds, ...visuals.flatMap(clip => [clip.startSeconds, clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds])])].sort((a, b) => a - b);
  let videoSeconds = 0, coveredSeconds = 0;
  for (let index = 1; index < boundaries.length; index++) {
    const start = boundaries[index - 1], end = boundaries[index], midpoint = (start + end) / 2;
    const top = visuals.filter(clip => midpoint >= clip.startSeconds && midpoint < clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds).at(-1);
    const kind = top && project.assetIndex[top.assetId]?.kind;
    if (kind === "image" || kind === "video") coveredSeconds += end - start;
    if (kind === "video") videoSeconds += end - start;
  }
  const videoCoverage = durationSeconds ? videoSeconds / durationSeconds : 0;
  if (project.production) {
    for (const gate of productionGates(project)) if (gate.applicable && !gate.approved) issues.push(`当前「${PRODUCTION_STAGE_TITLES[gate.stage]}」尚未批准或内容已改变。`);
    if (!durationSeconds) issues.push("时间线为空，不能交付。");
    if (durationSeconds && coveredSeconds < durationSeconds - 1 / project.renderSettings.fps) issues.push("时间线存在无画面的间隙或音频尾部。");
    if (project.production.motionRequired && videoCoverage + 1e-9 < project.production.minVideoCoverage) issues.push(`视频素材覆盖率 ${(videoCoverage * 100).toFixed(0)}% 未达到约定的 ${(project.production.minVideoCoverage * 100).toFixed(0)}%；静态图片运镜不能替代视频素材。`);
  }
  return { ok: !issues.length, issues, durationSeconds, videoCoverage };
}

/** Appends a draft pipeline without overwriting existing canvas content or granting approval. */
export function addProductProductionPipeline(project: VideoProject, prefix: string): VideoProject {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(prefix)) throw new Error("无效的流程标识。");
  const next = project.production ? structuredClone(project) : enableProduction(project, "product-3d");
  const definitions = [
    ["brief", "brief.input", "产品需求", { prompt: project.brief.prompt }],
    ["script", "script.write", "产品脚本", { prompt: "" }],
    ["storyboard", "storyboard.plan", "产品分镜", { prompt: "" }],
    ["blender", "blender.video", "产品 3D MP4 参考", {}],
    ["video", "video.generate", "产品视频", { prompt: "", duration: 5, image_mode: "reference_image" }]
  ] as const;
  const x = Math.max(0, ...project.graph.nodes.map(node => node.position.x + 440));
  for (const [index, [suffix, capabilityId, title, params]] of definitions.entries()) {
    const id = `${prefix}_${suffix}`;
    if (next.graph.nodes.some(node => node.id === id)) throw new Error("流程节点已经存在。");
    next.graph.nodes.push({ id, capabilityId, capabilityVersion: "1", title, position: { x: x + index * 440, y: 100 }, inputs: {}, params: { ...params }, approval: "required", status: "draft", outputAssetIds: [] });
  }
  const edge = (from: string, sourcePortId: string, to: string, targetPortId: string) => ({ id: `${prefix}_${from}_${to}`, sourceNodeId: `${prefix}_${from}`, sourcePortId, targetNodeId: `${prefix}_${to}`, targetPortId });
  next.graph.edges.push(edge("brief", "brief", "script", "brief"), edge("script", "script", "storyboard", "script"), edge("brief", "brief", "storyboard", "brief"), edge("blender", "video", "video", "video"));
  return next;
}
