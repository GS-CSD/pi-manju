import { createHash } from "node:crypto";
import type { Transaction } from "@libsql/client";
import type { VideoProject, StudioNode } from "@jarvis/runtime/videoStudio/browser";

import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

export type ProjectPiInstance = { projectId: string; instanceId: string; createdAt: string };
export type LoadNodeHistoryInput = { projectId: string; nodeId?: string; before?: number; limit?: number };
export type NodeHistoryEntry = { sequence: number; projectId: string; nodeId: string; title: string; kind: "baseline" | "created" | "updated" | "deleted" | "execution"; projectVersion?: number; createdAt: string; changedFields: string[]; status?: string; jobId?: string };
export type NodeHistoryPage = { entries: NodeHistoryEntry[]; hasMore: boolean; nextBefore?: number };
export type NodeHistoryDetail = NodeHistoryEntry & { snapshot: unknown };
const edges = (project: VideoProject, id: string) => project.graph.edges.filter(edge => edge.sourceNodeId === id || edge.targetNodeId === id).sort((a, b) => a.id.localeCompare(b.id));
export async function captureNodeChanges(tx: Transaction, previous: VideoProject | undefined, next: VideoProject, version: number, at: string, baseline = false) {
  const old = new Map((previous?.graph.nodes ?? []).map(node => [node.id, node]));
  const fresh = new Map(next.graph.nodes.map(node => [node.id, node]));
  for (const id of new Set([...old.keys(), ...fresh.keys()])) {
    const before = old.get(id), after = fresh.get(id), node = after ?? before!;
    const beforeEdges = previous ? edges(previous, id) : [], afterEdges = edges(next, id);
    const changedFields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter(key => JSON.stringify(before?.[key as keyof StudioNode]) !== JSON.stringify(after?.[key as keyof StudioNode]));
    if (JSON.stringify(beforeEdges) !== JSON.stringify(afterEdges)) changedFields.push("connections");
    if (!changedFields.length && !baseline) continue;
    const kind = baseline ? "baseline" : !before ? "created" : !after ? "deleted" : "updated";
    await tx.execute({ sql: "INSERT OR IGNORE INTO studio_node_history(project_id,node_id,event_key,title,kind,project_version,created_at,changed_fields,status,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?)", args: [next.id, id, `project:${version}:${kind}:${id}`, node.title, kind, version, at, JSON.stringify(changedFields), node.status, JSON.stringify({ node, edges: after ? afterEdges : beforeEdges })] });
  }
}
export function jobHistoryMetadata(job: VideoStudioJob) {
  return { id: job.id, projectId: job.projectId, nodeId: job.nodeId, revisionId: job.revisionId, status: job.status, capabilityId: job.capabilityId, modelId: job.modelId, attempts: job.attempts, retryCount: job.retryCount, progress: job.progress, createdAt: job.createdAt, updatedAt: job.updatedAt, outputs: job.outputs.map(({ mimeType, checksum }) => ({ mimeType, checksum })), pauseReason: job.pauseReason };
}
export async function captureJobState(tx: Transaction, job: VideoStudioJob) {
  const metadata = jobHistoryMetadata(job), json = JSON.stringify(metadata);
  const digest = createHash("sha256").update(json).digest("hex");
  await tx.execute({ sql: "INSERT OR IGNORE INTO studio_node_history(project_id,node_id,event_key,title,kind,created_at,changed_fields,status,job_id,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?)", args: [job.projectId, job.nodeId, `job:${job.id}:${digest}`, job.nodeId, "execution", job.updatedAt, JSON.stringify(["execution"]), job.status, job.id, json] });
}
