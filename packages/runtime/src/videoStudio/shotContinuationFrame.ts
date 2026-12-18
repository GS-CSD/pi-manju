import {readTimedShot, assertTimedShotCurrent, storyboardSource, storyboardTable} from './timedShots';
import {uploadedModelFrame} from './storyboardModeling';
import type {StudioAsset,StudioNode,VideoProject} from './model';

export type ShotStart =
  | {kind:'upload'; asset:StudioAsset; previous?:StudioNode}
  | {kind:'tail'; previous:StudioNode; seconds:number};

/** Logical dependency only. A physical video → board edge forms a cycle on a
 * sheet whose text is an input of every video. Never use graph insertion order. */
export function shotStart(project:VideoProject,node:StudioNode):ShotStart|undefined {
  if(node.capabilityId!=='video.generate'||node.params.chainFromTail!==true)return;
  const shot=readTimedShot(node);
  if(!shot)return;
  const board=project.graph.nodes.find(n=>n.id===shot.boardId);
  if(!board)throw Error('尾帧接续缺少分镜表。');
  let upload:StudioAsset|undefined;
  if(shot.part===1 && board.params.shotModelImages){
    const {text,generated}=storyboardSource(project,board);
    const table=storyboardTable(text,generated), row=table.rows[shot.sequence-1];
    if(!row)throw Error('上传图对应的分镜已删除。');
    upload=uploadedModelFrame(board,row,shot.sequence,table.shared,project);
  }
  if(shot.order===1)return upload?{kind:'upload',asset:upload}:undefined;
  const previous=project.graph.nodes.filter(n=>{
    const t=n.params.timedShot;
    return n.capabilityId==='video.generate' && t && typeof t==='object' && !Array.isArray(t)
      && t.boardId===shot.boardId && t.order===shot.order-1;
  });
  if(previous.length!==1)throw Error('尾帧接续需要唯一的上一段视频。');
  const prior=readTimedShot(previous[0])!;
  if(prior.total!==shot.total || prior.direct!==shot.direct ||
    Math.round((prior.start+prior.duration)*1000)!==Math.round(shot.start*1000) ||
    (shot.part===1 ? prior.sequence!==shot.sequence-1 : prior.sequence!==shot.sequence || prior.part!==shot.part-1))
    throw Error('尾帧接续顺序或时间已变化，请重新同步分镜。');
  if(upload)return {kind:'upload',asset:upload,previous:previous[0]};
  return {kind:'tail',previous:previous[0],seconds:prior.duration};
}

export function previousSegmentVideo(project:VideoProject,previous:StudioNode) {
  assertTimedShotCurrent(project,previous);
  const asset=project.assetIndex[previous.outputAssetIds[0]];
  if(!['succeeded','cached'].includes(previous.status) || previous.outputAssetIds.length!==1 ||
    asset?.kind!=='video' || !asset.uri || asset.provenance.nodeId!==previous.id)
    throw Error('上一段视频尚未就绪或来源不匹配，未提交下一段。');
  return asset;
}

export function resolvedShotStart(project:VideoProject,node:StudioNode,start:ShotStart) {
  if(start.kind==='upload')return start.asset;
  const source=previousSegmentVideo(project,start.previous);
  const id=node.params.tailFrameId;
  const asset=typeof id==='string'?project.assetIndex[id]:undefined;
  if(asset?.kind!=='image' || !asset.uri || asset.provenance.source!=='derived' ||
     asset.provenance.parentAssetIds.length!==1 || asset.provenance.parentAssetIds[0]!==source.id ||
     asset.provenance.nodeId!==start.previous.id || asset.provenance.params?.outSeconds!==start.seconds)
    throw Error('请从分镜表或运行流程接续上段尾帧，未使用旧首帧。');
  return asset;
}

/** Image nodes remain editable and available for standalone still generation.
 * Only omit a model call when every consumer is a local row or a chained clip. */
export function continuationPlan(project:VideoProject,boardId?:string,include?:ReadonlySet<string>) {
  const starts=new Map<string,ShotStart>(),skip=new Set<string>();
  const nodes=new Map(project.graph.nodes.map(n=>[n.id,n]));
  for(const node of project.graph.nodes){
    if(include && !include.has(node.id))continue;
    if(node.params.chainFromTail!==true||node.capabilityId!=='video.generate')continue;
    const tag=node.params.timedShot;
    if(boardId && (!tag || typeof tag!=='object'||Array.isArray(tag)||tag.boardId!==boardId))continue;
    const shot=readTimedShot(node);
    if(!shot||boardId&&shot.boardId!==boardId)continue;
    const start=shotStart(project,node);
    if(start)starts.set(node.id,start);
  }
  // A targeted pass already traced the precise image inputs. Do not omit a
  // still that was explicitly requested or needed by a later still.
  if(include)return {starts,skip};
  const outgoing=new Map<string,VideoProject['graph']['edges']>();
  for(const e of project.graph.edges){
    const list=outgoing.get(e.sourceNodeId)??[];
    list.push(e);outgoing.set(e.sourceNodeId,list);
  }
  for(const n of project.graph.nodes){
    if(n.capabilityId!=='image.generate'||!n.params.timedShot)continue;
    const edges=outgoing.get(n.id)??[];
    const replaces=(e:typeof edges[number])=>e.targetPortId==='image' && starts.has(e.targetNodeId);
    if(edges.some(replaces)&&edges.every(e=>replaces(e)||['storyboard.shot','storyboard.plan'].includes(nodes.get(e.targetNodeId)?.capabilityId??'')))
      skip.add(n.id);
    if(skip.has(n.id) && ['running','queued','retrying','paused'].includes(n.status))
      throw Error('存在未结束的首帧任务，请先处理原任务。');
  }
  return {starts,skip};
}
