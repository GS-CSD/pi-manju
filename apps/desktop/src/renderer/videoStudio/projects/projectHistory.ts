import {upgradeShotHierarchy} from './upgradeShotHierarchy';
import { parseVideoProject, reviewProductionStage, type VideoProject } from "@jarvis/runtime/videoStudio/browser";

export const HISTORY_KEY = "jarvis.videoStudio.projectHistory.v2";
export const LEGACY_HISTORY_KEY = "jarvis.videoStudio.projectHistory.v1";
export const PREVIOUS_PROJECT_KEY = "jarvis.videoStudio.previousProject.v1";
export const PROJECT_STORAGE_KEY = "jarvis.videoStudio.project.v1";
export const HISTORY_RECOVERY_KEY = "jarvis.videoStudio.historyRecovery.v1";
export const HISTORY_LIMIT = 20;
export const CURRENT_PROJECT_RECOVERY_KEY = "jarvis.videoStudio.currentProjectRecovery.v1";
export type ProjectStorage = Pick<Storage, "getItem" | "setItem">;
// Defer accessing localStorage until a guarded read/write, including opaque/private origins.
export const browserProjectStorage: ProjectStorage = {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value)
};
type HistoryEnvelope = { version: 2; projects: VideoProject[]; removedIds: string[] };
export type ProjectHistorySnapshot = { projects: VideoProject[]; warnings: string[]; removedIds: string[]; writable: boolean; damagedRaw?: string };

export function sortProjectHistory(projects: VideoProject[]): VideoProject[] {
  // Explicit writes win ties. Reading duplicates uses the newest valid timestamp.
  const unique = new Map<string, VideoProject>();
  for (const project of projects) {
    const previous = unique.get(project.id);
    if (!previous || Date.parse(project.updatedAt) > Date.parse(previous.updatedAt)) unique.set(project.id, project);
  }
  return [...unique.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, HISTORY_LIMIT);
}
export function readProjectHistorySnapshot(storage: ProjectStorage): ProjectHistorySnapshot {
  const result: ProjectHistorySnapshot = { projects: [], warnings: [], removedIds: [], writable: true };
  for (const key of [HISTORY_KEY, LEGACY_HISTORY_KEY, PREVIOUS_PROJECT_KEY]) {
    let raw: string | null;
    try { raw = storage.getItem(key); }
    catch { result.warnings.push("本机历史存储不可用，无法确认已保存记录。"); result.writable = false; continue; }
    if (!raw) continue;
    try {
      const value: unknown = JSON.parse(raw);
      let items: unknown[];
      if (key === HISTORY_KEY && value && typeof value === "object" && !Array.isArray(value) && "version" in value) {
        const envelope = value as Partial<HistoryEnvelope>;
        if (envelope.version !== 2 || !Array.isArray(envelope.projects) || !Array.isArray(envelope.removedIds) || envelope.removedIds.some(id => typeof id !== "string")) {
          result.warnings.push("历史记录版本不受支持，已保持原文件不变。"); result.writable = false; continue;
        }
        result.removedIds = envelope.removedIds;
        items = envelope.projects;
      } else items = Array.isArray(value) ? value : value ? [value] : [];
      let skipped = 0;
      for (const item of items) {
        try { result.projects.push(parseVideoProject(item)); }
        catch { skipped++; }
      }
      if (skipped) {
        result.warnings.push(`有 ${skipped} 条损坏或不兼容的项目记录未显示。`);
        if (key === HISTORY_KEY) result.damagedRaw = raw;
      }
    } catch {
      result.warnings.push("部分历史记录损坏，已显示仍可读取的项目。");
      if (key === HISTORY_KEY) result.damagedRaw = raw;
    }
  }
  result.projects = sortProjectHistory(result.projects.filter(project => !result.removedIds.includes(project.id)));
  return result;
}
export function readProjectHistory(storage: ProjectStorage): VideoProject[] { return readProjectHistorySnapshot(storage).projects; }

