import type { JsonObject, JsonValue, StudioNode, VideoProject } from "./model";
import type { ProjectOperation } from "./patch";

export type ShotContinuity = {
  shotId: string; sequence: number; prevShotId?: string; nextShotId?: string;
  relation: "opening" | "continuation" | "cut" | "match";
  characterAssetIds: string[]; sceneAssetIds: string[];
  previousShotAssetId?: string; previousShotOutFrame?: string; currentShotFirstFrame?: string;
  referenceVideoAssetId?: string; continuityPrompt?: string;
  referenceMode?: "ending_frame"; previousShotOutFrameAssetId?: string;
};
const isObject = (value: JsonValue | undefined): value is JsonObject => Boolean(value && typeof value === "object" && !Array.isArray(value));
export function readShotContinuity(node: StudioNode): ShotContinuity | undefined {
  const value = node.params.continuity;
  if (!isObject(value) || typeof value.shotId !== "string" || typeof value.sequence !== "number") return undefined;
  return { shotId: value.shotId, sequence: value.sequence,
    ...(typeof value.prevShotId === "string" ? { prevShotId: value.prevShotId } : {}), ...(typeof value.nextShotId === "string" ? { nextShotId: value.nextShotId } : {}),
    relation: ["continuation", "cut", "match"].includes(String(value.relation)) ? value.relation as ShotContinuity["relation"] : "opening",
    characterAssetIds: Array.isArray(value.characterAssetIds) ? value.characterAssetIds.filter((id): id is string => typeof id === "string") : [],
    sceneAssetIds: Array.isArray(value.sceneAssetIds) ? value.sceneAssetIds.filter((id): id is string => typeof id === "string") : [],
    ...(typeof value.previousShotAssetId === "string" ? { previousShotAssetId: value.previousShotAssetId } : {}), ...(typeof value.previousShotOutFrame === "string" ? { previousShotOutFrame: value.previousShotOutFrame } : {}),
    ...(typeof value.currentShotFirstFrame === "string" ? { currentShotFirstFrame: value.currentShotFirstFrame } : {}), ...(typeof value.referenceVideoAssetId === "string" ? { referenceVideoAssetId: value.referenceVideoAssetId } : {}),
    ...(value.referenceMode === "ending_frame" ? { referenceMode: "ending_frame" as const } : {}),
    ...(typeof value.previousShotOutFrameAssetId === "string" ? { previousShotOutFrameAssetId: value.previousShotOutFrameAssetId } : {}),
    ...(typeof value.continuityPrompt === "string" ? { continuityPrompt: value.continuityPrompt } : {}) };
}
export function continuityParams(node: StudioNode, patch: Partial<ShotContinuity>): JsonObject {
  const current = readShotContinuity(node) ?? { shotId: node.id, sequence: 1, relation: "opening" as const, characterAssetIds: [], sceneAssetIds: [] };
  return { ...node.params, continuity: { ...current, ...patch } };
}
export function continuityPrompt(node: StudioNode): string | undefined {
  const value = readShotContinuity(node); if (!value) return undefined;
  return [`镜头 ${value.sequence}（${value.shotId}）与前镜头保持连续`, value.relation === "continuation" ? "动作和空间延续上一镜" : value.relation === "match" ? "保持匹配剪辑的主体位置和视线" : undefined, value.characterAssetIds.length ? `角色资产：${value.characterAssetIds.join(", ")}` : undefined, value.sceneAssetIds.length ? `场景资产：${value.sceneAssetIds.join(", ")}` : undefined, value.continuityPrompt].filter(Boolean).join("；");
}
export function previousShotVideoNode(project: VideoProject, node: StudioNode): StudioNode | undefined {
  const value = readShotContinuity(node); if (!value) return undefined;
  const byId = value.prevShotId
    ? project.graph.nodes.find(item => item.capabilityId === "video.generate" && readShotContinuity(item)?.shotId === value.prevShotId)
    : undefined;
  if (byId) return byId;
  return project.graph.nodes
    .filter(item => item.id !== node.id && item.capabilityId === "video.generate")
    .map(item => ({ node: item, continuity: readShotContinuity(item) }))
    .filter(item => item.continuity && item.continuity.sequence < value.sequence)
    .sort((left, right) => right.continuity!.sequence - left.continuity!.sequence)[0]?.node;
}

export function continuityReferenceAsset(project: VideoProject, node: StudioNode) {
  const id = readShotContinuity(node)?.referenceVideoAssetId ?? readShotContinuity(node)?.previousShotAssetId;
  return id ? project.assetIndex[id] : undefined;
}

export function shotContinuityForAsset(project: VideoProject, assetId: string): ShotContinuity | undefined {
  const source = project.graph.nodes.find(node => node.outputAssetIds.includes(assetId));
  return source ? readShotContinuity(source) : undefined;
}

