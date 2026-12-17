import { parseVideoProject, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
export type ProjectInfo = { title: string; prompt: string; width: number; height: number; fps: number; coverAssetId?: string };
export type ProjectCatalogInput = { offset?: number; limit?: number; query?: string };
export type ProjectCard = { id: string; title: string; prompt: string; createdAt: string; updatedAt: string; version: number; width: number; height: number; fps: number; nodes: number; assets: number; clips: number; status: string; coverUri?: string; coverAssetId?: string };
export type ProjectCatalog = { projects: ProjectCard[]; total: number; offset: number; limit: number; activeProjectId?: string; warnings: string[] };
export function readProjectInfo(project: VideoProject): ProjectInfo {
  return { title: project.title, prompt: project.brief.prompt, ...project.renderSettings, coverAssetId: project.coverAssetId };
}
export function applyProjectInfo(project: VideoProject, info: ProjectInfo, at: string, revisionId: string): VideoProject {
  if (!info.title.trim() || info.title.length > 200 || info.prompt.length > 10_000) throw new Error("请输入项目名称（最多200字符）和简介（最多10000字符）。");
  if (![info.width, info.height].every(value => Number.isInteger(value) && value >= 16 && value <= 8192 && value % 2 === 0) || !Number.isFinite(info.fps) || info.fps < 1 || info.fps > 120) throw new Error("画幅宽高须为16–8192之间的偶数，帧率须为1–120。");
  if (info.coverAssetId && project.assetIndex[info.coverAssetId]?.kind !== "image") throw new Error("封面须选择该项目现有图片，未修改项目。");
  const next = structuredClone(project);
  next.title = info.title.trim(); next.brief.prompt = info.prompt.trim() || "等待用户定义视频需求";
  const dimensionsChanged = info.width !== project.renderSettings.width || info.height !== project.renderSettings.height;
  next.renderSettings = { ...next.renderSettings, width: info.width, height: info.height, fps: info.fps }; next.timeline.fps = info.fps;
  if (dimensionsChanged) {
    const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
    const divisor = gcd(info.width, info.height); next.brief.aspectRatio = `${info.width / divisor}:${info.height / divisor}`;
  }
  if (info.coverAssetId) next.coverAssetId = info.coverAssetId; else delete next.coverAssetId;
  next.updatedAt = at; next.headRevision = revisionId;
  return parseVideoProject(next);
}
export function projectCard(project: VideoProject, version: number): ProjectCard {
  const imageIds = project.coverAssetId ? [project.coverAssetId] : [...project.timeline.clips.map(c => c.assetId), ...project.graph.nodes.flatMap(n => n.outputAssetIds)];
  const image = imageIds.map(id => project.assetIndex[id]).find(a => a?.kind === "image" && (project.coverAssetId || a.selected !== false));
  const safeCover = image && /^file:\/\/\/.*\/(?:video-studio|\.jarvis-video-studio-preview)\/outputs\/[\w-]+\/[\w-]+\/[\w-]+\.(?:png|jpg|jpeg|webp)$/i.test(image.uri) ? image.uri : undefined;
  const status = project.graph.nodes.some(n => ["queued", "running", "retrying", "paused"].includes(n.status)) ? "任务待核对" : project.graph.nodes.some(n => n.status === "failed") ? "有失败任务" : project.timeline.clips.length ? "已有剪辑" : Object.keys(project.assetIndex).length ? "已有素材" : "草稿";
  return { id: project.id, title: project.title, prompt: project.brief.prompt.slice(0, 280), createdAt: project.createdAt, updatedAt: project.updatedAt, version, width: project.renderSettings.width, height: project.renderSettings.height, fps: project.renderSettings.fps, nodes: project.graph.nodes.length, assets: Object.keys(project.assetIndex).length, clips: project.timeline.clips.length, status, ...(image ? { coverAssetId: image.id } : {}), ...(safeCover ? { coverUri: safeCover } : {}) };
}
