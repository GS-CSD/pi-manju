import { resolveCanvasAgentInputs, applyProjectPatch, createVideoStudioCapabilityRegistry, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { parseVideoStudioPatchProposal } from "@jarvis/runtime/videoStudio";
import type { ImageBlasterJob } from "../../imageBlasterJobs";
/** Links a real original task to one canvas node. Does not mutate job facts or generate. */
export function prepareModelNodeBinding(project: VideoProject, nodeId: string, job: ImageBlasterJob, request: string) {
  const node = project.graph.nodes.find(n => n.id === nodeId);
  if (!node || node.capabilityId !== "model.generate" || node.jobId || ["running", "queued", "retrying", "paused"].includes(node.status)) throw Error("Select an idle independent modeling node");
  if (job.projectId !== project.id || job.step.kind !== "mesh" || job.sourceRevision !== project.headRevision) throw Error("Mesh task must match current project and source revision");
  const inputs = resolveCanvasAgentInputs(project, nodeId).image ?? [];
  if (inputs.length !== 1 || !inputs[0] || typeof inputs[0] !== "object" || Array.isArray(inputs[0]) || inputs[0].id !== job.sourceAssetId) throw Error("Modeling input must be the exact original task source image");
  if (!project.assetIndex[job.sourceAssetId]?.checksum) throw Error("Source image needs a verified checksum before binding");
  if (node.params.meshJobId && node.params.meshJobId !== job.id) throw Error("Node already linked to another mesh task; reconcile before replacement");
  const proposal = { baseRevision: project.headRevision, summary: "绑定原建模任务到独立3D节点（不重新提交）", affectedNodeIds: [nodeId], missingInputs: ["绑定只记录原任务ID，不代表模型生成成功；GLB需单独核验回填"], operations: [
    { type: "setBrief" as const, sourceRequest: request, brief: { ...project.brief, objective: project.brief.objective ?? request, constraints: project.brief.constraints ?? [], acceptanceCriteria: project.brief.acceptanceCriteria ?? [], characterCards: project.brief.characterCards ?? [], sceneCards: project.brief.sceneCards ?? [] } },
    { type: "setNodeParams" as const, nodeId, params: { ...node.params, meshJobId: job.id, meshSourceAssetId: job.sourceAssetId, meshSourceRevision: job.sourceRevision, meshSourceChecksum: project.assetIndex[job.sourceAssetId].checksum } }
  ] };
  const parsed = parseVideoStudioPatchProposal(JSON.stringify(proposal), { expectedBaseRevision: project.headRevision, expectedRequest: request });
  applyProjectPatch(project, parsed, createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: project.headRevision + "_mesh_bind_check", now: project.updatedAt });
  return { proposal: parsed, reviewOnly: true, applied: false, executed: false, task: { id: job.id, status: job.status }, instructions: "审批应用后基线变化是正常的；meshSourceRevision保存原生成事实，不重新提交。" };
}
