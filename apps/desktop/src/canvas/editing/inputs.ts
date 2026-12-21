import { canConnectCanvasAgents, cloneVideoProject, createVideoStudioCapabilityRegistry, readShotContinuity, readTimedShot,
  type ProjectOperation, type StudioAsset, type StudioNode, type TimedShot, type VideoProject } from "@jarvis/runtime/videoStudio/browser";

// The dialog also computes connection suggestions and pending counts during render.
export function previewShot(node: StudioNode) {
  try { return readTimedShot(node); } catch { return undefined; }
}

const registry = createVideoStudioCapabilityRegistry();
const ready = new Set(["succeeded", "cached"]);
export function assertIdle(project: VideoProject) {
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

export function connectMediaToEditing(project: VideoProject, nodeId: string, selected?: ReadonlySet<string>): ProjectOperation[] {
  if (project.graph.nodes.find(node => node.id === nodeId)?.capabilityId !== "timeline.compose") throw Error("剪辑节点不存在。");
  const next = cloneVideoProject(project), operations: ProjectOperation[] = [];
  for (const node of next.graph.nodes) {
    if (selected && !selected.has(node.id)) continue;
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
export function orderBoards(assets: StudioAsset[], timed: Map<string, TimedShot>) {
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
