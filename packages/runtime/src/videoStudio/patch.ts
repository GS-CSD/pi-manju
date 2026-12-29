import {assertVisualLocks} from './visualLocks';
import {applyImageInputReview,preserveImageAnchorGuards,type ImageInputReview} from './imageInputReview';
import {anchoredSourceChanged,imageSourceVersion,unresolvedAnchorConflict} from './imageReferenceSafety';
import {explicitImageAnchorIds} from './explicitImageAnchors';
import {portraitInstruction} from './scriptCast';
import {editShotText,syncShotRows} from './shotHierarchy';
import {parseShotTable} from './shotTable';
import {hasExplicitFirstFrame,isRowFrame} from './frameLinks';
import {
  VIDEO_PROJECT_REVISION_SCHEMA_VERSION,
  cloneVideoProject,
  type CapabilityDefinition,
  type JsonObject,
  type ProviderBinding,
  type StudioAsset,
  type StudioEdge,
  type StudioInputBinding,
  type StudioNode,
  type StudioPosition,
  type TimelineClip,
  type TimelineTrack,
  type TimelineTransition,
  type VideoProject,
  type VideoProjectBrief,
  type VideoProjectRevision
} from "./model";
import { capabilityKey,invalidateDraftPath as invalidateNodePath, validateStudioGraph } from "./graph";
import { readTimedShot, storyboardEditRoots } from './timedShots';
import { parseVideoProject, parseVideoProjectRevision } from "./schema";
import { validateStudioTimeline } from "./timeline";
import { linkedDissolveTail, timelineClipEnd } from "./dissolve";

export type ProjectOperation =
  | { type: "setBrief"; sourceRequest: string; brief: VideoProjectBrief }
  | { type: "addNode"; node: StudioNode }
  | { type: "removeNode"; nodeId: string }
  | { type: "moveNode"; nodeId: string; position: StudioPosition }
  | { type: "setNodeParams"; nodeId: string; params: JsonObject }
  | ({ type: "reviewImageInputs"; nodeId: string } & ImageInputReview)
  | { type: "setNodeInput"; nodeId: string; portId: string; bindings: StudioInputBinding[] }
  | { type: "bindProvider"; nodeId: string; binding?: ProviderBinding }
  | { type: "connectPorts"; edge: StudioEdge }
  | { type: "disconnectPorts"; edgeId: string }
  | { type: "upsertAsset"; asset: StudioAsset }
  | { type: "selectAssetCandidate"; candidateGroupId: string; assetId: string }
  | { type: "addTrack"; track: TimelineTrack }
  | { type: "setTrackState"; trackId: string; state: Partial<Pick<TimelineTrack, "muted" | "solo" | "locked">> }
  | { type: "reorderTracks"; trackIds: string[] }
  | { type: "removeTrack"; trackId: string }
  | { type: "addClip"; clip: TimelineClip }
  | { type: "moveClip"; clipId: string; trackId: string; startSeconds: number }
  | { type: "trimClip"; clipId: string; sourceInSeconds: number; sourceOutSeconds: number }
  | { type: "removeClip"; clipId: string }
  | { type: "setTransition"; clipId: string; transition?: TimelineTransition }
  | { type: "setCaption"; clipId: string; captionText: string }
  | { type: "setClipTransform"; clipId: string; transform?: TimelineClip["visualTransform"] }
  | { type: "setClipMotion"; clipId: string; motion?: TimelineClip["visualMotion"] }
  | { type: "setClipVisualFades"; clipId: string; fadeInSeconds: number; fadeOutSeconds: number }
  | { type: "setClipDissolve"; clipId: string; nextClipId?: string; durationSeconds: number; moveLinkedTail?: boolean }
  | { type: "setRenderSettings"; settings: Partial<VideoProject["renderSettings"]> };

export type ProjectPatchProposal = {
  baseRevision: string;
  operations: ProjectOperation[];
  summary?: string;
  affectedNodeIds?: string[];
  missingInputs?: string[];
  estimatedCallCount?: number;
  estimatedCostCents?: number;
};
export type ApplyProjectPatchOptions = { revisionId: string; now: string };
export type ApplyProjectPatchResult = { project: VideoProject; revision: VideoProjectRevision<ProjectOperation> };

