import {assertResolvedVideoImages,assertReviewedResolvedImages} from './imageReferenceSafety';
import {assertExplicitImageAnchors} from './explicitImageAnchors';
import {hasExplicitFirstFrame} from './frameLinks';
import {assertVisualLocks} from './visualLocks';
import {continuousInput} from './motionWorkflow';
import {shotStart,resolvedShotStart} from './shotContinuationFrame';
import {previousShotImage} from './storyboardModeling';
import { createVideoStudioCapabilityRegistry } from "./capabilityRegistry";
import { connectionPreview, validateStudioGraph } from "./graph";
import { storyboardSource,assertTimedShotCurrent, readTimedShot } from './timedShots';
import type { JsonObject,JsonValue, StudioEdge, StudioNode, VideoProject } from "./model";
import { assetValue, outputsFor } from './nodeOutputs';

const registry = createVideoStudioCapabilityRegistry();

export type CanvasAgentSpec = { id: string; inputs: Record<string, JsonValue[]>; outputs: Record<string, JsonValue[]> };
export type CanvasAgentGraph = { targetId: string; nodes: CanvasAgentSpec[]; edges: StudioEdge[] };

export {hasExplicitFirstFrame} from './frameLinks';

function selectedFirstFrame(project: VideoProject, node: StudioNode, nodes: ReadonlyMap<string, StudioNode>): JsonValue[] | undefined {
  if (!hasExplicitFirstFrame(node)) return undefined;
  const id = node.params.firstFrameAssetId;
  if (typeof id !== 'string') throw new Error('无效的首帧图片标识。');
  if (!id) return [];
  const asset = project.assetIndex[id];
  if (!asset || asset.kind !== 'image') throw new Error('所选首帧图片已不存在，请重新选择。');
  const sourceId = node.params.firstFrameSourceNodeId;
  if (sourceId !== undefined) {
    const source = typeof sourceId === 'string' && sourceId !== node.id ? nodes.get(sourceId) : undefined;
    if (!source || !['succeeded', 'cached'].includes(source.status) || !source.outputAssetIds.includes(id)) throw new Error('所选上游图片已变化或尚未就绪，请重新选择首帧。');
  }
  return [assetValue(project, id)];
}

function unavailableAsset(project:VideoProject,nodes:ReadonlyMap<string,StudioNode>,id:string){
  const origin=project.assetIndex[id]?.provenance;
  const source=origin?.source==='generated'&&origin.nodeId?nodes.get(origin.nodeId):undefined;
  if(!source||!['image.generate','image.edit','video.generate'].includes(source.capabilityId))return false;
  if(!['succeeded','cached'].includes(source.status))return true;
  if(source.outputAssetIds.includes(id))return false;
  // A separately prepared reference can belong to the same current remote
  // result. Node identity alone never establishes that a variant is current.
  return !origin?.providerTaskId||!origin.revisionId||!source.outputAssetIds.some(output=>{
    const current=project.assetIndex[output]?.provenance;
    return current?.nodeId===source.id&&current.revisionId===origin.revisionId&&
      current.providerConnectionId===origin.providerConnectionId&&current.providerTaskId===origin.providerTaskId;
  });
}

export function assertBoundInputsCurrent(project:VideoProject,node:StudioNode,nodes:ReadonlyMap<string,StudioNode>){
  assertExplicitImageAnchors(project,node,nodes);
  if(node.status==='blocked'||node.status==='stale'){
    const capability=registry.get(node.capabilityId,node.capabilityVersion);
    for(const port of capability?.inputPorts??[]){
      if(!port.required||node.inputs[port.id]?.length)continue;
      if(port.id==='prompt'&&node.capabilityId==='image.generate'&&typeof node.params.prompt==='string'&&node.params.prompt.trim())continue;
      if(project.graph.edges.some(e=>e.targetNodeId===node.id&&(e.targetPortId===port.id||
        (node.capabilityId==='storyboard.plan'&&port.id==='brief'&&e.targetPortId==='shots'))))continue;
      throw Error('请先重新连接必需输入 '+port.id+'。');
    }
  }
  for(const [port,bindings] of Object.entries(node.inputs)){
    if(port==='image'&&hasExplicitFirstFrame(node))continue;
    if(bindings.some(binding=>binding.kind==='asset'&&unavailableAsset(project,nodes,binding.assetId)))
      throw Error('引用的上游结果已变化，请重新选择素材。');
  }
}

