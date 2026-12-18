import { randomUUID } from "node:crypto";
import { hasExplicitFirstFrame, buildCanvasAgentGraph, resolveCanvasAgentInputs, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

export type NodeAgentTrace = { runId: string; agentId: string; events: Array<{
  agentId: string; phase: string; fromAgentId?: string; edgeId?: string; portId?: string;
}> };
export type NodeAgentExecutor = (project: VideoProject, nodeId: string, execute: () => Promise<VideoStudioJob>) => Promise<VideoStudioJob>;
let activeRuns = 0;

/** Validate the project and collect dependency events before the provider is called. */
export const executeWithCanvasNodeAgent: NodeAgentExecutor = async (project, nodeId, execute) => {
  // Register only this dispatch and its actual input producers. Unrelated
  // draft settings must not break a previously validated branch mid-run.
  const scope=new Set([nodeId]);
  const target=project.graph.nodes.find(n=>n.id===nodeId);
  for(const edge of project.graph.edges){
    if(edge.targetNodeId!==nodeId)continue;
    if(edge.targetPortId==='image' && target && (hasExplicitFirstFrame(target) ||
      (target.params.chainFromTail && (target.params.tailFrameId || target.params.shotUploadId))))continue;
    scope.add(edge.sourceNodeId);
  }
  const graph = buildCanvasAgentGraph(project, nodeId, scope);
  resolveCanvasAgentInputs(project, nodeId);
  if (activeRuns >= 4) throw new Error("Agent 执行容量已满，请等待当前任务完成后再试。");

  const trace: NodeAgentTrace = {
    runId: `run_${randomUUID()}`,
    agentId: nodeId,
    events: graph.nodes.map(node => ({ agentId: node.id, phase: "registered" }))
  };
  for (const edge of graph.edges) {
    if (edge.targetNodeId === nodeId) {
      trace.events.push({ agentId: nodeId, phase: "input_received", fromAgentId: edge.sourceNodeId,
        edgeId: edge.id, portId: edge.targetPortId });
    }
  }

  activeRuns++;
  try {
    trace.events.push({ agentId: nodeId, phase: "dispatched" });
    const job = await execute();
    trace.events.push({ agentId: nodeId, phase: job.status });
    return { ...job, agentRun: trace };
  } finally {
    activeRuns--;
  }
};