function nodeById(project: VideoProject, nodeId: string): StudioNode {
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error(`Video project node ${nodeId} was not found.`);
  return node;
}

function clipById(project: VideoProject, clipId: string): TimelineClip {
  const clip = project.timeline.clips.find(item => item.id === clipId);
  if (!clip) throw new Error(`Timeline clip ${clipId} was not found.`);
  editableTrack(project, clip.trackId);
  return clip;
}

function trackById(project: VideoProject, trackId: string): TimelineTrack {
  const track = project.timeline.tracks.find(item => item.id === trackId);
  if (!track) throw new Error(`Timeline track ${trackId} was not found.`);
  return track;
}

function editableTrack(project: VideoProject, trackId: string): TimelineTrack {
  const track = trackById(project, trackId);
  if (track.locked) throw new Error(`轨道「${track.title}」已锁定，请先解锁。`);
  return track;
}

function directlyBoundNodeIds(project: VideoProject, assetIds: Set<string>): string[] {
  return project.graph.nodes
    .filter(node =>
      Object.values(node.inputs).some(bindings =>
        bindings.some(binding => binding.kind === "asset" && assetIds.has(binding.assetId))
      )
    )
    .map(node => node.id);
}

function applyOperation(project: VideoProject, operation: ProjectOperation): VideoProject {
  switch (operation.type) {
    case "setBrief":
      project.brief = structuredClone(operation.brief);
      return project;
    case "addNode":
      project.graph.nodes.push(structuredClone(operation.node));
      if (operation.node.capabilityId === "timeline.compose") delete project.graph.autoEditingHubDismissed;
      return project;
    case "removeNode": {
      const removed=nodeById(project, operation.nodeId);
      const downstreamRoots = project.graph.edges
        .filter(edge => edge.sourceNodeId === operation.nodeId && !isRowFrame(edge,removed))
        .map(edge => edge.targetNodeId);
      project.graph.nodes = project.graph.nodes.filter(node => node.id !== operation.nodeId);
      project.graph.edges = project.graph.edges.filter(
        edge => edge.sourceNodeId !== operation.nodeId && edge.targetNodeId !== operation.nodeId
      );
      return invalidateNodePath(project, downstreamRoots);
    }
    case "moveNode":
      nodeById(project, operation.nodeId).position = { ...operation.position };
      return project;
    case "setNodeParams": {
      const node = nodeById(project, operation.nodeId);
      const params = structuredClone(operation.params);
      if(JSON.stringify(node.params)===JSON.stringify(params))return project;
      if(node.capabilityId==='asset.import'&&Array.isArray(params.assetIds)){
        const ids=params.assetIds;
        if(!ids.every((id):id is string=>typeof id==='string'&&Object.hasOwn(project.assetIndex,id)))
          throw Error('导入节点引用了不存在的素材。');
        node.params=params;
        if(JSON.stringify(node.outputAssetIds)===JSON.stringify(ids))return project;
        node.outputAssetIds=[...ids];
        node.status=ids.length?'succeeded':'draft';
        delete node.lastSuccessfulHash;
        return invalidateNodePath(project,[node.id],true);
      }
      if(node.capabilityId==='storyboard.text'&&typeof node.params.boardId==='string'&&typeof params.prompt==='string'){
        const board=nodeById(project,node.params.boardId);
        if(board.params.shotScriptId)return applyOperation(project,{type:'setNodeParams',nodeId:board.id,
          params:{...board.params,prompt:editShotText(board,node,params.prompt)}});
      }
      // Retire the old auto-copied description on first edit, leaving
      // manually authored portrait instructions untouched.
      if(node.capabilityId==='character.design' && node.params.characterRole!==params.characterRole){
        for(const image of project.graph.nodes){
          if(image.capabilityId==='image.generate' && image.params.portraitOf===node.id &&
            image.params.prompt===portraitInstruction+node.params.characterRole)image.params.prompt=portraitInstruction;
        }
      }
      let roots = [node.id];
      // Membership changes are accompanied by explicit graph edits. They do
      // not change the actor's visual prompt or invalidate its portrait.
      if(node.capabilityId==='character.design' && node.params.castBoardId && Array.isArray(params.characterShots) &&
          JSON.stringify({...node.params,characterShots:params.characterShots})===JSON.stringify(params))roots=[];
      if (node.capabilityId==='storyboard.plan' && params.shotModelImages &&
          JSON.stringify({...node.params,shotModelImages:params.shotModelImages})===JSON.stringify(params)) {
        // Revalidate only affected modeling targets and videos that use the override.
        roots=project.graph.edges.filter(e=>e.sourceNodeId===node.id && e.targetPortId==='storyboard' &&
          project.graph.nodes.some(n=>n.id===e.targetNodeId && n.capabilityId==='model.generate')).map(e=>e.targetNodeId);
        const before=node.params.shotModelImages,after=params.shotModelImages;
        for(const video of project.graph.nodes){
          if(video.params.continuousBoardId===node.id)roots.push(video.id);
          if(video.capabilityId!=='video.generate'||!video.params.chainFromTail)continue;
          const shot=readTimedShot(video);
          if(shot?.boardId!==node.id||shot.part!==1)continue;
          const key=String(shot.sequence);
          const oldRef=before && typeof before==='object' && !Array.isArray(before)?before[key]:undefined;
          const newRef=after && typeof after==='object' && !Array.isArray(after)?after[key]:undefined;
          if(JSON.stringify(oldRef)!==JSON.stringify(newRef))roots.push(video.id);
        }
      } else if (node.capabilityId === 'storyboard.plan' && !node.providerBinding && ['stale','failed','cancelled'].includes(node.status) &&
          typeof params.prompt === 'string' && node.params.prompt !== params.prompt) {
        // An explicit manual edit after unbinding replaces only the active artifact. Historical assets/jobs remain stored.
        node.status = 'draft';
        node.outputAssetIds = [];
        delete node.jobId;
        delete node.lastSuccessfulHash;
      } else if (node.capabilityId === 'storyboard.plan' && node.status === 'draft' && !node.providerBinding && typeof params.prompt === 'string' &&
          JSON.stringify({...node.params, prompt:params.prompt}) === JSON.stringify(params)) {
        roots = storyboardEditRoots(project, node, params.prompt);
      } else if (node.params.timedShot && params.timedShot) {
        // Updating only absolute placement/counts does not change the provider input.
        const old = readTimedShot(node)!, next = readTimedShot({...node, params})!;
        if (old.boardId === next.boardId && old.sequence === next.sequence && old.part === next.part && old.basis === next.basis &&
            old.request === next.request && (old.role === 'image' || old.duration === next.duration) &&
            JSON.stringify({...node.params, timedShot:params.timedShot}) === JSON.stringify(params)) roots = [];
      }
      if(node.capabilityId==='storyboard.plan'&&params.shotScriptId&&params.prompt!==node.params.prompt){
        const table=parseShotTable(String(params.prompt));
        if(!table)throw Error('请保留分镜表的六列结构。');
        syncShotRows(project,node,table);
      }
      node.params = params;
      return roots.length ? invalidateNodePath(project, roots) : project;
    }
    case 'reviewImageInputs':
      applyImageInputReview(project,nodeById(project,operation.nodeId),operation);
      return invalidateNodePath(project,[operation.nodeId]);
    case "setNodeInput":
      if(JSON.stringify(nodeById(project,operation.nodeId).inputs[operation.portId]??[])===JSON.stringify(operation.bindings))return project;
      nodeById(project, operation.nodeId).inputs[operation.portId] = structuredClone(operation.bindings);
      return invalidateNodePath(project, [operation.nodeId]);
    case "bindProvider": {
      const node = nodeById(project, operation.nodeId);
      if(operation.binding&&['storyboard.shot','storyboard.text'].includes(node.capabilityId))
        throw Error('分镜子节点和本镜文本在本地合并，无需绑定模型。');
      if (operation.binding) node.providerBinding = { ...operation.binding };
      else delete node.providerBinding;
      return invalidateNodePath(project, [operation.nodeId]);
    }
    case "connectPorts":
      project.graph.edges.push({ ...operation.edge });
      if(isRowFrame(operation.edge,project.graph.nodes.find(n=>n.id===operation.edge.sourceNodeId)))return project;
      if(operation.edge.targetPortId==='image'&&project.graph.nodes.some(n=>n.id===operation.edge.targetNodeId&&hasExplicitFirstFrame(n)))return project;
      return invalidateNodePath(project, [operation.edge.targetNodeId]);
    case "disconnectPorts": {
      const edge = project.graph.edges.find(item => item.id === operation.edgeId);
      if (!edge) throw new Error(`Video project edge ${operation.edgeId} was not found.`);
      project.graph.edges = project.graph.edges.filter(item => item.id !== operation.edgeId);
      if(isRowFrame(edge,project.graph.nodes.find(n=>n.id===edge.sourceNodeId)))return project;
      const target=nodeById(project,edge.targetNodeId);
      if(edge.targetPortId==='image'&&Array.isArray(target.params.imageAnchors))target.params.imageAnchors=target.params.imageAnchors.filter(r=>!r||typeof r!=='object'||Array.isArray(r)||r.edgeId!==edge.id);
      if(edge.targetPortId==='image'&&hasExplicitFirstFrame(target)){
        if(target.params.firstFrameSourceNodeId!==edge.sourceNodeId)return project;
        delete target.params.firstFrameSourceNodeId;
        delete target.params.firstFrameAssetId;
      }
      return invalidateNodePath(project, [edge.targetNodeId]);
    }
    case "upsertAsset": {
      const asset=operation.asset,prior=project.assetIndex[asset.id];
      if(prior&&imageSourceVersion(prior)!==imageSourceVersion(asset))for(const node of project.graph.nodes)anchoredSourceChanged(node,asset.id);
      project.assetIndex[asset.id]=structuredClone(asset);
      const payload=(value:StudioAsset)=>[value.kind,value.uri,value.localVideoUri,value.checksum,value.text,
        value.mimeType,value.width,value.height,value.durationSeconds];
      if(!prior||JSON.stringify(payload(prior))===JSON.stringify(payload(asset)))return project;
      const owners=project.graph.nodes.filter(node=>node.outputAssetIds.includes(asset.id));
      if(owners.length)invalidateNodePath(project,owners.map(node=>node.id),true);
      const affected=directlyBoundNodeIds(project,new Set([asset.id]));
      for(const node of project.graph.nodes)if(node.params.firstFrameAssetId===asset.id)affected.push(node.id);
      return invalidateNodePath(project,affected);
    }
    case "selectAssetCandidate": {
      const candidates = Object.values(project.assetIndex).filter(
        asset => asset.candidateGroupId === operation.candidateGroupId
      );
      const selected = candidates.find(asset => asset.id === operation.assetId);
      if (!selected) {
        throw new Error(`Asset ${operation.assetId} is not in candidate group ${operation.candidateGroupId}.`);
      }
      const previouslySelectedIds = new Set(candidates.filter(asset => asset.selected).map(asset => asset.id));
      for (const candidate of candidates) candidate.selected = candidate.id === operation.assetId;
      const affected = new Set<string>();
      for (const node of project.graph.nodes) {
        const pinned=explicitImageAnchorIds(node);
        for (const [port,bindings] of Object.entries(node.inputs)) {
          for (const binding of bindings) {
            if (binding.kind === "asset" && previouslySelectedIds.has(binding.assetId) && !(port==='image'&&pinned.has(binding.assetId))) {
              binding.assetId = operation.assetId;
              affected.add(node.id);
            }
          }
        }
      }
      return invalidateNodePath(project, affected);
    }
    case "addTrack":
      project.timeline.tracks.push({ ...operation.track });
      return project;
    case "setTrackState": {
      const track = trackById(project, operation.trackId);
      if (track.kind === "caption" && (operation.state.muted || operation.state.solo)) throw new Error("字幕轨道不支持声音静音或独奏。");
      Object.assign(track, operation.state);
      return project;
    }
    case "reorderTracks": {
      const tracks = project.timeline.tracks;
      if (operation.trackIds.length !== tracks.length || new Set(operation.trackIds).size !== tracks.length) throw new Error("轨道排序必须包含每个轨道且不能重复。");
      const ordered = operation.trackIds.map(id => trackById(project, id));
      if (tracks.some((track, index) => track.locked && ordered[index].id !== track.id)) throw new Error("锁定轨道不能改变位置，请先解锁。");
      project.timeline.tracks = ordered;
      return project;
    }
    case "removeTrack":
      editableTrack(project, operation.trackId);
      project.timeline.clips = project.timeline.clips.filter(clip => clip.trackId !== operation.trackId);
      project.timeline.tracks = project.timeline.tracks.filter(track => track.id !== operation.trackId);
      return project;
    case "addClip":
      editableTrack(project, operation.clip.trackId);
      project.timeline.clips.push(structuredClone(operation.clip));
      return project;
    case "moveClip": {
      const clip = clipById(project, operation.clipId);
      editableTrack(project, operation.trackId);
      clip.trackId = operation.trackId;
      clip.startSeconds = operation.startSeconds;
      return project;
    }
    case "trimClip": {
      const clip = clipById(project, operation.clipId);
      clip.sourceInSeconds = operation.sourceInSeconds;
      clip.sourceOutSeconds = operation.sourceOutSeconds;
      return project;
    }
    case "removeClip":
      clipById(project, operation.clipId);
      project.timeline.clips = project.timeline.clips.filter(clip => clip.id !== operation.clipId);
      return project;
    case "setTransition": {
      const clip = clipById(project, operation.clipId);
      if (operation.transition) clip.transition = { ...operation.transition };
      else delete clip.transition;
      return project;
    }
    case "setClipDissolve": {
      const clip = clipById(project, operation.clipId);
      if (!Number.isFinite(operation.durationSeconds) || operation.durationSeconds < 0) throw new Error("请输入有效的叠化秒数。");
      const old = clip.dissolveTo;
      const moveTarget = (nextId: string, start: number) => {
        const tail = linkedDissolveTail(project.timeline.clips, nextId);
        if (tail.some(item => item.id === clip.id)) throw new Error("叠化关联存在循环。");
        const delta = start - tail[0].startSeconds;
        if (tail.length > 1 && Math.abs(delta) > 1e-7 && !operation.moveLinkedTail) throw new Error("此操作会移动后续已连接镜头，请确认移动后续关联片段。");
        for (const item of tail) clipById(project, item.id).startSeconds += delta;
      };
      if (operation.durationSeconds === 0) {
        if (old) { moveTarget(old.nextClipId, timelineClipEnd(clip)); delete clip.dissolveTo; }
        return project;
      }
      if (!operation.nextClipId || (old && old.nextClipId !== operation.nextClipId)) throw new Error("请先移除原叠化，再选择新的后继片段。");
      const next = clipById(project, operation.nextClipId);
      if (!old && Math.abs(next.startSeconds - timelineClipEnd(clip)) > 1e-7) throw new Error("请先让两个片段首尾相接，再应用叠化。");
      moveTarget(next.id, timelineClipEnd(clip) - operation.durationSeconds);
      clip.dissolveTo = { nextClipId: next.id, durationSeconds: operation.durationSeconds };
      return project;
    }
    case "setClipMotion": {
      const clip = clipById(project, operation.clipId);
      if (!["image", "video"].includes(project.assetIndex[clip.assetId]?.kind)) throw new Error("镜头运动仅支持图片和视频片段。");
      if (operation.motion) clip.visualMotion = structuredClone(operation.motion);
      else delete clip.visualMotion;
      return project;
    }
    case "setClipTransform": {
      const clip = clipById(project, operation.clipId);
      if (!["image", "video"].includes(project.assetIndex[clip.assetId]?.kind)) throw new Error("画面变换仅支持图片和视频片段。");
      if (operation.transform) clip.visualTransform = structuredClone(operation.transform);
      else delete clip.visualTransform;
      return project;
    }
    case "setClipVisualFades": {
      const clip = clipById(project, operation.clipId);
      if (!["image", "video"].includes(project.assetIndex[clip.assetId]?.kind)) throw new Error("画面淡入淡出仅支持图片和视频片段。");
      if (operation.fadeInSeconds === 0) delete clip.visualFadeInSeconds;
      else clip.visualFadeInSeconds = operation.fadeInSeconds;
      if (operation.fadeOutSeconds === 0) delete clip.visualFadeOutSeconds;
      else clip.visualFadeOutSeconds = operation.fadeOutSeconds;
      return project;
    }
    case "setCaption":
      clipById(project, operation.clipId).captionText = operation.captionText;
      return project;
    case "setRenderSettings":
      project.renderSettings = { ...project.renderSettings, ...operation.settings };
      if (operation.settings.fps !== undefined) project.timeline.fps = operation.settings.fps;
      return project;
  }
}