function directInputsFor(project: VideoProject, node: StudioNode, nodes: ReadonlyMap<string, StudioNode>): Record<string, JsonValue[]> {
  assertExplicitImageAnchors(project,node,nodes);
  const inputs = Object.fromEntries(Object.entries(node.inputs).map(([port, bindings]) => [port, bindings.filter(binding=>binding.kind!=='asset'||!unavailableAsset(project,nodes,binding.assetId))
    .map(binding => binding.kind === 'literal' ? structuredClone(binding.value) : assetValue(project, binding.assetId))]));
  const frame = selectedFirstFrame(project, node, nodes);
  if (frame !== undefined) inputs.image = frame;
  return inputs;
}

export function buildCanvasAgentGraph(project: VideoProject, targetId: string, include?: ReadonlySet<string>): CanvasAgentGraph {
  // Editing/connecting a graph must not require every unrelated draft to be runnable.
  const validation = validateStudioGraph({ ...project, graph: { ...project.graph,
    nodes: project.graph.nodes.map(node => ({ ...node, status: "draft" })) } }, registry.asValidationMap());
  if (!validation.ok) throw new Error(validation.errors.join(" "));
  const nodes = new Map(project.graph.nodes.map(node => [node.id, node]));
  if (!nodes.has(targetId)) throw new Error(`Agent ${targetId} was not found.`);
  // Project edges retain scheduling dependencies; explicit frames replace only actor image messages.
  const edges = project.graph.edges.filter(edge =>
    (!include || include.has(edge.sourceNodeId) && include.has(edge.targetNodeId)) &&
    (edge.targetPortId !== 'image' || !hasExplicitFirstFrame(nodes.get(edge.targetNodeId)!)));
  return { targetId, edges: structuredClone(edges), nodes: project.graph.nodes.filter(node=>!include || include.has(node.id)).map(node => ({
    id: node.id,
    inputs: directInputsFor(project, node, nodes),
    outputs: outputsFor(project, node)
  })) };
}