function writeHistory(storage: ProjectStorage, snapshot: ProjectHistorySnapshot, projects: VideoProject[], removedIds: string[]): void {
  if (!snapshot.writable) throw new Error("历史存储不可用或版本较新，未覆盖原记录。");
  if (snapshot.damagedRaw) {
    const previousBackup = storage.getItem(HISTORY_RECOVERY_KEY);
    if (previousBackup && previousBackup !== snapshot.damagedRaw) throw new Error("另有未处理的损坏历史，请先备份本机数据，未覆盖旧记录。");
    if (!previousBackup) storage.setItem(HISTORY_RECOVERY_KEY, snapshot.damagedRaw);
  }
  storage.setItem(HISTORY_KEY, JSON.stringify({ version: 2, projects, removedIds } satisfies HistoryEnvelope));
}
export function rememberProject(storage: ProjectStorage, project: VideoProject): void {
  const valid = parseVideoProject(project);
  const snapshot = readProjectHistorySnapshot(storage);
  const entries = [valid, ...snapshot.projects.filter(item => item.id !== valid.id)].slice(0, HISTORY_LIMIT);
  writeHistory(storage, snapshot, entries, snapshot.removedIds.filter(id => id !== valid.id));
}
export function forgetProject(storage: ProjectStorage, projectId: string, currentProjectId: string): void {
  if (projectId === currentProjectId) throw new Error("不能移除当前项目的历史记录。");
  const snapshot = readProjectHistorySnapshot(storage);
  // A tombstone prevents the legacy previous-project slot from resurrecting removed records.
  writeHistory(storage, snapshot, snapshot.projects.filter(item => item.id !== projectId), [...new Set([...snapshot.removedIds, projectId])]);
}
export function historyWithCurrent(project: VideoProject, entries: VideoProject[]): VideoProject[] {
  return [project, ...sortProjectHistory(entries.filter(item => item.id !== project.id))].slice(0, HISTORY_LIMIT);
}
export function prepareHistoryProject(project: VideoProject, at: string): VideoProject {
  const restored = upgradeShotHierarchy(parseVideoProject(structuredClone(project)));
  for (const node of restored.graph.nodes) node.approval = "required";
  // Keep task IDs and running/paused/retrying states. Opening history must not authorize a resubmission.
  if (restored.production) return reviewProductionStage(restored, "brief", "rejected", at, "从历史恢复，请重新审阅当前方案与报价。");
  restored.updatedAt = at;
  return restored;
}
export function loadStoredProject(storage: ProjectStorage, at: string): { project?: VideoProject; warning: string; writable: boolean } {
  let raw: string | null = null;
  let warning = "", writable = true;
  try {
    raw = storage.getItem(PROJECT_STORAGE_KEY);
    if (raw) return { project: upgradeShotHierarchy(parseVideoProject(JSON.parse(raw))), warning, writable };
  } catch {
    warning = "当前项目读取失败；已尝试从历史恢复，不会删除原始记录。";
    if (raw) {
      try {
        const backup = storage.getItem(CURRENT_PROJECT_RECOVERY_KEY);
        if (backup && backup !== raw) writable = false;
        else if (!backup) storage.setItem(CURRENT_PROJECT_RECOVERY_KEY, raw);
      } catch { writable = false; }
    } else writable = false;
  }
  const fallback = readProjectHistory(storage)[0];
  let recovered: VideoProject | undefined;
  try { if (fallback) recovered = prepareHistoryProject(fallback, at); }
  catch { warning = "历史项目无法安全恢复，请保留本机数据并导出备份。"; writable = false; }
  if (recovered && !warning) warning = "已恢复最近保存的历史项目，请检查素材与任务状态。";
  if (!writable) warning += " 自动保存已暂停，请先备份损坏记录，避免覆盖原数据。";
  return { project: recovered, warning, writable };
}
export function historyHasPendingTasks(project: VideoProject): boolean {
  return project.graph.nodes.some(node => ["queued", "running", "retrying", "paused"].includes(node.status));
}
export function projectDisplayStatus(project: VideoProject): string {
  if (historyHasPendingTasks(project)) return "任务待核对";
  if (project.graph.nodes.some(node => node.status === "failed")) return "有失败任务";
  if (project.timeline.clips.length) return "已有剪辑";
  if (Object.keys(project.assetIndex).length) return "已有素材";
  return "草稿";
}
export function projectHistoryThumbnail(project: VideoProject): string | undefined {
  // Prefer current outputs / timeline, never pick an obsolete unselected take arbitrarily.
  const ids = project.coverAssetId ? [project.coverAssetId] : [...project.timeline.clips.map(clip => clip.assetId), ...project.graph.nodes.flatMap(node => node.outputAssetIds)];
  const asset = ids.map(id => project.assetIndex[id]).find(item => item?.kind === "image" && (project.coverAssetId || item.selected !== false));
  // Blob URLs from a previous page are not reusable; do not render broken thumbnails or fetch signed remote URLs on listing.
  return asset && /^file:\/\/\/.*\/(?:video-studio|\.jarvis-video-studio-preview)\/outputs\/[\w-]+\/[\w-]+\/[\w-]+\.(?:png|jpg|jpeg|webp)$/i.test(asset.uri) ? asset.uri : undefined;
}
