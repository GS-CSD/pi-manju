import type { ProjectPatchProposal } from "@jarvis/runtime/videoStudio/browser";
/** Host-authored outcome. Applying configuration never means media was produced. */
export function agentProposalOutcome(proposal: ProjectPatchProposal) {
  const added = proposal.operations.flatMap(op => op.type === "addNode" ? [op.node] : []);
  const objectReference = added.some(n => n.params.creationGoal === "object-to-3d");
  return { addedNodeIds: added.map(n => n.id),
    message: `已应用方案：${proposal.operations.length} 项画布变更${added.length ? `，新增 ${added.length} 个节点，已定位` : ""}。尚未因此执行模型或生成素材。${objectReference ? "当前仅建立建模参考图节点，苹果等物体的图片和GLB都尚未生成；下一步请选择图片模型并批准参考图生成，再进入图片转3D配置与审批。" : ""}${proposal.missingInputs?.length ? `\n待补条件：${proposal.missingInputs.join("；")}` : ""}` };
}
