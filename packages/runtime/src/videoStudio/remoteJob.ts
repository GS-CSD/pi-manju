import type { VideoStudioJob } from "./jobs";

/** A failed lookup is not evidence that the provider stopped the remote job. */
export function needsRemoteCheck(job: VideoStudioJob): boolean {
  if (!job.remoteTaskId) return false;
  if (job.status === "paused") return job.pauseReason === "poll_unconfirmed";
  return job.status === "failed" &&
    (job.error?.code === "unmapped_status" || job.error?.code === "retry_exhausted");
}

export function isUnsettledJob(job: VideoStudioJob): boolean {
  return !["succeeded", "failed", "cancelled"].includes(job.status) || needsRemoteCheck(job);
}
