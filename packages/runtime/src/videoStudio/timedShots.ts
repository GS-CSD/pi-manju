import {shotCardEdges} from './scriptCast';
import {shotBranches,isFrameInput,legacyFrameLink,isRowFrame} from './frameLinks';
import {parseTimedPrompt} from './timedPrompt';
import { sha256 } from '@noble/hashes/sha256';
import { z } from 'zod';
import { inputText, linkedStoryboardText } from './nodeOutputs';
import type { StudioAsset, StudioNode, VideoProject } from './model';
import { formatShotTable,parseShotTable, timeShotTable, type ShotTable } from './shotTable';
import { shortShotDurations, splitShotSeconds } from './videoDuration';

const index = z.number().int().positive();
const timedShotSchema = z.object({
  direct: z.literal(true).optional(), boardId: z.string().min(1), role: z.enum(['image','video']), sequence: index, part: index, order: index, total: index,
  start: z.number().finite().nonnegative(), duration: z.number().finite().positive().max(120),
  request: z.number().int().min(0).max(30), basis: z.string().regex(/^[a-f0-9]{64}$/)
}).strict();
export type TimedShot = z.infer<typeof timedShotSchema>;
export function readTimedShot(node: StudioNode): TimedShot | undefined {
  if (node.params.timedShot === undefined) return;
  const parsed = timedShotSchema.safeParse(node.params.timedShot);
  if (!parsed.success || (parsed.data.direct && parsed.data.role !== 'video') || node.capabilityId !== `${parsed.data.role}.generate`) throw Error(`「${node.title}」分镜关联无效，请重新核对分镜表。`);
  return parsed.data;
}
export function shotBasis(prompt: string) {
  return Array.from(sha256(new TextEncoder().encode(prompt)), n => n.toString(16).padStart(2, '0')).join('');
}

