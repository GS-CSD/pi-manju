import { cloneVideoProject, type StudioNode, type VideoProject } from "./model";
import { affectedCanvasNodes } from "./graph";
import { shotDependencies } from "./graphDependencies";

export type ProductionPhase =
  | "requirements"
  | "preproduction"
  | "visuals"
  | "motion"
  | "sound"
  | "edit"
  | "evaluation"
  | "delivery"
  | "production";

export type StudioProductionNode = {
  nodeId: string;
  title: string;
  capabilityId: string;
  phase: ProductionPhase;
  status: StudioNode["status"];
  modelId?: string;
};

export type StudioProductionFlow = {
  requirementSource: VideoProject["brief"];
  nodes: StudioProductionNode[];
};

export type QualityEvaluation = {
  evaluationNodeId: string;
  verdict: "pass" | "revise";
  issues: Array<{
    code: string;
    message: string;
    repairNodeIds: string[];
  }>;
};

export type QualityRecovery = {
  project: VideoProject;
  retryNodeIds: string[];
};

function phaseForCapability(capabilityId: string): ProductionPhase {
  if (capabilityId === "brief.input" || capabilityId === "document.extract") return "requirements";
  if (["script.write","storyboard.text","storyboard.shot", "character.design", "scene.design", "storyboard.plan"].includes(capabilityId)) {
    return "preproduction";
  }
  if (capabilityId.startsWith("image.")) return "visuals";
  if (capabilityId.startsWith("video.") || capabilityId === "code.video") return "motion";
  if (capabilityId.startsWith("audio.") || capabilityId === "subtitle.generate") return "sound";
  if (capabilityId === "timeline.compose") return "edit";
  if (capabilityId === "quality.evaluate") return "evaluation";
  if (capabilityId === "preview.local" || capabilityId === "render.remote") return "delivery";
  return "production";
}

function topologicalNodes(project: VideoProject): StudioNode[] {
  const byId = new Map(project.graph.nodes.map(node => [node.id, node]));
  const indegree = new Map(project.graph.nodes.map(node => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of [...project.graph.edges,...shotDependencies(project.graph.nodes)]) {
    if (!byId.has(edge.sourceNodeId) || !byId.has(edge.targetNodeId)) continue;
    indegree.set(edge.targetNodeId, (indegree.get(edge.targetNodeId) ?? 0) + 1);
    const targets = outgoing.get(edge.sourceNodeId);
    if (targets) targets.push(edge.targetNodeId);
    else outgoing.set(edge.sourceNodeId, [edge.targetNodeId]);
  }

  const queue = project.graph.nodes.filter(node => indegree.get(node.id) === 0);
  const ordered: StudioNode[] = [];
  for (let index = 0; index < queue.length; index += 1) {
    const node = queue[index];
    ordered.push(node);
    for (const targetId of outgoing.get(node.id) ?? []) {
      const nextDegree = (indegree.get(targetId) ?? 0) - 1;
      indegree.set(targetId, nextDegree);
      if (nextDegree === 0) queue.push(byId.get(targetId)!);
    }
  }
  if (ordered.length !== project.graph.nodes.length) {
    throw new Error("Video Studio production flow must be acyclic.");
  }
  return ordered;
}

export function buildStudioProductionFlow(project: VideoProject): StudioProductionFlow {
  return {
    requirementSource: structuredClone(project.brief),
    nodes: topologicalNodes(project).map(node => ({
      nodeId: node.id,
      title: node.title,
      capabilityId: node.capabilityId,
      phase: phaseForCapability(node.capabilityId),
      status: node.status,
      ...(node.providerBinding?.modelId ? { modelId: node.providerBinding.modelId } : {})
    }))
  };
}

export function applyQualityEvaluation(project: VideoProject, evaluation: QualityEvaluation): QualityRecovery {
  const evaluationNode = project.graph.nodes.find(node => node.id === evaluation.evaluationNodeId);
  if (!evaluationNode || evaluationNode.capabilityId !== "quality.evaluate") {
    throw new Error("Quality evaluation must reference a quality.evaluate node.");
  }
  if (evaluation.verdict === "pass") {
    if (evaluation.issues.length) throw new Error("A passing quality evaluation cannot contain repair issues.");
    return { project: cloneVideoProject(project), retryNodeIds: [] };
  }

  const repairNodeIds = [...new Set(evaluation.issues.flatMap(issue => issue.repairNodeIds))];
  if (!repairNodeIds.length) throw new Error("A revise evaluation must identify at least one repair node.");
  for (const nodeId of repairNodeIds) {
    if (!project.graph.nodes.some(node => node.id === nodeId)) {
      throw new Error(`Quality evaluation repair node ${nodeId} was not found.`);
    }
  }

  const next = cloneVideoProject(project);
  const affected = affectedCanvasNodes(next,repairNodeIds);
  for (const node of next.graph.nodes) {
    if (!affected.has(node.id)) continue;
    node.status = "stale";
    delete node.lastSuccessfulHash;
    delete node.jobId;
  }
  const retryNodeIds = buildStudioProductionFlow(next).nodes
    .filter(node => affected.has(node.nodeId) && node.status === "stale")
    .map(node => node.nodeId);
  return { project: next, retryNodeIds };
}
