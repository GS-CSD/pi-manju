import {isRowFrame} from './frameLinks';
import type { CapabilityDefinition, StudioEdge, StudioGraph, StudioNode, VideoProject } from "./model";
import { cloneVideoProject } from "./model";

export type StudioValidationResult = { ok: boolean; errors: string[] };

export function capabilityKey(id: string, version: string): string {
  return `${id}@${version}`;
}

function intersects(left: string[], right: string[]): boolean {
  return left.some(item => right.includes(item));
}

function hasCycle(graph: StudioGraph): boolean {
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    appendTarget(outgoing, edge.sourceNodeId, edge.targetNodeId);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (nodeId: string): boolean => {
    if (visiting.has(nodeId)) return true;
    if (visited.has(nodeId)) return false;
    visiting.add(nodeId);
    for (const target of outgoing.get(nodeId) ?? []) {
      if (visit(target)) return true;
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
    return false;
  };
  return graph.nodes.some(node => visit(node.id));
}

function appendTarget(index: Map<string,string[]>, from: string, to: string) {
  const targets = index.get(from);
  if (targets) targets.push(to);
  else index.set(from, [to]);
}

function checkEdge(edge: StudioEdge, nodesById: ReadonlyMap<string, StudioNode>,
  capabilities: ReadonlyMap<string, CapabilityDefinition>, incomingByPort: Map<string, number>,
  errors: string[], commit: boolean) {
    const source = nodesById.get(edge.sourceNodeId);
    const target = nodesById.get(edge.targetNodeId);
    if (!source || !target) {
      errors.push(`Edge ${edge.id} references a missing node.`);
      return;
    }
    if (source.id === target.id) errors.push(`Edge ${edge.id} cannot connect a node to itself.`);
    if((edge.targetPortId==='shots' && target.capabilityId==='storyboard.plan' && source.capabilityId!=='storyboard.shot') ||
       (source.capabilityId==='storyboard.shot' && (target.capabilityId!=='storyboard.plan'||edge.targetPortId!=='shots')) ||
       (target.capabilityId==='storyboard.text' && source.capabilityId!=='script.write') ||
       (target.capabilityId==='storyboard.shot' && edge.targetPortId==='text' && source.capabilityId!=='storyboard.text'))
      errors.push('剧本应先连接单镜图文，再通过分镜子节点汇入分镜表。');
    if(target.capabilityId==='model.generate' && edge.targetPortId==='storyboard' &&
      (source.capabilityId!=='storyboard.plan' || edge.sourcePortId!=='storyboard')){
      errors.push('建模的分镜输入只接受分镜表输出。');
    }
    const sourceCapability = capabilities.get(capabilityKey(source.capabilityId, source.capabilityVersion));
    const targetCapability = capabilities.get(capabilityKey(target.capabilityId, target.capabilityVersion));
    const output = sourceCapability?.outputPorts.find(port => port.id === edge.sourcePortId);
    const input = targetCapability?.inputPorts.find(port => port.id === edge.targetPortId);
    if (!output) errors.push(`Edge ${edge.id} references missing output port ${edge.sourcePortId}.`);
    if (!input) errors.push(`Edge ${edge.id} references missing input port ${edge.targetPortId}.`);
    if (output && input && !intersects(output.assetKinds, input.assetKinds)) {
      errors.push(`Edge ${edge.id} connects incompatible asset kinds.`);
    }
    if (input) {
      const key = `${target.id}:${input.id}`;
      const count = (incomingByPort.get(key) ?? 0) + 1;
      if (commit) incomingByPort.set(key, count);
      if (!input.multiple && count > 1) {
        errors.push(`Input port ${key} accepts only one connection or binding.`);
      }
    }
}

export function validateStudioGraph(
  project: VideoProject,
  capabilities: ReadonlyMap<string, CapabilityDefinition>
): StudioValidationResult {
  return inspectGraph(project, capabilities).validation;
}

function inspectGraph(project: VideoProject, capabilities: ReadonlyMap<string, CapabilityDefinition>) {
  const errors: string[] = [];
  const nodesById = new Map<string, StudioNode>();
  const edgeIds = new Set<string>();
  const incomingByPort = new Map<string, number>();
  for (const node of project.graph.nodes) {
    if (nodesById.has(node.id)) errors.push(`Duplicate node id: ${node.id}.`);
    nodesById.set(node.id, node);
    const capability = capabilities.get(capabilityKey(node.capabilityId, node.capabilityVersion));
    if (!capability) {
      errors.push(`Node ${node.id} references unknown capability ${node.capabilityId}@${node.capabilityVersion}.`);
    }
    for (const [portId, bindings] of Object.entries(node.inputs)) {
      const port = capability?.inputPorts.find(item => item.id === portId);
      if (!port) errors.push(`Node ${node.id} references missing input port ${portId}.`);
      if (port && bindings.length > 0) {
        const key = `${node.id}:${portId}`;
        const count = (incomingByPort.get(key) ?? 0) + bindings.length;
        incomingByPort.set(key, count);
        if (!port.multiple && count > 1) {
          errors.push(`Input port ${key} accepts only one connection or binding.`);
        }
      }
      for (const binding of bindings) {
        if (binding.kind === "asset") {
          const asset = project.assetIndex[binding.assetId];
          if (!asset) errors.push(`Node ${node.id} references missing asset ${binding.assetId}.`);
          else if (port && !port.assetKinds.includes(asset.kind)) {
            errors.push(`Node ${node.id} input ${portId} cannot accept ${asset.kind} asset ${asset.id}.`);
          }
        } else if (port && port.assetKinds.length > 0) {
          errors.push(`Node ${node.id} input ${portId} does not accept a literal binding.`);
        }
      }
    }
  }
  for (const edge of project.graph.edges) {
    if (edgeIds.has(edge.id)) errors.push(`Duplicate edge id: ${edge.id}.`);
    edgeIds.add(edge.id);
    checkEdge(edge, nodesById, capabilities, incomingByPort, errors, true);
  }
  for (const node of project.graph.nodes) {
    const capability = capabilities.get(capabilityKey(node.capabilityId, node.capabilityVersion));
    if (!capability || node.status === "draft" || node.status === "blocked") continue;
    for (const port of capability.inputPorts.filter(item => item.required)) {
      if(node.capabilityId==='storyboard.plan'&&port.id==='brief'&&incomingByPort.has(node.id+':shots'))continue;
      // Image/video adapters accept a local prompt without an upstream text edge.
      if (["image.generate", "video.generate"].includes(node.capabilityId) && port.id === "prompt"
        && port.assetKinds.includes("text") && typeof node.params.prompt === "string" && node.params.prompt.trim()) continue;
      if ((incomingByPort.get(`${node.id}:${port.id}`) ?? 0) === 0) {
        errors.push(`Node ${node.id} is missing required input ${port.id}.`);
      }
    }
  }
  if (hasCycle(project.graph)) errors.push("Execution graph contains a cycle.");
  return { nodesById, edgeIds, incomingByPort, validation: { ok: errors.length === 0, errors: [...new Set(errors)] } };
}

/** Snapshot-scoped preview. Reuse the graph validation and one reachability set
 * while a user drags from a fixed input or output. Never mutate port counts. */
export function connectionPreview(project: VideoProject, capabilities: ReadonlyMap<string, CapabilityDefinition>) {
  const {nodesById, edgeIds, incomingByPort, validation} = inspectGraph(project, capabilities);
  const forward = new Map<string,string[]>(), reverse = new Map<string,string[]>();
  const key = (edge: StudioEdge) => JSON.stringify([edge.sourceNodeId,edge.sourcePortId,edge.targetNodeId,edge.targetPortId]);
  const existing = new Set<string>();
  for (const edge of project.graph.edges) {
    existing.add(key(edge));
    appendTarget(forward, edge.sourceNodeId, edge.targetNodeId);
    appendTarget(reverse, edge.targetNodeId, edge.sourceNodeId);
  }
  let previousTarget: string | undefined, root: string | undefined, backwards = true;
  let reachable = new Set<string>();
  return (edge: StudioEdge) => {
    if (!validation.ok || edgeIds.has(edge.id) || existing.has(key(edge))) return false;
    const errors: string[] = [];
    checkEdge(edge, nodesById, capabilities, incomingByPort, errors, false);
    if (errors.length) return false;
    const {sourceNodeId: source, targetNodeId: target} = edge;
    if (root !== (backwards ? source : target)) {
      backwards = previousTarget !== target;
      root = backwards ? source : target;
      const links = backwards ? reverse : forward;
      reachable = new Set([root]);
      for (const id of reachable) for (const next of links.get(id) ?? []) reachable.add(next);
    }
    previousTarget = target;
    return !reachable.has(backwards ? target : source);
  };
}

export function collectDescendantNodeIds(graph: StudioGraph, rootNodeIds: Iterable<string>): Set<string> {
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    appendTarget(outgoing, edge.sourceNodeId, edge.targetNodeId);
  }
  const roots = new Set(rootNodeIds);
  const descendants = new Set<string>();
  const queue = [...roots];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const source = queue[cursor];
    for (const target of outgoing.get(source) ?? []) {
      if (!roots.has(target) && !descendants.has(target)) {
        descendants.add(target);
        queue.push(target);
      }
    }
  }
  return descendants;
}

export function invalidateNodePath(project: VideoProject, rootNodeIds: Iterable<string>): VideoProject {
  return invalidateDraftPath(cloneVideoProject(project), rootNodeIds);
}

/** @internal Only for an already cloned, private patch draft. */
export function invalidateDraftPath(next: VideoProject, rootNodeIds: Iterable<string>): VideoProject {
  const affected = new Set(rootNodeIds);
  const nodes=new Map(next.graph.nodes.map(n=>[n.id,n]));
  const edges=next.graph.edges.filter(e=>!isRowFrame(e,nodes.get(e.sourceNodeId)));
  for (const id of collectDescendantNodeIds({...next.graph,edges}, affected)) affected.add(id);
  for (const node of next.graph.nodes) {
    if (affected.has(node.id) && ["succeeded", "cached", "queued", "running", "retrying"].includes(node.status)) {
      node.status = "stale";
      delete node.lastSuccessfulHash;
    }
  }
  return next;
}
