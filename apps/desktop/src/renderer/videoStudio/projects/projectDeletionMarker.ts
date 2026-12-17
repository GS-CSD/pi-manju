const PREFIX = "jarvis.videoStudio.deletedProject.v1:";

function key(projectId: string): string {
  if (!projectId) throw new Error("项目 ID 不能为空");
  return PREFIX + projectId;
}

/** Exact-ID, durable browser fence. Storage errors deliberately fail closed. */
export function isBrowserProjectDeleted(projectId: string): boolean {
  return localStorage.getItem(key(projectId)) !== null;
}

/** Never removed by cleanup: stale tabs and pending callbacks must not resurrect data. */
export function markBrowserProjectDeleted(projectId: string): void {
  localStorage.setItem(key(projectId), "1");
}
