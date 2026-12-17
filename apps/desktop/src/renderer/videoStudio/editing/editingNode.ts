import { applyProjectPatch, canConnectCanvasAgents, cloneVideoProject, createVideoStudioCapabilityRegistry, invalidateNodePath, parseVideoProject,
  assertTimedShotCurrent, readShotContinuity, readTimedShot,
  type ProjectOperation, type StudioAsset, type StudioNode, type TimedShot, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { appendTimelineAsset, readTimelineMediaDuration } from "./timelineInsert";
import { previewMediaUri } from "../previewMediaUri";

// The dialog also computes connection suggestions and pending counts during render.
function previewShot(node: StudioNode) {
  try { return readTimedShot(node); } catch { return undefined; }
}

const registry = createVideoStudioCapabilityRegistry();
const ready = new Set(["succeeded", "cached"]);
function assertIdle(project: VideoProject) {
  if (project.graph.nodes.some(node => ["running", "queued", "retrying", "paused"].includes(node.status))) throw Error("项目存在活动或待核对任务，暂时不能修改剪辑。");
}
export type EditingInput = { node: StudioNode; assets: StudioAsset[] };
export function isEditingOutput(project: VideoProject, asset: StudioAsset): boolean {
  return project.graph.nodes.some(node=>node.capabilityId==="timeline.compose"&&(node.id===asset.provenance.nodeId||node.outputAssetIds.includes(asset.id)));
}

/** Unfinished inputs do not hide already completed clips. */
export function editingInputs(project: VideoProject, nodeId: string): EditingInput[] {
  const nodes = new Map(project.graph.nodes.map(item => [item.id, item]));
  const editors = project.graph.nodes.filter(item => item.capabilityId === 'timeline.compose');
  const exports = new Set(editors.flatMap(item => item.outputAssetIds));
  return project.graph.edges.filter(edge => edge.targetNodeId === nodeId && edge.targetPortId === "media").flatMap(edge => {
    const node = nodes.get(edge.sourceNodeId);
    if (!node) return [];
    const kinds = registry.get(node.capabilityId, node.capabilityVersion)?.outputPorts.find(port => port.id === edge.sourcePortId)?.assetKinds ?? [];
    return [{ node, assets: ready.has(node.status) ? node.outputAssetIds.flatMap(id => {
      const asset = project.assetIndex[id];
      return asset?.uri && ["video", "audio", "image"].includes(asset.kind) && kinds.includes(asset.kind)
        && !exports.has(asset.id) && nodes.get(asset.provenance.nodeId ?? '')?.capabilityId !== 'timeline.compose' ? [asset] : [];
    }) : [] }];
  });
}

export function connectMediaToEditing(project: VideoProject, nodeId: string): ProjectOperation[] {
  if (project.graph.nodes.find(node => node.id === nodeId)?.capabilityId !== "timeline.compose") throw Error("剪辑节点不存在。");
  const next = cloneVideoProject(project), operations: ProjectOperation[] = [];
  for (const node of next.graph.nodes) {
    if (node.id === nodeId || ["timeline.compose", "preview.local", "render.remote"].includes(node.capabilityId) || previewShot(node)?.role === "image") continue;
    const mediaKinds = ['video', 'audio', 'image'];
    // The editor's own exported movies must never feed back into its inputs.
    const usableAssets=node.outputAssetIds.map(id=>next.assetIndex[id]).filter(asset=>asset&&mediaKinds.includes(asset.kind)&&!isEditingOutput(next,asset));
    const mediaSource=['video.generate','image.generate','audio.tts','audio.music','blender.video','blender.render'].includes(node.capabilityId);
    if (!mediaSource && !usableAssets.length) continue;
    const port = registry.get(node.capabilityId, node.capabilityVersion)?.outputPorts.find(output => output.assetKinds.some(kind=>mediaKinds.includes(kind)) && (mediaSource || usableAssets.some(asset=>output.assetKinds.includes(asset.kind))));
    if (!port) continue;
    const edge = { id: `edit_edge_${crypto.randomUUID()}`, sourceNodeId: node.id, sourcePortId: port.id, targetNodeId: nodeId, targetPortId: "media" };
    if (!canConnectCanvasAgents(next, edge)) continue;
    operations.push({ type: "connectPorts", edge }); next.graph.edges.push(edge);
  }
  return operations;
}

// Compatibility name for callers from the original video-only editor.
export const connectVideosToEditing = connectMediaToEditing;

// Treat each board as a single block where its first input appeared.
function orderBoards(assets: StudioAsset[], timed: Map<string, TimedShot>) {
  const groups = new Map<string, StudioAsset[]>();
  const blocks: StudioAsset[][] = [];
  for (const asset of assets) {
    const shot = timed.get(asset.id);
    if (!shot) { blocks.push([asset]); continue; }
    let group = groups.get(shot.boardId);
    if (!group) {
      group = [];
      groups.set(shot.boardId, group);
      blocks.push(group);
    }
    group.push(asset);
  }
  for (const group of groups.values()) group.sort((a, b) => timed.get(a.id)!.order - timed.get(b.id)!.order);
  return blocks.flat();
}

export function pendingEditingAssets(project: VideoProject, nodeId: string): StudioAsset[] {
  const used = new Set(project.timeline.clips.map(clip => clip.assetId));
  const sourceByAsset = new Map<string, StudioNode>();
  const timed = new Map<string, TimedShot>();
  const assets: StudioAsset[] = [];
  for (const input of editingInputs(project, nodeId)) {
    const shot = previewShot(input.node);
    if (shot?.role === 'image') continue;
    for (const asset of input.assets) {
      sourceByAsset.set(asset.id, input.node);
      if (used.has(asset.id)) continue;
      if (shot) timed.set(asset.id, shot);
      used.add(asset.id);
      assets.push(asset);
    }
  }
  if (timed.size) return orderBoards(assets, timed);
  return assets.map((asset, index) => ({ asset, index, shot: readShotContinuity(sourceByAsset.get(asset.id)!)?.sequence }))
    .sort((left, right) => (left.shot === undefined || right.shot === undefined ? left.index - right.index : left.shot - right.shot || left.index - right.index))
    .map(item => item.asset);
}

function validateBoards(project: VideoProject, inputs: EditingInput[], assetIds: string[]) {
  const requested = new Set(assetIds), used = new Set(project.timeline.clips.map(clip => clip.assetId));
  const connected = new Map(inputs.map(input => [input.node.id, input]));
  const boards = new Map<string, { node: StudioNode; shot: TimedShot }[]>();
  const timed = new Map<string, TimedShot>();
  for (const { node, assets } of inputs) {
    const shot = readTimedShot(node);
    if (shot?.role === 'video' && assets.some(asset => requested.has(asset.id))) boards.set(shot.boardId, []);
  }
  if (!boards.size) return timed;
  // A missing edge must not silently shorten a board or hide a second candidate.
  for (const node of project.graph.nodes) {
    const shot = previewShot(node);
    if (shot?.role === 'video') boards.get(shot.boardId)?.push({ node, shot });
  }
  const usedSources = new Set(project.timeline.clips.map(clip => project.assetIndex[clip.assetId]?.provenance.nodeId));
  for (const segments of boards.values()) {
    segments.sort((a, b) => a.shot.order - b.shot.order);
    const total = segments[0].shot.total;
    let endMs = 0;
    for (const [index, { node, shot }] of segments.entries()) {
      const label = `分镜 ${shot.sequence} 第 ${shot.part} 段`;
      if (shot.order === segments[index + 1]?.shot.order) throw Error(`${label} 顺序重复，请检查分镜节点。`);
      if (shot.order !== index + 1 || shot.total !== total) throw Error(`${label} 缺段或段数不一致。`);
      if (Math.round(shot.start * 1000) !== endMs) throw Error(`${label} 时间不连续，请检查分镜表。`);
      endMs += Math.round(shot.duration * 1000);
      const input = connected.get(node.id);
      if (!input) throw Error(`${label} 未连接到剪辑，请汇入全部分镜视频。`);
      const videos = input.assets.filter(asset => asset.kind === 'video');
      if (!videos.length) throw Error(`${label} 缺少就绪视频。`);
      if (videos.length > 1) throw Error(`${label} 有多个候选视频，请只保留一个。`);
      const id = videos[0].id;
      if (used.has(id) || usedSources.has(node.id)) throw Error(`${label} 已加入时间线，不能部分或重复编排。`);
      if (!requested.has(id)) throw Error(`${label} 未选中，必须完整编排分镜表。`);
      if (timed.has(id) || assetIds.indexOf(id) !== assetIds.lastIndexOf(id)) throw Error(`${label} 视频重复。`);
      timed.set(id, shot);
    }
    if (segments.length !== total) throw Error(`分镜表缺段，需要 ${total} 段视频，当前 ${segments.length} 段。`);
    for (const { node } of segments) assertTimedShotCurrent(project, node);
  }
  return timed;
}

/** Resolve every duration first, then build one atomic, undoable append. */
export async function appendEditingInputs(project: VideoProject, nodeId: string, assetIds: string[], signal: AbortSignal,
  readDuration = readTimelineMediaDuration): Promise<ProjectOperation[]> {
  const inputs = editingInputs(project, nodeId);
  const timed = validateBoards(project, inputs, assetIds);
  const available = new Map(pendingEditingAssets(project, nodeId).map(asset => [asset.id, asset]));
  const selected = [...new Set(assetIds)].map(id => { const asset = available.get(id); if (!asset) throw Error("输入素材或时间线已变化，请重新汇入。"); return asset; });
  const sourceByAsset = new Map(inputs.flatMap(input => input.assets.map(asset => [asset.id, input.node] as const)));
  const assets = timed.size ? orderBoards(selected, timed) : selected.sort((left, right) => {
    const leftShot = readShotContinuity(sourceByAsset.get(left.id)!)?.sequence;
    const rightShot = readShotContinuity(sourceByAsset.get(right.id)!)?.sequence;
    if (leftShot === undefined || rightShot === undefined) return 0;
    return leftShot - rightShot;
  });
  async function duration(asset: StudioAsset) {
    const shot = timed.get(asset.id);
    if (shot) {
      const actual = await readDuration(previewMediaUri(asset.uri), 'video', signal);
      if (!Number.isFinite(actual) || actual < shot.duration || (asset.durationSeconds ?? Infinity) < shot.duration) {
        throw Error(`分镜 ${shot.sequence} 第 ${shot.part} 段视频时长不足，需要 ${shot.duration} 秒。`);
      }
      return shot.duration;
    }
    if (asset.kind === "image") return 3;
    if (asset.durationSeconds !== undefined) {
      if (!Number.isFinite(asset.durationSeconds) || asset.durationSeconds <= 0) throw Error(`「${asset.name}」缺少有效时长。`);
      return asset.durationSeconds;
    }
    return readDuration(previewMediaUri(asset.uri), asset.kind as "video" | "audio", signal);
  }
  const durations: number[] = [];
  for (let i = 0; i < assets.length; i += 6) {
    signal.throwIfAborted();
    durations.push(...await Promise.all(assets.slice(i, i + 6).map(duration)));
  }
  signal.throwIfAborted();
  const next = cloneVideoProject(project), operations: ProjectOperation[] = [];
  for (const [index, asset] of assets.entries()) {
    const source = inputs.find(input => input.assets.some(item => item.id === asset.id))!.node;
    const kind = asset.kind === "audio" ? source.capabilityId === "audio.music" ? "music" : "voice" : "video";
    const track = next.timeline.tracks.find(item => item.kind === kind && !item.locked);
    const added = appendTimelineAsset(next, asset.id, kind, track?.id ?? "", durations[index], `clip_${crypto.randomUUID()}`, `track_${crypto.randomUUID()}`);
    if (timed.has(asset.id)) {
      const videoTracks = new Set(next.timeline.tracks.filter(item => item.kind === 'video').map(item => item.id));
      const end = next.timeline.clips.filter(clip => videoTracks.has(clip.trackId)).reduce((tail, clip) =>
        Math.max(tail, clip.startSeconds + (clip.sourceOutSeconds - clip.sourceInSeconds)), 0);
      for (const op of added) if (op.type === 'addClip') op.clip.startSeconds = end;
    }
    operations.push(...added);
    // Only stage new items to locate the next insertion. Validate the full patch once, not a copy of the entire graph for every shot.
    for (const op of added) {
      if (op.type === 'addTrack') next.timeline.tracks.push(op.track);
      else if (op.type === 'addClip') next.timeline.clips.push(op.clip);
    }
  }
  if (operations.length) applyProjectPatch(project, { baseRevision: project.headRevision, operations }, registry.asValidationMap(),
    { revisionId: `editing_check_${crypto.randomUUID()}`, now: project.updatedAt });
  return operations;
}

export function editTimelineNode(project: VideoProject, nodeId: string, operations: ProjectOperation[], baseRevision: string, revision: string): VideoProject {
  assertIdle(project);
  if (project.graph.nodes.find(item => item.id === nodeId)?.capabilityId !== "timeline.compose") throw Error("剪辑节点已变化。");
  // Historical editing nodes share this project's one timeline and exported versions.
  const ids = project.graph.nodes.filter(item => item.capabilityId === "timeline.compose").map(item => item.id);
  const invalidated = invalidateNodePath(project, ids);
  return applyProjectPatch(invalidated, { baseRevision, operations, summary: "节点内时间线剪辑" }, registry.asValidationMap(), { revisionId: revision, now: new Date().toISOString() }).project;
}

export function attachEditingExport(project: VideoProject, nodeId: string, asset: StudioAsset, revision: string): VideoProject {
  assertIdle(project);
  const next = invalidateNodePath(project, [nodeId]), node = next.graph.nodes.find(item => item.id === nodeId);
  if (node?.capabilityId !== "timeline.compose" || asset.kind !== "video" || asset.provenance.nodeId !== nodeId) throw Error("剪辑成片与节点不匹配。");
  next.assetIndex[asset.id] = asset; node.outputAssetIds = [asset.id]; node.status = "succeeded"; node.approval = "approved";
  next.headRevision = revision; next.updatedAt = asset.createdAt;
  return parseVideoProject(next);
}
