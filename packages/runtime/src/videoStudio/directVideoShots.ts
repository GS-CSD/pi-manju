import {LIBLIB_VIDEOS} from './liblib';
import { VIDU_VIDEO_MODELS } from './vidu';
import {parseTimedPrompt} from './timedPrompt';
import type { StudioNode, VideoProject } from './model';
import type { ProjectOperation } from './patch';
import { inputText } from './nodeOutputs';
import { formatShotTable, parseShotTable } from './shotTable';
import { planTimedShots, readyShotFrame, readTimedShot, shotBasis, storyboardSource, storyboardTable, type TimedShot } from './timedShots';
import { shortShotDurations } from './videoDuration';

const slot = (shot: TimedShot) => `${shot.sequence}:${shot.part}`;

export function simpleVideoInput(node: StudioNode, project?: VideoProject) {
  return !node.inputs.video?.length && !node.inputs.audio?.length && !node.params.reference_video_url && !node.params.reference_audio_url &&
    !node.params.continuity && !node.params.frameGuidedContent && !node.params.last_frame_url &&
    (!node.params.image_mode || node.params.image_mode === 'first_frame') &&
    !project?.graph.edges.some(e => e.targetNodeId === node.id && !['prompt','image'].includes(e.targetPortId));
}
function settingsSignature(project: VideoProject, node: StudioNode) {
  const {prompt, duration, timedShot, storyboardFrame, tailFrameId, shotUploadId, ...settings} = node.params;
  const links = project.graph.edges.filter(e => e.targetNodeId === node.id && e.targetPortId !== 'prompt' && !(storyboardFrame && e.targetPortId==='image'))
    .map(e => [e.sourceNodeId,e.sourcePortId,e.targetPortId]);
  return JSON.stringify([node.providerBinding,settings,node.inputs,links]);
}

/** A video input can be a linked table, a pasted table, or one long shot. Keep the original node as
 * part one. Extra parts have independent approvals/jobs, never a hidden HTTP loop. */
