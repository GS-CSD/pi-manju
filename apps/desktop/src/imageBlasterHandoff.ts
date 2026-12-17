import { constants } from "node:fs";
import { open, lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { attachImageBlasterModel, applyProjectPatch, createVideoStudioCapabilityRegistry, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { parseVideoStudioPatchProposal } from "@jarvis/runtime/videoStudio";
import { validateBlasterArtifact } from "./imageBlasterArtifacts";
import type { ImageBlasterJob } from "./imageBlasterJobs";
/** Shared original-artifact verifier; not model-controlled file access. */
export async function verifyImageBlasterMesh(root: string, project: VideoProject, job: ImageBlasterJob, signal: AbortSignal) {
  if (job.projectId !== project.id || job.status !== "succeeded" || job.step.kind !== "mesh") throw Error("Expected current-project successful mesh job");
  const artifacts = job.artifacts.filter(a => a.format === "glb" && a.stepId === job.step.id);
  if (artifacts.length !== 1) throw Error("Mesh job must have one unambiguous GLB");
  const artifact = artifacts[0], canonicalRoot = await realpath(root);
  const expectedDirectory = path.join(canonicalRoot, project.id, job.id);
  const relative = path.relative(canonicalRoot, artifact.localPath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || path.dirname(artifact.localPath) !== expectedDirectory) throw Error("GLB outside original project job directory");
  let current = canonicalRoot;
  for (const part of relative.split(path.sep)) { current = path.join(current, part); if ((await lstat(current)).isSymbolicLink()) throw Error("GLB symlink rejected"); }
  signal.throwIfAborted();
  const file = await open(artifact.localPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size <= 0 || info.size > 64 * 1024 * 1024) throw Error("GLB file invalid or too large");
    const bytes = Buffer.alloc(info.size + 1); let length = 0;
    while (length < bytes.length) { signal.throwIfAborted(); const chunk = await file.read(bytes, length, bytes.length - length, length); if (!chunk.bytesRead) break; length += chunk.bytesRead; }
    if (length !== info.size) throw Error("GLB changed while reading");
    const body = bytes.subarray(0, length);
    if (createHash("sha256").update(body).digest("hex") !== artifact.checksum) throw Error("GLB checksum mismatch");
    validateBlasterArtifact(body, "glb");
  } finally { await file.close(); }
  signal.throwIfAborted();
  return artifact;
}
/** Verify original mesh bytes before preparing a patch; never render or save project. */
export async function prepareImageBlasterHandoff(root: string, project: VideoProject, job: ImageBlasterJob, nodeId: string, request: string, signal: AbortSignal) {
  if (job.projectId !== project.id || job.status !== "succeeded" || job.step.kind !== "mesh") throw Error("Expected current-project successful mesh job");
  const target = project.graph.nodes.find(n => n.id === nodeId);
  if (!target || target.jobId || target.approval !== "required" || !["blender.render", "blender.video"].includes(target.capabilityId)) throw Error("Select a Blender node with no unresolved render job");
  const artifact = await verifyImageBlasterMesh(root,project,job,signal);
  const next = attachImageBlasterModel(project, { projectId: project.id, sourceAssetId: job.sourceAssetId, steps: [job.step] }, artifact, nodeId);
  const proposal = { baseRevision: project.headRevision, summary: "交接已验证GLB到选中Blender节点（不渲染）", affectedNodeIds: [nodeId], missingInputs: ["应用后仍需用户批准Blender渲染；文件校验不代表视觉质量或可编辑性验收"], operations: [
    { type: "setBrief" as const, sourceRequest: request, brief: { ...project.brief, objective: project.brief.objective ?? request, constraints: project.brief.constraints ?? [], acceptanceCriteria: project.brief.acceptanceCriteria ?? [], characterCards: project.brief.characterCards ?? [], sceneCards: project.brief.sceneCards ?? [] } },
    { type: "setNodeParams" as const, nodeId, params: next.graph.nodes.find(n => n.id === nodeId)!.params }
  ] };
  const parsed = parseVideoStudioPatchProposal(JSON.stringify(proposal), { expectedBaseRevision: project.headRevision, expectedRequest: request });
  applyProjectPatch(project, parsed, createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: project.headRevision + "_handoff_check", now: project.updatedAt });
  return { proposal: parsed, verifiedChecksum: artifact.checksum, reviewOnly: true, applied: false, rendered: false };
}
