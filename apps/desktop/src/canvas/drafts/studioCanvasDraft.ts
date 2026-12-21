import { fullSceneCreationGoal } from '../scene/fullSceneCreation';
import { motionProgramSchema, providerOnly, mentionsLibTV } from '@jarvis/runtime/videoStudio/browser';
import { applyProjectPatch, collectDescendantNodeIds, createVideoStudioCapabilityRegistry, parseVideoStudioPatchProposal, supportsNodeCapability, type DiscoveredModel, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { assertRenderableScenePlan, parseStudioScenePlan } from '../scene/studioSceneValidation';
import { PiToolValidationError, type PiToolValidationIssue } from '../../agent/tools/errors';

function proposalIssues(error: unknown): PiToolValidationIssue[] | undefined {
  if (!error || typeof error !== 'object' || !Array.isArray((error as { issues?: unknown }).issues)) return undefined;
  return (error as { issues: Array<{ path?: unknown[]; code?: unknown; message?: unknown }> }).issues.slice(0, 20).map(issue => ({
    path: issue.path?.length ? issue.path.map(part => String(part)).join('.') : '$',
    code: typeof issue.code === 'string' ? issue.code : 'invalid',
    message: typeof issue.message === 'string' ? issue.message : '字段无效'
  }));
}

function semanticIssue(error: unknown): PiToolValidationIssue[] | undefined {
  if (!(error instanceof Error) || !error.message.trim()) return undefined;
  return [{ path: '$', code: 'semantic_invalid', message: error.message.slice(0, 500) }];
}

/** Validate edits against the current snapshot; return a proposal without persisting or executing it. */
export function buildStudioCanvasDraft(project: VideoProject, request: string, proposalJson: string, models: DiscoveredModel[]) {
  if (!request.trim()) throw new Error("Missing current user request");
  let proposal;
  try {
    proposal = parseVideoStudioPatchProposal(proposalJson, { expectedBaseRevision: project.headRevision, expectedRequest: request });
  } catch (error) {
    const issues = proposalIssues(error);
    if (issues) throw new PiToolValidationError(issues, 'canvas_proposal_invalid');
    const detail=error instanceof Error?error.message:"";
    const mismatch=detail.includes("source request") ? ["operations.0.sourceRequest","必须原样复制本轮用户请求。"] :
      detail.includes("base revision") ? ["baseRevision","画布版本已变化，请用当前版本重新规划。"] :
      detail.includes("setBrief") ? ["operations.0","首项必须是唯一的 setBrief。"] : undefined;
    if(mismatch)throw new PiToolValidationError([{path:mismatch[0],code:"mismatch",message:mismatch[1]}],"canvas_proposal_invalid");
    throw error;
  }
  if ((providerOnly(request) || (mentionsLibTV(request) && /绑定|更换模型/.test(request))) &&
      project.graph.nodes.some(node=>["image.generate","video.generate"].includes(node.capabilityId)) &&
      proposal.operations.length===1) {
    throw new PiToolValidationError([{path:"operations",code:"missing_bindings",
      message:"仅修改简报没有绑定节点。请为已有目标逐个提交 bindProvider。型号或范围不明确时请澄清。"}],"canvas_binding_invalid");
  }
  // Assets are produced by uploads/jobs, never fabricated by the planner.
  if (proposal.operations.some(operation => operation.type === "upsertAsset")) throw new Error("Use existing asset IDs; importing media requires the file picker or an actual job result");
  let next;
  try {
    next = applyProjectPatch(project, proposal, createVideoStudioCapabilityRegistry().asValidationMap(), {
      revisionId: `${project.headRevision}_draft_check`, now: project.updatedAt
    }).project;
  } catch (error) {
    const issues = semanticIssue(error);
    if (issues) throw new PiToolValidationError(issues, 'canvas_proposal_invalid');
    throw error;
  }
  const editingIds = new Set(next.graph.nodes.filter(node => node.capabilityId === "timeline.compose").map(node => node.id));
  const invalidEditingOutputs = next.graph.edges.filter(edge => editingIds.has(edge.sourceNodeId));
  if (invalidEditingOutputs.length) {
    throw new Error("最终剪辑节点必须是工作流末端，不能再连接质检、文本或其他下游节点。");
  }
  const changed = new Set(project.graph.nodes.filter(before => {
    const after = next.graph.nodes.find(node => node.id === before.id);
    return !after || JSON.stringify([before.params, before.inputs, before.providerBinding]) !== JSON.stringify([after.params, after.inputs, after.providerBinding]) ||
      JSON.stringify(project.graph.edges.filter(edge => edge.targetNodeId === before.id)) !== JSON.stringify(next.graph.edges.filter(edge => edge.targetNodeId === before.id));
  }).map(node => node.id));
  const affected = new Set([...changed, ...collectDescendantNodeIds(project.graph, changed), ...collectDescendantNodeIds(next.graph, changed)]);
  for (const before of project.graph.nodes) {
    if (!before.jobId && !["queued", "running", "retrying", "paused"].includes(before.status)) continue;
    const after = next.graph.nodes.find(node => node.id === before.id);
    if (affected.has(before.id) || !after || JSON.stringify({ params: before.params, inputs: before.inputs, binding: before.providerBinding, outputs: before.outputAssetIds }) !==
      JSON.stringify({ params: after.params, inputs: after.inputs, binding: after.providerBinding, outputs: after.outputAssetIds }) ||
      JSON.stringify(project.graph.edges.filter(edge => edge.targetNodeId === before.id)) !== JSON.stringify(next.graph.edges.filter(edge => edge.targetNodeId === before.id))) {
      throw new Error("Resolve the original node job before changing its inputs or configuration");
    }
  }
  const authored = new Set(project.graph.nodes.filter(node => node.params.modelingPlan !== undefined).map(node => node.id));
  for (const [index, operation] of proposal.operations.entries()) {
    if (operation.type === "bindProvider" && operation.binding) {
      const node = next.graph.nodes.find(item => item.id === operation.nodeId);
      const binding = operation.binding;
      const model = models.find(item => item.connectionId === binding.connectionId && item.remoteId === binding.modelId);
      const compatible = model?.capabilities.filter(c=>node && c.verified && c.status!=="rejected" &&
        c.operationId && supportsNodeCapability(node.capabilityId,c.id)) ?? [];
      if (!compatible.some(c=>c.operationId===binding.operationId)) {
        const known=models.some(item=>item.connectionId===binding.connectionId);
        const field=!known ? "connectionId" : !model || !compatible.length ? "modelId" : "operationId";
        const expected=compatible.map(c=>c.operationId).filter(id=>/^libtv\.(image|video)$/.test(id!));
        const message=!known ? "当前连接不存在或账号已切换，请重新查询连接。" :
          !model ? "请使用该连接目录的完整 modelId，不能使用短 key 或展示名。" :
          !compatible.length ? "型号与节点类型不兼容或能力未验证。" :
          expected.length ? "请使用 "+expected[0]+"。" : "请使用目录中与节点兼容的 operationId。";
        throw new PiToolValidationError([{path:"operations."+index+".binding."+field,code:"binding_mismatch",message}],"canvas_binding_invalid");
      }
    }
    const node = operation.type === "addNode" ? operation.node : operation.type === "setNodeParams" ? next.graph.nodes.find(item => item.id === operation.nodeId) : undefined;
    if (node?.capabilityId === "code.video" && node.params.motionProgram !== undefined) motionProgramSchema.parse(node.params.motionProgram);
    if (node?.capabilityId === "model.generate") {
      const params = operation.type === "setNodeParams" ? operation.params : node.params;
      const path = `operations.${index}.${operation.type === "addNode" ? "node." : ""}params`;
      if (params.modelingPlan !== undefined) {
        assertRenderableScenePlan(parseStudioScenePlan(params.modelingPlan, path + ".modelingPlan"));
        authored.add(node.id);
      } else if (authored.has(node.id)) {
        throw new PiToolValidationError([{path:path + ".modelingPlan",code:"missing_plan",
          message:"更新已有场景时必须保留完整 modelingPlan。新建空白场景请使用独立节点。"}]);
      } else if (next.graph.nodes.find(item => item.id === node.id)?.params.modelingPlan === undefined) {
        // Empty nodes are the entry point for an explicitly authorized Blender task.
        try { fullSceneCreationGoal(next, node.id); }
        catch {
          throw new PiToolValidationError([{path:path + (params.sourceRequest != null ? ".sourceRequest" : ".prompt"),
            code:"missing_goal",message:"请提供 1 到 20000 字的建模目标，保留主体、动作和运镜要求。"}]);
        }
      }
    }
  }
  return { proposal, reviewOnly: true, applied: false, executed: false };
}
