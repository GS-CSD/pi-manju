import { markBrowserProjectDeleted } from "./projectDeletionMarker";
import { deleteLocalProjectAssets } from "../localAssetStore";
import { CURRENT_PROJECT_RECOVERY_KEY, HISTORY_KEY, HISTORY_RECOVERY_KEY, LEGACY_HISTORY_KEY, PREVIOUS_PROJECT_KEY, PROJECT_STORAGE_KEY } from "./projectHistory";
import { DATABASE_PENDING_KEY,projectPrefix } from "./pendingDrafts";

/** Call synchronously before host prepare; unresolved jobs are never discarded. */
export function assertNoLocalProjectTasks(projectId: string): void {
  if (!projectId) throw new Error("删除项目失败：项目 ID 不能为空");
  const prefix = `jarvis.blender-job.${projectId}.`;
  for (let index = 0; index < localStorage.length; index++) {
    if (localStorage.key(index)?.startsWith(prefix)) throw new Error("Blender 尚有未核对任务，请先核对任务后再删除项目。");
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Browser-owned data only. Does not follow asset URIs or touch original files.
 * Callers must suspend writers before cleanup; failure leaves host deletion pending.
 */
export async function deleteProjectBrowserData(projectId: string): Promise<void> {
  assertNoLocalProjectTasks(projectId);
  markBrowserProjectDeleted(projectId);
  await deleteLocalProjectAssets(projectId);
  const changes = new Map<string, string | null>();
  const failed = (key: string): never => { throw new Error(`删除项目浏览器数据失败：无法确认 ${key} 中记录的项目归属，已保留原始数据。`); };
  const matches = (value: unknown, key: string): boolean => {
    if (!object(value) || typeof value.id !== "string" || !value.id) return failed(key);
    return value.id === projectId;
  };
  // Preflight all shared slots before writing, so an ambiguous recovery record is
  // reported rather than silently thrown away along with valid neighbouring data.
  for (const key of [HISTORY_KEY, LEGACY_HISTORY_KEY, HISTORY_RECOVERY_KEY, PREVIOUS_PROJECT_KEY, PROJECT_STORAGE_KEY, CURRENT_PROJECT_RECOVERY_KEY, DATABASE_PENDING_KEY]) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { failed(key); }
    if (key === DATABASE_PENDING_KEY) {
      if (!object(value)) failed(key);
      if (matches((value as Record<string, unknown>).project, key)) changes.set(key, null);
    } else if ([HISTORY_KEY, LEGACY_HISTORY_KEY, HISTORY_RECOVERY_KEY, PREVIOUS_PROJECT_KEY].includes(key)) {
      if (object(value) && "version" in value) {
        if (value.version !== 2 || !Array.isArray(value.projects) || !Array.isArray(value.removedIds) || value.removedIds.some(id => typeof id !== "string")) failed(key);
        const projects = value.projects as unknown[];
        const retained = projects.filter(item => !matches(item, key));
        if (retained.length !== projects.length) changes.set(key, JSON.stringify({ ...value, projects: retained }));
      } else if (Array.isArray(value)) {
        const retained = value.filter(item => !matches(item, key));
        if (retained.length !== value.length) changes.set(key, JSON.stringify(retained));
      } else if (matches(value, key)) changes.set(key, null);
    } else if (matches(value, key)) changes.set(key, null);
  }
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(!key?.startsWith(projectPrefix(projectId)))continue;
    try{if(!matches(JSON.parse(localStorage.getItem(key)!).project,key))failed(key);}
    catch{failed(key);}
    changes.set(key,null);
  }
  const qualityKey = "jarvis.videoStudio.shotQuality.v1";
  const qualityRaw = localStorage.getItem(qualityKey);
  if (qualityRaw !== null) {
    let value: unknown;
    try { value = JSON.parse(qualityRaw); } catch { failed(qualityKey); }
    if (!object(value)) return failed(qualityKey);
    const retained = { ...value };
    let changed = false;
    for (const entry of Object.keys(value)) {
      let tuple: unknown;
      try { tuple = JSON.parse(entry); } catch { failed(qualityKey); }
      if (!Array.isArray(tuple) || tuple.length !== 2 || tuple.some(part => typeof part !== "string")) failed(qualityKey);
      if ((tuple as string[])[0] === projectId) { delete retained[entry]; changed = true; }
    }
    if (changed) changes.set(qualityKey, JSON.stringify(retained));
  }
  // These keys encode the entire project ID; do not prefix-match other projects.
  for (const version of [1, 2]) changes.set(`jarvis.videoStudio.timelineHistory.v${version}:${projectId}`, null);
  for (const [key, value] of changes) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
}