export function directVideoShots(project: VideoProject, node: StudioNode, durations: number[], id: (prefix:string) => string, chainFromTail?:boolean) {
  if (node.capabilityId !== 'video.generate' || node.params.continuousBoardId) return;
  const tag = readTimedShot(node);
  if (tag && (!tag.direct || tag.order !== 1)) return;
  const incoming = project.graph.edges.filter(e => e.targetNodeId === node.id);
  const promptLink = incoming.find(e => e.targetPortId === 'prompt');
  const board = project.graph.nodes.find(n => n.id === promptLink?.sourceNodeId && n.capabilityId === 'storyboard.plan');
  if (tag && board?.id !== tag.boardId) throw Error('原视频分镜连线已变化，请先恢复分镜表。');
  const text = String(node.params.prompt ?? '').trim();
  const seconds = node.params.duration;
  const short = shortShotDurations(durations);
  // Preserve native single-clip durations. Explicit tables still use the editor's segment plan.
  const model=node.providerBinding?.modelId??'';
  // Standalone Vidu requests have a hard duration limit in the editor. An out-of-range
  // input must fail validation, not turn into several billable requests.
  const nativeClip = model.startsWith('libtv-video-') || Object.hasOwn(LIBLIB_VIDEOS,model) || Object.hasOwn(VIDU_VIDEO_MODELS,model) || model==='kling-4.5-preview' ||
    (['kling-4.0','kling-4.0-flash','jimeng_ti2v_v30_pro'].includes(model) &&
      typeof seconds==='number' && durations.includes(seconds));
  const needsTiming = !nativeClip && typeof seconds === 'number' && seconds > 0 && !!short.length && !short.includes(seconds);
  let upstream = '';
  if (!board && (promptLink || node.inputs.prompt?.length)) {
    try { upstream = inputText(project,node,'prompt'); }
    catch (error) { if (needsTiming) throw error; return; }
  }
  const pasted = !board && (parseShotTable(upstream || text) ?? parseTimedPrompt(upstream || text));
  if (upstream && !pasted && parseShotTable(text)) throw Error('请把分镜表直接作为视频输入，不要和上游长文本叠加。');
  if (!board && !pasted && !needsTiming) return;
  const references = incoming.filter(e => e.targetPortId !== 'prompt');
  if (!simpleVideoInput(node,project)) {
    if (board || pasted) throw Error('分镜直出仅支持文本或单首帧，不能把参考视频、音频或首尾帧重复套用到各段。');
    return;
  }
  if (!durations.length) throw Error('当前视频模型尚未确认分段时长，未提交整张分镜表。');
  if (node.params.firstFrameAssetId === undefined && references.length + (node.inputs.image?.length ?? 0) + Number(!!node.params.first_frame_url) > 1) {
    throw Error('自动分段仅支持一张首帧，请先选定图片。');
  }
  if (node.approval === 'rejected' || ['queued','running','retrying','paused'].includes(node.status)) throw Error('视频节点已拒绝执行或有未结束任务，请先处理原任务。');
  const source = board && storyboardSource(project,board);
  const table = source ? storyboardTable(source.text,source.generated) : pasted || {
    shared:'',rows:[{description:upstream || text,duration:Number(seconds),motion:'',source:''}]
  };
  const boardId = board?.id ?? id('node');
  const drafts = planTimedShots(boardId,table,durations,true);
  const managed=node.params.storyboardInput!==undefined || (!!board && !tag && !references.length &&
    !node.inputs.image?.length && node.params.firstFrameAssetId===undefined && !node.params.first_frame_url);
  if(node.params.storyboardInput!==undefined && (!board || node.params.storyboardInput!==board.id))throw Error('原分镜连接已变化，请重新核对。');
  const frames=managed ? table.rows.map((_,i)=>readyShotFrame(project,board!,table,i+1)) : [];
  const operations: ProjectOperation[] = [];
  const existing = new Map<string,StudioNode>();
  for (const other of project.graph.nodes) {
    const raw = other.params.timedShot;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.boardId !== boardId) continue;
    const old = readTimedShot(other)!;
    if (managed && old.role==='image')continue;
    if (!old.direct || !tag || existing.has(slot(old))) throw Error('分镜表已有生成分支，请使用现有分支，不要重复提交。');
    if (['queued','running','retrying','paused'].includes(other.status)) throw Error('分镜有未结束的任务，请先处理原任务。');
    existing.set(slot(old),other);
  }
  if (!tag) existing.set('1:1',node);
  const note = tag ? String(node.params.shotNote ?? '') : (board || upstream) && text !== (source?.text.trim() ?? upstream) ? text : '';
  if (note && parseShotTable(note)) throw Error('视频输入已有其他文本，请勿叠加粘贴分镜表。');
  const signature = settingsSignature(project,node);
  if (tag && [...existing.values()].some(n => settingsSignature(project,n) !== signature) &&
      (existing.size !== drafts.length || drafts.some(({shot}) => {
        const old = existing.get(slot(shot));
        return !old || readTimedShot(old)?.basis !== shot.basis;
      }))) throw Error('分段使用了不同模型、参数或首帧，无法安全重新匹配，请逐镜核对。');
  if (!board) {
    const x = Math.min(...project.graph.nodes.map(n => n.position.x)) - 430;
    operations.push({type:'addNode',node:{id:boardId,title:'视频分镜表',capabilityId:'storyboard.plan',capabilityVersion:'1',
      position:{x,y:node.position.y},inputs:node.inputs.prompt?.length ? {script:node.inputs.prompt} : {},
      params:{prompt:formatShotTable(table),...(upstream && {shotInputHash:shotBasis(upstream)})},status:'draft',approval:'required',outputAssetIds:[]}});
    if (promptLink) operations.push({type:'disconnectPorts',edgeId:promptLink.id},
      {type:'connectPorts',edge:{...promptLink,targetNodeId:boardId,targetPortId:'script'}});
    if (node.inputs.prompt?.length) operations.push({type:'setNodeInput',nodeId:node.id,portId:'prompt',bindings:[]});
  }
  const timeline = project.graph.edges.filter(e => e.sourceNodeId === node.id && project.graph.nodes.some(n => n.id === e.targetNodeId && n.capabilityId === 'timeline.compose'));
  if (drafts.length > 1 && project.graph.edges.some(e => e.sourceNodeId === node.id && !timeline.includes(e))) throw Error('视频还有其他下游依赖，不能自动改为多段，请使用独立分镜表。');
  const bottom = Math.max(...project.graph.nodes.filter(n => Math.abs(n.position.x-node.position.x)<430).map(n => n.position.y));
  let added = 0;
  for (const {shot,prompt} of drafts) {
    const previous = existing.get(slot(shot)), targetNodeId = previous?.id ?? id('node');
    const fullPrompt = [note,prompt].filter(Boolean).join('\n');
    const frame=frames[shot.sequence-1];
    const params:StudioNode['params'] = {...(previous ?? node).params,prompt:fullPrompt,duration:shot.request,timedShot:shot,...(note && {shotNote:note})};
    if(chainFromTail!==undefined && !previous?.outputAssetIds.length)params.chainFromTail=chainFromTail;
    if(!previous || !params.chainFromTail){delete params.tailFrameId;delete params.shotUploadId;}
    if(managed) {
      const edge=previous && project.graph.edges.find(e=>e.targetNodeId===previous.id && e.targetPortId==='image');
      if(previous && ((tag && previous.params.storyboardInput!==boardId) || previous.params.firstFrameAssetId!==undefined || previous.params.first_frame_url ||
          previous.inputs.image?.length || (edge && (edge.sourceNodeId!==frame?.nodeId || edge.sourcePortId!=='image')) ||
          (previous.params.storyboardFrame && !frame)))throw Error(`第 ${shot.sequence} 镜首帧已变化，请核对连线及首帧后再同步。`);
      params.storyboardInput=boardId;
      delete params.storyboardFrame;
      if(frame) {
        params.storyboardFrame=frame.assetId;
        if(previous && !edge)operations.push({type:'connectPorts',edge:{id:id('edge'),sourceNodeId:frame.nodeId,sourcePortId:'image',targetNodeId,targetPortId:'image'}});
      }
    }
    if (previous) {
      existing.delete(slot(shot));
      const old = readTimedShot(previous);
      if (old && old.basis === shot.basis) params.prompt = String(previous.params.prompt ?? '');
      else if (old && shotBasis(String(previous.params.prompt).slice(note ? note.length+1 : 0)) !== old.basis) throw Error(`「${previous.title}」有独立修改，请先核对分镜。`);
      if (JSON.stringify(previous.params) !== JSON.stringify(params)) operations.push({type:'setNodeParams',nodeId:targetNodeId,params});
    } else {
      const inputs = structuredClone(node.inputs);
      if (inputs.prompt) inputs.prompt = [];
      operations.push({type:'addNode',node:{id:targetNodeId,title:`镜 ${shot.sequence} · 视频 ${shot.part}`,capabilityId:node.capabilityId,
        capabilityVersion:node.capabilityVersion,providerBinding:node.providerBinding,position:{x:node.position.x,y:bottom+440*++added},
        inputs,params,approval:'required',status:'draft',outputAssetIds:[]}});
      if(frame)operations.push({type:'connectPorts',edge:{id:id('edge'),sourceNodeId:frame.nodeId,sourcePortId:'image',targetNodeId,targetPortId:'image'}});
      if(!managed)for (const e of references) operations.push({type:'connectPorts',edge:{...e,id:id('edge'),targetNodeId}});
      for (const e of timeline) operations.push({type:'connectPorts',edge:{...e,id:id('edge'),sourceNodeId:targetNodeId}});
    }
    if (!previous || !board) operations.push({type:'connectPorts',edge:{id:id('edge'),sourceNodeId:boardId,sourcePortId:'storyboard',targetNodeId,targetPortId:'prompt'}});
  }
  if (existing.size) throw Error('新分镜减少了视频段数，请先核对并手动移除多余节点。');
  return {boardId,operations};
}
