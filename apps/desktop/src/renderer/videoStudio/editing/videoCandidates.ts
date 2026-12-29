import { applyProjectPatch, createVideoStudioCapabilityRegistry, type StudioAsset, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { assertIdle, isEditingOutput } from '../../../canvas/editing/inputs';
import { isLocalStudioMediaUri, previewMediaUri } from '../previewMediaUri';
import { editTimelineNode } from './editingNode';
import { finalEditingNode } from './finalEditingNode';
import { appendTimelineAsset, readTimelineMediaDuration } from './timelineInsert';

export function videoCandidates(project: VideoProject, nodeId: string): StudioAsset[] {
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node) return [];
  const outputs = new Set(node.outputAssetIds);
  if (node.capabilityId === 'asset.import' && Array.isArray(node.params.assetIds)) {
    for (const id of node.params.assetIds) if (typeof id === 'string') outputs.add(id);
  }
  return Object.values(project.assetIndex).filter(asset => {
    if (asset.kind !== 'video' || (!outputs.has(asset.id) && asset.provenance.nodeId !== nodeId)) return false;
    if (!asset.uri || isEditingOutput(project, asset)) return false;
    const uri = previewMediaUri(asset);
    const host = /^\/api\/jarvis\/studio-media\/([\w-]+)\/[\w-]+\/[\w-]+\.mp4$/i.exec(uri);
    return /^blob:\S+$/.test(uri) || (host ? host[1] === project.id : isLocalStudioMediaUri(uri) && /^(?:\.\/)?recovered-media\/.*\.mp4$/i.test(uri));
  }).sort((a, b) => Number(outputs.has(b.id)) - Number(outputs.has(a.id)) || b.createdAt.localeCompare(a.createdAt));
}

export function insertionProblem(project: VideoProject, asset: StudioAsset): string {
  if (project.timeline.clips.some(clip => clip.assetId === asset.id)) return '此版本已加入剪辑';
  const tracks = project.timeline.tracks.filter(track => track.kind === 'video');
  if (tracks.length && tracks.every(track => track.locked)) return '画面轨道已锁定，请先解锁。';
  if (asset.durationSeconds !== undefined && (!Number.isFinite(asset.durationSeconds) || asset.durationSeconds <= 0)) return '视频时长无效。';
  return '';
}

export async function insertVideoCandidate(project: VideoProject, nodeId: string, assetId: string, signal = new AbortController().signal): Promise<VideoProject> {
  signal.throwIfAborted();
  assertIdle(project);
  const asset = videoCandidates(project, nodeId).find(item => item.id === assetId);
  if (!asset) throw Error('此节点没有该本地视频，请重新选择。');
  const problem = insertionProblem(project, asset);
  if (problem) throw Error(problem);
  const base = project.headRevision;
  const duration = await readTimelineMediaDuration(previewMediaUri(asset), 'video', signal);
  signal.throwIfAborted();
  const track = project.timeline.tracks.find(item => item.kind === 'video' && !item.locked);
  const operations = appendTimelineAsset(project, assetId, 'video', track?.id ?? '', duration,
    `clip_${crypto.randomUUID()}`, `track_${crypto.randomUUID()}`);
  const revision = `rev_${crypto.randomUUID()}`;
  const editing = finalEditingNode(project);
  if (editing) return editTimelineNode(project, editing.id, operations, base, revision);
  return applyProjectPatch(project, { baseRevision: base, summary: '视频加入剪辑', operations },
    createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: revision, now: new Date().toISOString() }).project;
}