export function validateShotContinuity(project: VideoProject, scope?: ReadonlySet<string>): string[] {
  const errors: string[] = [];
  const shots = project.graph.nodes.filter(node => node.capabilityId === "video.generate").map(node => ({ node, shot: readShotContinuity(node) })).filter(item => item.shot);
  const byShotId = new Map<string, { node: StudioNode; shot: ShotContinuity }>();
  for (const item of shots) {
    const shot = item.shot!;
    if (byShotId.has(shot.shotId) && (!scope || scope.has(item.node.id) || scope.has(byShotId.get(shot.shotId)!.node.id))) errors.push(`镜头连续性 ID 重复：${shot.shotId}。`);
    byShotId.set(shot.shotId, item as { node: StudioNode; shot: ShotContinuity });
    if (scope && !scope.has(item.node.id)) continue;
    if (!Number.isInteger(shot.sequence) || shot.sequence < 1) errors.push(`镜头 ${shot.shotId} 的顺序必须是正整数。`);
    if ((shot.relation === "continuation" || shot.relation === "match") && !shot.prevShotId) errors.push(`镜头 ${shot.shotId} 标记为${shot.relation === "continuation" ? "接续" : "匹配"}，但没有上一镜 ID。`);
  }
  for (const item of shots) {
    if (scope && !scope.has(item.node.id)) continue;
    const shot = item.shot!;
    if (shot.prevShotId) {
      const previous = byShotId.get(shot.prevShotId);
      if (!previous) { errors.push(`镜头 ${shot.shotId} 找不到上一镜 ${shot.prevShotId}。`); continue; }
      if (previous.shot.sequence >= shot.sequence) errors.push(`镜头 ${shot.shotId} 的顺序必须晚于上一镜 ${shot.prevShotId}。`);
      if (previous.shot.nextShotId && previous.shot.nextShotId !== shot.shotId) errors.push(`镜头 ${shot.prevShotId} 的下一镜与 ${shot.shotId} 不一致。`);
      if (!project.graph.edges.some(edge => edge.sourceNodeId === previous.node.id && edge.targetNodeId === item.node.id && edge.sourcePortId === "video" && edge.targetPortId === "video")) errors.push(`镜头 ${shot.shotId} 缺少上一镜视频参考连线。`);
    }
    if (shot.nextShotId) {
      const next = byShotId.get(shot.nextShotId);
      if (!next) errors.push(`镜头 ${shot.shotId} 找不到下一镜 ${shot.nextShotId}。`);
      else if (next.shot.prevShotId && next.shot.prevShotId !== shot.shotId) errors.push(`镜头 ${shot.shotId} 与下一镜 ${next.shot.shotId} 的前置关系不一致。`);
    }
  }
  return [...new Set(errors)];
}

/** Build a reviewable patch for a set of video nodes. Node order is the saved shot order first, then canvas position. */
export function buildShotContinuityRepairOperations(project: VideoProject): ProjectOperation[] {
  const videos = project.graph.nodes
    .filter(node => node.capabilityId === "video.generate")
    .sort((left, right) => {
      const a = readShotContinuity(left)?.sequence;
      const b = readShotContinuity(right)?.sequence;
      if (a !== undefined && b !== undefined && a !== b) return a - b;
      return left.position.y - right.position.y || left.position.x - right.position.x || left.id.localeCompare(right.id);
    });
  if (!videos.length) return [];
  const operations: ProjectOperation[] = [];
  const shotIds = videos.map(node => readShotContinuity(node)?.shotId ?? node.id);
  for (const [index, node] of videos.entries()) {
    const current = readShotContinuity(node);
    const next = {
      ...(current ?? { shotId: shotIds[index], characterAssetIds: [], sceneAssetIds: [] }),
      shotId: shotIds[index],
      sequence: index + 1,
      relation: index === 0 ? "opening" as const : (current?.relation === "match" || current?.relation === "cut" ? current.relation : "continuation" as const),
      ...(index > 0 ? { prevShotId: shotIds[index - 1] } : {}),
      ...(index < videos.length - 1 ? { nextShotId: shotIds[index + 1] } : {})
    };
    const params = { ...node.params, continuity: next };
    if (JSON.stringify(node.params.continuity) !== JSON.stringify(next)) operations.push({ type: "setNodeParams", nodeId: node.id, params });
    if (index > 0) {
      const source = videos[index - 1];
      const exists = project.graph.edges.some(edge => edge.sourceNodeId === source.id && edge.sourcePortId === "video" && edge.targetNodeId === node.id && edge.targetPortId === "video");
      if (!exists) operations.push({ type: "connectPorts", edge: { id: `continuity_${source.id}_${node.id}`, sourceNodeId: source.id, sourcePortId: "video", targetNodeId: node.id, targetPortId: "video" } });
    }
  }
  return operations;
}
