import {
  createVideoStudioCapabilityRegistry,
  type ProjectOperation,
  type ProjectPatchProposal,
  type StudioNode,
  type VideoProject
} from '@jarvis/runtime/videoStudio/browser';
import { finalEditingOperations } from '../editing/finalEditingNode';
import { frameDraftImageUri } from './frameDraftImage';
import { placeNewStudioNode } from './StudioNodePresentation';

const registry = createVideoStudioCapabilityRegistry();
const readyStatuses = new Set<StudioNode['status']>(['succeeded', 'cached']);
const imageCapabilities = new Set(['image.generate', 'image.edit']);

function imageOutputPort(node: StudioNode): string | undefined {
  return registry.get(node.capabilityId, node.capabilityVersion)?.outputPorts.find(port => port.assetKinds.includes('image'))?.id;
}

function videoCapability() {
  const capability = registry.get('video.generate');
  if (!capability) throw Error('视频生成能力不存在。');
  return capability;
}

function videoImageInputPort(): string {
  const port = videoCapability().inputPorts.find(item => item.assetKinds.includes('image'));
  if (!port) throw Error('视频生成能力缺少图片输入端口。');
  return port.id;
}

function titleName(name: string): string {
  const value = name.replace(/\s+/g, ' ').trim();
  return Array.from(value).slice(0, 40).join('');
}

function sourceForAsset(project: VideoProject, assetId: string, requiredSourceNodeId?: string): StudioNode | undefined {
  if (requiredSourceNodeId !== undefined) {
    const source = project.graph.nodes.find(node => node.id === requiredSourceNodeId);
    if (!source || !imageCapabilities.has(source.capabilityId)) throw Error('指定的首帧来源不是图片生成或图片编辑节点。');
    if (!readyStatuses.has(source.status) || !source.outputAssetIds.includes(assetId) || !imageOutputPort(source)) {
      throw Error('指定的首帧来源尚未就绪，或没有输出所选图片。');
    }
    return source;
  }
  const candidates = project.graph.nodes.filter(node =>
    imageCapabilities.has(node.capabilityId) && readyStatuses.has(node.status) && node.outputAssetIds.includes(assetId) && imageOutputPort(node)
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

/** Build independent image-to-video drafts without selecting or invoking a provider model. */
export function buildFrameDrafts(
  project: VideoProject,
  shots: { assetId: string; prompt: string }[],
  createId: (prefix: string) => string,
  source?: { nodeId: string; assetId: string }
): { operations: ProjectPatchProposal['operations']; ids: string[] } {
  if (!shots.length || shots.length > 8) throw Error('首帧视频草稿一次支持 1–8 张图片。');
  if (new Set(shots.map(shot => shot.assetId)).size !== shots.length) throw Error('首帧图片不能重复。');
  if (shots.some(shot => !shot.prompt.trim())) throw Error('每个视频草稿都需要非空提示词。');

  const capability = videoCapability(), targetPortId = videoImageInputPort();
  const operations: ProjectOperation[] = [], ids: string[] = [];
  const stagedNodes = [...project.graph.nodes], stagedEdges = [...project.graph.edges];
  const defaultX = Math.max(0, ...project.graph.nodes.map(node => node.position.x + 430));

  for (const [index, shot] of shots.entries()) {
    const asset = project.assetIndex[shot.assetId];
    if (!asset || asset.kind !== 'image' || !frameDraftImageUri(asset)) throw Error('首帧必须是本项目已有且可预览的可信本地图片素材。');
    const requestedSource = source?.assetId === asset.id ? source.nodeId : undefined;
    const upstream = sourceForAsset(project, asset.id, requestedSource);
    const nodeId = createId('node');
    if (!nodeId || stagedNodes.some(node => node.id === nodeId)) throw Error('视频草稿节点标识无效或重复。');
    const preferred = upstream
      ? { x: upstream.position.x + 430, y: upstream.position.y + index * 460 }
      : { x: defaultX, y: 100 + index * 460 };
    const node: StudioNode = {
      id: nodeId,
      title: `镜头 ${String(index + 1).padStart(2, '0')} · ${titleName(asset.name)}`,
      capabilityId: capability.id,
      capabilityVersion: capability.version,
      position: placeNewStudioNode(preferred, stagedNodes, capability.id),
      inputs: {},
      params: {
        prompt: shot.prompt,
        image_mode: 'first_frame',
        firstFrameAssetId: asset.id,
        ...(upstream ? { firstFrameSourceNodeId: upstream.id } : {})
      },
      approval: 'required',
      status: 'draft',
      outputAssetIds: []
    };
    operations.push({ type: 'addNode', node });
    stagedNodes.push(node);
    ids.push(node.id);

    if (upstream) {
      const sourcePortId = imageOutputPort(upstream)!;
      if (stagedEdges.some(edge => edge.targetNodeId === node.id && edge.targetPortId === targetPortId)) throw Error('视频草稿存在重复图片输入。');
      const edgeId = createId('edge');
      if (!edgeId || stagedEdges.some(edge => edge.id === edgeId)) throw Error('首帧连线标识无效或重复。');
      const edge = { id: edgeId, sourceNodeId: upstream.id, sourcePortId, targetNodeId: node.id, targetPortId };
      operations.push({ type: 'connectPorts', edge });
      stagedEdges.push(edge);
    }
  }

  // Plan the existing editing hub's connections against the new topology.
  // The caller validates and publishes the entire batch in one project patch.
  operations.push(...finalEditingOperations({ ...project, graph: {
    ...project.graph, nodes: stagedNodes, edges: stagedEdges
  } }));
  return { operations, ids };
}