export function resolveCanvasAgentInputs(project: VideoProject, nodeId: string): Record<string, JsonValue[]> {
  const nodes = new Map(project.graph.nodes.map(item => [item.id, item]));
  const node = nodes.get(nodeId);
  if (!node) throw new Error(`Agent ${nodeId} was not found.`);
  assertVisualLocks(project,node);
  assertBoundInputsCurrent(project,node,nodes);
  const timed = readTimedShot(node);
  const local = timed && assertTimedShotCurrent(project, node);
  if(node.capabilityId==='video.generate' && node.params.storyboardInput && !timed)throw Error('请先按视频模型切分分镜表，不能直接发送整表。');
  const inputs = directInputsFor(project, node, nodes);
  // The image owns the reviewed row prompt; the board receives its output.
  if(timed?.role==='image')inputs.prompt=[{kind:'text',text:local!.prompt}];
  if(node.capabilityId==='video.generate' && node.params.continuousBoardId){
    const {pictures,prompt}=continuousInput(project,node);
    inputs.image=pictures.map(({asset,uses})=>{
      if(!asset)throw Error('请先完成第 '+uses[0].sequence+' 镜画面。');
      return assetValue(project,asset.id);
    });
    inputs.prompt=[{kind:'text',text:prompt}];
    assertReviewedResolvedImages(node,inputs);
    return inputs;
  }
  const start=shotStart(project,node);
  if(start) inputs.image=[assetValue(project,resolvedShotStart(project,node,start).id)];
  const explicitFrame = !!start || hasExplicitFirstFrame(node);
  for (const edge of project.graph.edges.filter(item => item.targetNodeId === nodeId)) {
    // Keep graph dependencies while a user-selected frame supplies this port's content.
    if (explicitFrame && edge.targetPortId === 'image') continue;
    const source = nodes.get(edge.sourceNodeId);
    if (!source) throw new Error("Connected upstream Agent was not found.");
    const values = outputsFor(project, source)[edge.sourcePortId];
    if (!values?.length) throw new Error(`上游 Agent ${edge.sourceNodeId} 的 ${edge.sourcePortId} 尚未就绪，请先完成上游节点。`);
    if (timed?.role === 'video' && edge.targetPortId === 'image' && values.length !== 1) {
      throw Error('分镜视频需要唯一一张首帧，请先核对上游图片结果。');
    }
    // A table link is still a scheduling and readiness dependency. Its payload is
    // the reviewed row, never the complete script or other rows.
    if(node.capabilityId==='model.generate' && edge.targetPortId==='storyboard' && node.params.storyboardScene){
      inputs.storyboard=[{kind:'text',text:String(node.params.sourceRequest ?? '')}];
      continue;
    }
    if(node.capabilityId==='video.generate'&&node.params.scriptEvidence&&edge.targetPortId==='prompt'&&source.params.shotScriptId){
      // Script workflows keep their own reviewed shot prompt and continuity.
      continue;
    }
    if (timed && edge.targetPortId === 'prompt') {
      const board=nodes.get(timed.boardId);
      const expected=timed.role==='image'&&board?.params.shotScriptId?board.params.shotScriptId:timed.boardId;
      if ((timed.role !== 'image' && !timed.direct && !board?.params.shotScriptId) || source.id !== expected) throw Error('分镜视频不接受整表提示词，请在分镜行中编辑运镜。');
      inputs.prompt = [{ kind: 'text', text: local!.prompt }];
      continue;
    }
    (inputs[edge.targetPortId] ??= []).push(...structuredClone(values));
  }
  if(node.capabilityId==='storyboard.plan'&&node.params.shotScriptId){
    storyboardSource(project,node);
    inputs.shots?.sort((a,b)=>Number((a as JsonObject).sequence)-Number((b as JsonObject).sequence));
  }
  if(timed?.role==='image' && timed.sequence>1){
    const previous=previousShotImage(project,node)!;
    const refs=inputs.reference??[];
    inputs.reference=[assetValue(project,previous.id),...refs.filter(v=>!v||typeof v!=='object'||Array.isArray(v)||v.id!==previous.id)];
  }
  assertResolvedVideoImages(node,inputs);
  assertReviewedResolvedImages(node,inputs);
  return inputs;
}

export function canConnectCanvasAgents(project: VideoProject, edge: StudioEdge): boolean {
  if (project.graph.edges.some(item => item.sourceNodeId === edge.sourceNodeId && item.sourcePortId === edge.sourcePortId
    && item.targetNodeId === edge.targetNodeId && item.targetPortId === edge.targetPortId)) return false;
  return validateStudioGraph({ ...project, graph: { ...project.graph,
    nodes: project.graph.nodes.map(node => ({ ...node, status: "draft" })), edges: [...project.graph.edges, edge] } }, registry.asValidationMap()).ok;
}

/** Lazily index the immutable React canvas only when a connection is attempted. */
export function createCanvasConnectionCheck(project: VideoProject) {
  let check: ReturnType<typeof connectionPreview> | undefined;
  return (edge: StudioEdge) => {
    check ??= connectionPreview({...project, graph: {...project.graph,
      nodes: project.graph.nodes.map(node => ({...node, status: "draft"}))}}, registry.asValidationMap());
    return check(edge);
  };
}