/** The editor still accepts unstructured, hand-written projects. Never treat an arbitrary model reply as a list of shots. */
export function storyboardTable(text: string, generated: boolean): ShotTable {
  const parsed = parseShotTable(text);
  if (parsed) return parsed;
  if (generated || /(^|\n)\s*(?:\||```|~~~)/.test(text)) throw Error('需要标准六列分镜表，请先核对编号、时长、景别、运镜、画面、镜头分析。');
  return parseTimedPrompt(text) ?? { shared: '', rows: text.trim() ? text.split(/\r?\n/).map(description => ({ description, duration: 5, motion: '', source: '' })) : [] };
}
export function storyboardSource(project: VideoProject, board: StudioNode) {
  if (board.capabilityId !== 'storyboard.plan' || !['draft','succeeded','cached'].includes(board.status)) throw Error('分镜表已变化或尚未就绪，请先完成分镜。');
  if (board.params.shotInputHash && shotBasis(inputText(project,board,'script')) !== board.params.shotInputHash) {
    throw Error('分镜所用的上游文本已变化，请根据新文本重新建立分镜，未沿用旧内容。');
  }
  const results = board.outputAssetIds.map(id => project.assetIndex[id]).filter(asset => asset?.kind === 'text' && asset.text?.trim());
  if (['succeeded','cached'].includes(board.status) && results.length) {
    if (results.length !== 1) throw Error('分镜有多份结果，请先选择一份作为独立分镜表。');
    return { text: results[0].text!, generated: true };
  }
  if (board.providerBinding) throw Error('已绑定文本模型，请先批准生成分镜表，或解除绑定使用手写分镜。');
  const branches=shotBranches(project,board);
  if(branches){
    const table=parseShotTable(String(board.params.prompt??''));
    if(!table||!branches.size||branches.size!==table.rows.length)throw Error('分镜子节点不完整，请同步分镜。');
    table.rows=table.rows.map((_,i)=>{
      const branch=branches.get(i+1);
      if(!branch)throw Error('缺少第 '+(i+1)+' 镜子节点。');
      const p=branch.child.params;
      return {description:String(branch.text.params.prompt??''),duration:Number(p.duration),motion:String(p.motion??''),...(typeof p.action==='string'&&p.action&&{action:p.action}),framing:String(p.framing??''),analysis:String(p.analysis??''),source:String(p.source??'')};
    });
    return {text:formatShotTable(table),generated:false};
  }
  const linked=linkedStoryboardText(project,board);
  if (linked) return { text: linked, generated:false, linked:true };
  return { text: String(board.params.prompt ?? ''), generated: false };
}

type Row = ReturnType<typeof timeShotTable>[number];
// Old projects fingerprinted the entire shared paragraph. Accept only exact
// historical fingerprints, never guess which text in a custom prompt to remove.
function legacyImagePrompt(shared:string,row:ShotTable['rows'][number]) {
  const visual=shared.replace(/(?:^|\n)运镜规则[^：:\n]*[：:][ \t]*(?:\n)?[^\n]*/g,'');
  return [visual.trim(),row.framing?.trim(),row.description.trim()].filter(Boolean).join('\n');
}

export function shotImagePrompt(_shared:string,row:ShotTable['rows'][number]) {
  // Some older sheets put the shot number and time range in the framing cell.
  const framing=row.framing?.trim().replace(/^\d+\s*[｜|]\s*[\d.:]+\s*[-–—~至]\s*[\d.:]+\s*(?:秒|s)?\s*[｜|]\s*/i,'');
  return [framing?.split('→')[0].trim(),row.description.trim()].filter(Boolean).join('\n');
}

export function matchesImageBasis(basis:unknown,shared:string,row:ShotTable['rows'][number]){
  return basis===shotBasis(shotImagePrompt(shared,row)) || basis===shotBasis(legacyImagePrompt(shared,row));
}

function videoPrompt(row: Row, part: number, parts: number, direct = false) {
  const movement=row.action?.trim() ? ['动作与对白：'+row.action.trim(),row.motion.trim()&&'运镜：'+row.motion.trim()].filter(Boolean).join('\n') : row.motion.trim();
  const motion = [movement || row.description.trim(), parts > 1 ? `镜内第 ${part}/${parts} 段，保持首帧主体与场景一致。` : ''].filter(Boolean).join('\n');
  return direct ? [row.framing?.trim(), movement ? row.description.trim() : '', motion].filter(Boolean).join('\n') : motion;
}
export type ShotDraft = { shot: TimedShot; prompt: string };
function imageDraft(boardId: string, table: ShotTable, row: Row): ShotDraft {
  const prompt = shotImagePrompt(table.shared, row);
  return { prompt, shot: { boardId, sequence:row.sequence, role:'image', part:1, order:row.sequence, total:table.rows.length,
    start:row.start, duration:row.duration, request:0, basis:shotBasis(prompt) } };
}
export type StoryboardImages = 'all' | number | number[];
export function selectedImageRows(table:ShotTable,selection:StoryboardImages){
  if(selection==='all')return timeShotTable(table);
  const numbers=Array.isArray(selection)?selection:[selection];
  if(!numbers.length || numbers.length>100 || new Set(numbers).size!==numbers.length)throw Error('首帧范围无效或重复。');
  const rows=timeShotTable(table,numbers[0]);
  return numbers.map(n=>{
    if(!Number.isInteger(n)||!rows[n-1]?.description.trim())throw Error('请核对首帧编号和画面描述。');
    return rows[n-1];
  }).sort((a,b)=>a.sequence-b.sequence);
}
export function planShotImages(boardId: string, table: ShotTable, selection: StoryboardImages): ShotDraft[] {
  return selectedImageRows(table,selection).map(row=>imageDraft(boardId,table,row));
}
/** Zero request seconds marks an unbound draft, never an executable provider request. */
export function planUnboundShots(boardId:string,table:ShotTable):ShotDraft[] {
  return timeShotTable(table).flatMap(row=>{
    const prompt=videoPrompt(row,1,1);
    return [imageDraft(boardId,table,row),{prompt,shot:{boardId,role:'video' as const,sequence:row.sequence,
      order:row.sequence,total:table.rows.length,part:1,start:row.start,duration:row.duration,request:0,basis:shotBasis(prompt)}}];
  });
}
export function planTimedShots(boardId: string, table: ShotTable, options: number[], direct = false): ShotDraft[] {
  const rows = timeShotTable(table);
  const durations = shortShotDurations(options);
  const segments = rows.map(row => splitShotSeconds(row.duration, durations));
  const total = segments.reduce((n, parts) => n + parts.length, 0);
  if (total > 200) throw Error('分段后超过 200 个视频节点，请拆成多张分镜表。');
  let order = 0;
  const drafts: ShotDraft[] = [];
  for (const row of rows) {
    const { sequence, start } = row;
    if (!direct) drafts.push(imageDraft(boardId,table,row));
    let offset = Math.round(start * 1000);
    const parts = segments[sequence - 1];
    parts.forEach(({duration,request}, i) => {
      const prompt = videoPrompt(row,i+1,parts.length,direct);
      drafts.push({ prompt, shot: { ...(direct && {direct:true as const}), boardId, sequence, role:'video', part:i+1, order:++order, total, start:offset/1000, duration, request, basis:shotBasis(prompt) } });
      offset += Math.round(duration * 1000);
    });
  }
  return drafts;
}

export function assertShotCards(project: VideoProject, board: StudioNode, image: StudioNode) {
  const selected=shotCardEdges(project,board.id,readTimedShot(image)!.sequence);
  for (const port of ['characterCards','sceneCards']) {
    const cards = (n: StudioNode) => JSON.stringify([
      n.inputs[port] ?? [], (n===board?selected:project.graph.edges).filter(e => e.targetNodeId === n.id && e.targetPortId === port)
        .map(e => JSON.stringify([e.sourceNodeId,e.sourcePortId])).sort()
    ]);
    if (cards(board) !== cards(image)) throw Error(`「${image.title}」的角色卡或场景卡与分镜表不同，请核对两处的连线与输入后同步。`);
  }
}

// Use only an unambiguous generated image linked to this exact row. Draft or
// superseded images cannot become a reference for a new modeling or video task.
export function readyShotFrame(project:VideoProject,board:StudioNode,table:ShotTable,sequence:number) {
  const candidates=project.graph.nodes.filter(node=>{
    const tag=node.params.timedShot;
    return node.capabilityId==='image.generate' && tag && typeof tag==='object' && !Array.isArray(tag)
      && tag.boardId===board.id && tag.sequence===sequence;
  });
  if(candidates.length>1)throw Error(`第 ${sequence} 镜有重复首帧，请先核对。`);
  const node=candidates[0], row=table.rows[sequence-1];
  if(!node || !row || !['succeeded','cached'].includes(node.status))return;
  const tag=readTimedShot(node);
  if(!matchesImageBasis(tag?.basis,table.shared,row) ||
    !(board.params.shotScriptId ? shotBranches(project,board)?.get(sequence)?.image.id===node.id :
      project.graph.edges.some(e=>isFrameInput(e,node.id,board.id)||legacyFrameLink(e,node.id,board.id))))return;
  assertShotCards(project,board,node);
  const images=node.outputAssetIds.map(key=>project.assetIndex[key]).filter(a=>a?.kind==='image');
  if(images.length!==1)throw Error(`第 ${sequence} 镜需要唯一的首帧结果，请先核对图片节点。`);
  const asset=images[0];
  if(!asset.uri || asset.provenance.source!=='generated' || (asset.provenance.nodeId && asset.provenance.nodeId!==node.id))
    throw Error(`第 ${sequence} 镜首帧来源不符。`);
  return {nodeId:node.id,assetId:asset.id};
}

// A cut-point JPEG from a historical export is not a verified source EOF.
export function isDecodedTail(asset:StudioAsset,source:StudioAsset|undefined):boolean{
  const meta=asset.provenance.params;
  return !!source && source.kind==='video' && meta?.selection==='decoded_last_frame' &&
    typeof meta.decodedFrameCount==='number' && Number.isSafeInteger(meta.decodedFrameCount) && meta.decodedFrameCount>0 &&
    meta.frameIndex===meta.decodedFrameCount-1 && typeof meta.sampledAtSeconds==='number' &&
    Number.isFinite(meta.sampledAtSeconds) && meta.sampledAtSeconds>=0 &&
    typeof meta.sourceChecksum==='string' && /^[0-9a-f]{64}$/.test(meta.sourceChecksum) &&
    (!source.checksum || source.checksum===meta.sourceChecksum);
}

/** Verify the actual source and schedule, not just a display label. No provider or network access. */
export function assertTimedShotCurrent(project: VideoProject, node: StudioNode) {
  const shot = readTimedShot(node);
  if (!shot) return;
  if (shot.role==='video' && !shot.request) throw Error('请先在分镜表选择图片与视频模型，按模型支持的时长同步分段。');
  const board = project.graph.nodes.find(n => n.id === shot.boardId);
  const changed = `「${node.title}」与分镜表不一致，请回到分镜表同步节点。`;
  if (!board || typeof node.params.prompt !== 'string' || !node.params.prompt.trim()) throw Error(changed);
  const {text,generated} = storyboardSource(project, board);
  const table = storyboardTable(text, generated);
  const row = timeShotTable(table,shot.role === 'image' ? shot.sequence : undefined)[shot.sequence-1];
  if (!row) throw Error(changed);
  const from = (target: StudioNode, port: string) => project.graph.edges.find(edge => edge.targetNodeId === target.id && edge.targetPortId === port);
  if(shot.role==='video' && ['succeeded','cached'].includes(node.status) && (node.params.tailFrameId || node.params.shotUploadId)){
    const id=node.params.tailFrameId??node.params.shotUploadId;
    const asset=typeof id==='string'?project.assetIndex[id]:undefined;
    if(!asset || asset.kind!=='image'||!asset.uri || node.params.chainFromTail!==true ||
       node.outputAssetIds.some(k=>!project.assetIndex[k]?.provenance.parentAssetIds.includes(asset.id)))throw Error(changed);
    if(node.params.tailFrameId){
      const prior=project.graph.nodes.find(n=>n.id===asset.provenance.nodeId);
      const prev=prior&&readTimedShot(prior);
      if(!prior||!prev||prev.role!=='video'||prev.order!==shot.order-1||prev.boardId!==shot.boardId||
         !['succeeded','cached'].includes(prior.status)||prior.outputAssetIds.length!==1||
         asset.provenance.source!=='derived'||
         !(isDecodedTail(asset,project.assetIndex[prior.outputAssetIds[0]]) ||
           (asset.provenance.params?.selection===undefined && asset.provenance.params?.outSeconds===prev.duration))||
         asset.provenance.parentAssetIds[0]!==prior.outputAssetIds[0])throw Error('上一段视频已变化，请重新接续尾帧。');
    } else {
      const refs=board.params.shotModelImages;
      const ref=refs && typeof refs==='object' && !Array.isArray(refs) ? refs[String(shot.sequence)]:undefined;
      if(!ref||typeof ref!=='object'||Array.isArray(ref)||ref.assetId!==id||asset.provenance.source!=='upload')throw Error(changed);
    }
  }
  if (shot.direct) {
    const link = from(node,'prompt');
    if (node.params.storyboardInput!==undefined) {
      const frame=readyShotFrame(project,board,table,shot.sequence);
      const edge=from(node,'image');
      if(node.params.storyboardInput!==board.id || edge?.sourceNodeId!==frame?.nodeId ||
        (edge && edge.sourcePortId!=='image') || node.params.storyboardFrame!==frame?.assetId ||
        node.params.firstFrameAssetId!==undefined || node.params.first_frame_url || node.inputs.image?.length)throw Error(changed);
    }
    if (link?.sourceNodeId !== board.id || link.sourcePortId !== 'storyboard' || node.params.duration !== shot.request ||
        shot.request < shot.duration || node.params.continuity || node.params.frameGuidedContent) throw Error(changed);
  } else {
    assertFrameLink(project, node, board, table, row, shot);
    if (shot.role === 'image') {
      const local=shotImagePrompt(table.shared,row);
      const prompt=shotBasis(node.params.prompt)===shot.basis ? local : node.params.prompt;
      return {prompt,basis:shotBasis(local)};
    }
  }
  const parts=assertSegmentTiming(project, node, board, table, row, shot);
  const local=videoPrompt(row,shot.part,parts,shot.direct);
  const note=shot.direct ? String(node.params.shotNote??'') : '';
  const body=note && node.params.prompt.startsWith(note+'\n') ? node.params.prompt.slice(note.length+1) : node.params.prompt;
  return {prompt:shotBasis(body)===shot.basis ? [note,local].filter(Boolean).join('\n') : node.params.prompt,basis:shotBasis(local)};
}

function assertFrameLink(project:VideoProject, node:StudioNode, board:StudioNode, table:ShotTable, row:Row, shot:TimedShot) {
  const changed = `「${node.title}」与分镜表不一致，请回到分镜表同步节点。`;
  const from = (target: StudioNode, port: string) => project.graph.edges.find(edge => edge.targetNodeId === target.id && edge.targetPortId === port);
  const input = from(node,'image');
  const image = shot.role === 'image' ? node : project.graph.nodes.find(n => n.id === input?.sourceNodeId);
  const imageShot = image && readTimedShot(image), link = image && from(image,'prompt');
  if (!image || !imageShot || imageShot.role !== 'image' || imageShot.boardId !== board.id || imageShot.sequence !== shot.sequence ||
      (board.params.shotScriptId ? shotBranches(project,board)?.get(shot.sequence)?.image.id!==image.id : link ? !legacyFrameLink(link,image.id,board.id) : !project.graph.edges.some(e=>isFrameInput(e,image.id,board.id))) ||
      image.inputs.prompt?.length ||
      !matchesImageBasis(imageShot.basis,table.shared,row)) throw Error(changed);
  assertShotCards(project,board,image);
  if (imageShot.total !== table.rows.length || imageShot.start !== row.start || imageShot.duration !== row.duration) throw Error(changed);
  if (shot.role === 'image') return;
  if (['succeeded','cached'].includes(node.status) && !node.params.tailFrameId && !node.params.shotUploadId) {
    const frames = image.outputAssetIds.filter(id => project.assetIndex[id]?.kind === 'image');
    if (!['succeeded','cached'].includes(image.status) || frames.length !== 1 || node.outputAssetIds.some(id => {
      const parents = project.assetIndex[id]?.provenance.parentAssetIds;
      return parents?.length && !parents.includes(frames[0]);
    })) throw Error(`「${node.title}」首帧已变化，请核对并重新生成视频。`);
  }
  if (input?.sourcePortId !== 'image' || node.params.duration !== shot.request || shot.request < shot.duration ||
      node.params.firstFrameAssetId !== undefined || node.params.first_frame_url || node.params.last_frame_url || node.params.continuity ||
      (node.params.image_mode && node.params.image_mode !== 'first_frame') || node.params.reference_video_url || node.params.reference_audio_url ||
      Object.values(node.inputs).some(bindings => bindings.length) || project.graph.edges.some(e => e.targetNodeId === node.id && e.targetPortId !== 'image' &&
        !(board.params.shotScriptId&&e.targetPortId==='prompt'&&e.sourceNodeId===board.id&&e.sourcePortId==='storyboard'))) throw Error(changed);
}

function assertSegmentTiming(project:VideoProject, node:StudioNode, board:StudioNode, table:ShotTable, row:Row, shot:TimedShot) {
  const changed = `「${node.title}」与分镜表不一致，请回到分镜表同步节点。`;
  const videos = project.graph.nodes.filter(n => {
    const tag = n.params.timedShot;
    return n.capabilityId === 'video.generate' && tag && typeof tag === 'object' && !Array.isArray(tag) && tag.boardId === board.id;
  });
  if (videos.length !== shot.total) throw Error(changed);
  const peers = videos.filter(n => (n.params.timedShot as TimedShot).sequence === row.sequence)
    .map(n => n.id === node.id ? shot : readTimedShot(n)!).sort((a,b) => a.part-b.part);
  let offset = Math.round(row.start*1000);
  if (!peers.includes(shot)) throw Error(changed);
  for (const [i, peer] of peers.entries()) {
    const local=videoPrompt(row,i+1,peers.length,shot.direct);
    const legacy=shot.direct && table.shared.trim() && peer.basis===shotBasis(table.shared.trim()+'\n'+local);
    if (peer.start !== offset/1000 || peer.part !== i+1 || peer.direct !== shot.direct || (!legacy && peer.basis !== shotBasis(local))) throw Error(changed);
    offset += Math.round(peer.duration * 1000);
  }
  if (offset !== Math.round(row.end*1000)) throw Error(changed);
  return peers.length;
}

/** An edit to a hand-written table must not invalidate unrelated paid images. */
export function storyboardEditRoots(project: VideoProject, board: StudioNode, text: string): string[] {
  const fallback = [board.id];
  try {
    const before = storyboardTable(String(board.params.prompt ?? ''), false), after = storyboardTable(text, false);
    // Draft descriptions may be blank. Execution still uses the strict timeShotTable validator.
    const oldRows = before.rows, rows = after.rows;
    const roots = new Set<string>();
    const byId = new Map(project.graph.nodes.map(n => [n.id,n]));
    const outgoing = new Map<string,string[]>();
    for (const e of project.graph.edges) {
      const list = outgoing.get(e.sourceNodeId) ?? [];
      list.push(e.targetNodeId);
      outgoing.set(e.sourceNodeId,list);
    }
    const targets=new Set(outgoing.get(board.id));
    for(const n of project.graph.nodes){
      if(n.capabilityId==='image.generate' && readTimedShot(n)?.boardId===board.id)targets.add(n.id);
    }
    for(const edge of project.graph.edges){
      if(edge.targetNodeId===board.id && isRowFrame(edge,byId.get(edge.sourceNodeId)))targets.add(edge.sourceNodeId);
    }
    for (const target of targets) {
      const shot = readTimedShot(byId.get(target)!);
      if(shot?.role==='video'&&!shot.direct&&shot.boardId===board.id&&board.params.shotScriptId)continue;
      if (!shot || shot.boardId !== board.id || (shot.role !== 'image' && !shot.direct)) { roots.add(target); continue; }
      const row = rows[shot.sequence-1], old = oldRows[shot.sequence-1];
      if (!row || !old || row.framing !== old.framing || row.description !== old.description) roots.add(target);
      else if (row.motion !== old.motion || row.action !== old.action || row.duration !== old.duration) {
        if (shot.direct) { roots.add(target); continue; }
        for (const video of outgoing.get(target) ?? []) if (readTimedShot(byId.get(video)!)?.boardId === board.id) roots.add(video);
      }
    }
    return [...roots];
  } catch { return fallback; }
}
