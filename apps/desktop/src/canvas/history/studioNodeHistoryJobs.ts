import type { VideoStudioJobStore } from "../../videoStudioExecutionService";
import type { createProjectDatabase } from "../../projectDatabase";
/** Original job store remains authoritative; a failed history mirror must never retry a paid submission. */
export function withStudioNodeHistoryJobs(store: VideoStudioJobStore, projects: ReturnType<typeof createProjectDatabase>): VideoStudioJobStore {
  return { ...store, async save(job,write) {
    await store.save(job,write);
    try { await projects.recordJobState(job); }
    catch { /* Reading node history reconciles the latest original job state; never replay execution here. */ }
  } };
}