export function applyProjectPatch(
  project: VideoProject,
  proposal: ProjectPatchProposal,
  capabilities: ReadonlyMap<string, CapabilityDefinition>,
  options: ApplyProjectPatchOptions
): ApplyProjectPatchResult {
  if (proposal.baseRevision !== project.headRevision) {
    throw new Error(`Patch base revision ${proposal.baseRevision} does not match project head ${project.headRevision}.`);
  }
  if (!options.revisionId.trim()) throw new Error("Video project patch requires revisionId.");
  if (options.revisionId === project.headRevision) {
    throw new Error(`Patch revision id ${options.revisionId} must differ from project head ${project.headRevision}.`);
  }

  let next = cloneVideoProject(project);
  let guarded=cloneVideoProject(project);
  for (const operation of proposal.operations) {
    if(operation.type==='reviewImageInputs')preserveImageAnchorGuards(guarded,next);
    const cut=operation.type==='disconnectPorts'?next.graph.edges.find(edge=>edge.id===operation.edgeId):undefined;
    next = applyOperation(next, operation);
    if(operation.type==='reviewImageInputs')guarded=cloneVideoProject(next);
    // Only a deliberately detached required input may become incomplete.
    // Preserve validation errors for unrelated edits on malformed projects.
    if(cut){
      const target=nodeById(next,cut.targetNodeId);
      const port=capabilities.get(capabilityKey(target.capabilityId,target.capabilityVersion))?.inputPorts.find(p=>p.id===cut.targetPortId);
      const localPrompt=port?.id==='prompt'&&target.capabilityId==='image.generate'&&
        typeof target.params.prompt==='string'&&target.params.prompt.trim();
      if(port?.required&&!localPrompt&&target.status==='stale'&&!target.inputs[port.id]?.length&&
         !next.graph.edges.some(e=>e.targetNodeId===target.id&&e.targetPortId===port.id))target.status='blocked';
    }
    if(operation.type==='connectPorts'||operation.type==='setNodeInput'){
      const id=operation.type==='connectPorts'?operation.edge.targetNodeId:operation.nodeId;
      const target=next.graph.nodes.find(node=>node.id===id);
      if(target?.status==='blocked'&&target.outputAssetIds.length){
        const ports=capabilities.get(capabilityKey(target.capabilityId,target.capabilityVersion))?.inputPorts??[];
        if(ports.every(port=>!port.required||target.inputs[port.id]?.length||
          next.graph.edges.some(e=>e.targetNodeId===target.id&&e.targetPortId===port.id)))target.status='stale';
      }
    }
  }

  preserveImageAnchorGuards(guarded,next);

  next.headRevision = options.revisionId;
  next.updatedAt = options.now;
  next = parseVideoProject(next);
  // Locks are snapshots of user-approved instructions, independent of later card edits.
  for(const node of next.graph.nodes)assertVisualLocks(next,node);

  const graphResult = validateStudioGraph(next, capabilities);
  const timelineResult = validateStudioTimeline(next);
  const errors = [...graphResult.errors, ...timelineResult.errors];
  if (errors.length) throw new Error(`Video project patch failed validation: ${errors.join(" ")}`);

  const revision = parseVideoProjectRevision({
    schemaVersion: VIDEO_PROJECT_REVISION_SCHEMA_VERSION,
    id: options.revisionId,
    projectId: project.id,
    parentRevision: project.headRevision,
    createdAt: options.now,
    operations: JSON.parse(JSON.stringify(proposal.operations)) as ProjectOperation[]
  }) as VideoProjectRevision<ProjectOperation>;

  return {
    project: next,
    revision
  };
}
