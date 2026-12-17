import { pathToFileURL } from "node:url";
import { parseVideoProject, resolveCanvasAgentInputs, invalidateNodePath, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { verifyImageBlasterMesh } from "../../imageBlasterHandoff";
import type { ImageBlasterJob } from "../../imageBlasterJobs";
/** Trusted host result application; deliberately not an AI patch operation. */
export async function applyModelNodeResult(root: string, project: VideoProject, nodeId: string, job: ImageBlasterJob, signal: AbortSignal, revision: string) {
  const node = project.graph.nodes.find(n => n.id === nodeId);
  if (!node || node.capabilityId !== "model.generate" || node.jobId || ["running","queued","paused","retrying"].includes(node.status)) throw Error("Model node unavailable");
  if (node.params.meshJobId !== job.id || node.params.meshSourceRevision !== job.sourceRevision || node.params.meshSourceAssetId !== job.sourceAssetId) throw Error("Original mesh task binding changed");
  const images = resolveCanvasAgentInputs(project,nodeId).image ?? [];
  if (images.length !== 1 || !images[0] || typeof images[0] !== "object" || Array.isArray(images[0]) || images[0].id !== job.sourceAssetId) throw Error("Source image changed; do not apply old mesh");
  const image = project.assetIndex[job.sourceAssetId];
  if (!image?.checksum || node.params.meshSourceChecksum !== image.checksum) throw Error("Source image checksum missing or changed; rebind first");
  if (!revision || revision === project.headRevision) throw Error("New result revision required");
  const artifact = await verifyImageBlasterMesh(root,project,job,signal);
  const affected = new Set<string>([nodeId]);
  for (let changed=true;changed;) { changed=false;for(const e of project.graph.edges)if(affected.has(e.sourceNodeId)&&!affected.has(e.targetNodeId)){affected.add(e.targetNodeId);changed=true;} }
  if(project.graph.nodes.some(n=>affected.has(n.id)&&["running","queued","paused","retrying"].includes(n.status)))throw Error("Model branch has active tasks");
  const id=`${job.id}_model`;
  const existing = project.assetIndex[id];
  if (node.status === "succeeded" && node.outputAssetIds.length === 1 && node.outputAssetIds[0] === id && existing?.kind === "model" && existing.checksum === artifact.checksum && existing.provenance.nodeId === nodeId && existing.uri === pathToFileURL(artifact.localPath).toString()) return project;
  const next=invalidateNodePath(project,[nodeId]);
  if(next.assetIndex[id] && (next.assetIndex[id].checksum!==artifact.checksum || next.assetIndex[id].provenance.nodeId!==nodeId))throw Error("Model output asset conflict");
  next.assetIndex[id]={id,kind:"model",name:`${node.title} · GLB`,uri:pathToFileURL(artifact.localPath).toString(),mimeType:"model/gltf-binary",checksum:artifact.checksum,createdAt:job.updatedAt,provenance:{source:"generated",nodeId,parentAssetIds:[job.sourceAssetId],providerTaskId:job.id}};
  const target=next.graph.nodes.find(n=>n.id===nodeId)!;
  target.outputAssetIds=[id];target.status="succeeded";target.approval="required";
  next.headRevision=revision;next.updatedAt=new Date().toISOString();signal.throwIfAborted();
  return parseVideoProject(next);
}
