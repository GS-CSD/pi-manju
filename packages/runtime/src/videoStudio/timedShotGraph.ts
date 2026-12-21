import {shotCardEdges} from './scriptCast';
import {createVideoStudioCapabilityRegistry} from './capabilityRegistry';
import {validateStudioGraph} from './graph';
import {shotHierarchyOperations} from './shotHierarchy';
import {frameInput,isFrameInput,legacyFrameLink} from './frameLinks';
import type { ProjectOperation } from './patch';
import type { ProviderBinding, StudioNode, VideoProject } from './model';
import { assertShotCards, planUnboundShots, planShotImages, type StoryboardImages, planTimedShots, readTimedShot, shotBasis, matchesImageBasis, storyboardSource, storyboardTable, type TimedShot } from './timedShots';
import { videoDurations, type ShotVideoAdapter } from './videoDuration';

type Route = Required<ProviderBinding>;
export type StoryboardRoutes = { image: Route; video: Route; adapter: ShotVideoAdapter; chainFromTail?:boolean };
export type StoryboardSubmissionRoutes = StoryboardRoutes | { image: Route; imagesOnly: StoryboardImages };
const key = (s: TimedShot) => `${s.role}:${s.sequence}:${s.part}`;
const sameRoute = (a: ProviderBinding | undefined, b: Route) => a?.connectionId === b.connectionId && a.modelId === b.modelId && a.operationId === b.operationId;

/** Build a reviewable patch only. The graph owns dependency order, approval and execution. */
export function storyboardOperations(project: VideoProject, boardId: string, routes: StoryboardSubmissionRoutes, id: (prefix: string) => string) {
  const board = project.graph.nodes.find(n => n.id === boardId);
  if (!board) throw Error('找不到分镜表。');
  const { text, generated } = storyboardSource(project, board);
  const table = storyboardTable(text,generated);
  return expand(project,board,table,routes,id);
}

export function unboundStoryboard(project:VideoProject,board:StudioNode,table:Parameters<typeof planShotImages>[1],imagesOnly:boolean,id:(prefix:string)=>string){
  if(imagesOnly)return {operations:shotHierarchyOperations(project,board,table,id),drafts:planShotImages(board.id,table,'all')};
  return expand(project,board,table,{unbound:true},id);
}
function placeShot(nodes:StudioNode[]){
  const occupied = nodes.map(node => ({...node.position, space:node.capabilityId === 'storyboard.plan' ? 850 : 430}));
  return (x: number, top: number) => {
    let y = top;
    for (const p of occupied.filter(p => x < p.x + p.space && x + 430 > p.x).sort((a,b) => a.y-b.y)) {
      if (Math.abs(p.y - y) < 440) y = p.y + 440;
    }
    occupied.push({x,y,space:430});
    return {x,y};
  };
}

function expand(project:VideoProject,board:StudioNode,table:Parameters<typeof planShotImages>[1],
  routes:StoryboardSubmissionRoutes|{imagesOnly:'all'}|{unbound:true}, id:(prefix:string)=>string){
  const boardId=board.id;
  const drafts = 'imagesOnly' in routes ? planShotImages(board.id,table,routes.imagesOnly)
    : 'video' in routes ? planTimedShots(board.id,table,videoDurations(routes.adapter, routes.video.modelId)) : planUnboundShots(board.id,table);
  const existing = new Map<string, StudioNode>();
  for (const node of project.graph.nodes) {
    const raw = node.params.timedShot;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.boardId !== board.id) continue;
    const shot = readTimedShot(node)!;
    if (shot.direct) throw Error('这张表已连接直出视频，请从视频节点提交分段，或复制为独立分镜再生成首帧。');
    if (existing.has(key(shot))) throw Error('同一分镜有重复节点，请先核对画布。');
    if (['queued','running','paused','retrying'].includes(node.status)) throw Error(`「${node.title}」还有未结束的任务，请先处理原任务。`);
    existing.set(key(shot), node);
  }
  const operations: ProjectOperation[] = [];
  const pending='video' in routes&&board.params.shotScriptId ? project.graph.nodes.find(n=>n.capabilityId==='video.generate'&&
    n.params.storyboardInput===boardId&&!n.params.timedShot):undefined;
  if(pending){
    if(pending.jobId||pending.status!=='draft'||pending.approval==='rejected'||pending.outputAssetIds.length||
       (pending.providerBinding && (!('video' in routes) || !sameRoute(pending.providerBinding,routes.video)))||
       Object.keys(pending.params).some(k=>!['storyboardInput','chainFromTail'].includes(k))||Object.keys(pending.inputs).length||
       project.graph.edges.some(e=>e.sourceNodeId===pending.id||e.targetNodeId===pending.id&&e.sourceNodeId!==boardId))
      throw Error('原视频节点已配置，请从该节点继续分段。');
  }
  const place=placeShot(project.graph.nodes);
  const frames = new Map<number, string>();
  const cards = ['characterCards', 'sceneCards'];
  let row = 0;
  for (const {shot,prompt} of drafts) {
    const image = shot.role === 'image';
    const route = image ? ('image' in routes ? routes.image : undefined) : ('video' in routes ? routes.video : undefined);
    const previous = existing.get(key(shot));
    if(previous && !route){ if(image)frames.set(shot.sequence,previous.id); continue; }
    const slot=!image&&shot.order===1?pending:undefined;
    const nodeId = previous?.id ?? slot?.id ?? id('node');
    const wire=image?frameInput(nodeId,boardId):{
      sourceNodeId:frames.get(shot.sequence)!,sourcePortId:'image',targetNodeId:nodeId,targetPortId:'image'
    };
    if (image) frames.set(shot.sequence, nodeId);
    const chain = !image && 'video' in routes && routes.chainFromTail!==false;
    const params = { prompt, timedShot: shot, ...(!image && {chainFromTail:chain}), ...(!image && shot.request>0 && { duration: shot.request }) };
    if(slot&&!previous){
      operations.push({type:'setNodeParams',nodeId,params},{type:'bindProvider',nodeId,binding:route!},
        {type:'connectPorts',edge:{id:id('edge'),...wire}});
    }else if (!previous) {
      const title = `镜 ${String(shot.sequence).padStart(2,'0')} · ${image ? '首帧' : `视频 ${shot.part}`}`;
      const inputs = image ? Object.fromEntries(cards.filter(p => board.inputs[p]?.length).map(p => [p, structuredClone(board.inputs[p])])) : {};
      operations.push({type:'addNode',node: { id:nodeId, title, capabilityId:`${shot.role}.generate`, capabilityVersion:'1',
        position:place(board.position.x + (image ? -480 : 870), board.position.y + ('imagesOnly' in routes ? shot.sequence-1 : row) * 440), inputs, params,
        ...(route && {providerBinding: { ...route }}), approval:'required', status:'draft', outputAssetIds:[] }});
      operations.push({type:'connectPorts',edge:{id:id('edge'),...wire}});
      if(!image&&board.params.shotScriptId)operations.push({type:'connectPorts',edge:{id:id('edge'),sourceNodeId:boardId,sourcePortId:'storyboard',targetNodeId:nodeId,targetPortId:'prompt'}});
      if (image) for (const edge of shotCardEdges(project,board.id,shot.sequence)) operations.push({type:'connectPorts',edge:{...edge,id:id('edge'),targetNodeId:nodeId}});
    } else {
      existing.delete(key(shot));
      const old = readTimedShot(previous)!;
      if (image) assertShotCards(project, board, previous);
      const link=project.graph.edges.find(e=>e.targetNodeId===nodeId && e.targetPortId===(image?'prompt':'image'));
      if(image&&board.params.shotScriptId){
        if(link?.sourceNodeId!==board.params.shotScriptId||link.sourcePortId!=='script'||previous.inputs.prompt?.length)
          throw Error('第 '+shot.sequence+' 镜剧本连线已修改，请先同步分镜。');
      }else if(image){
        if(previous.inputs.prompt?.length || (link&&!legacyFrameLink(link,nodeId,boardId)))
          throw Error('「'+previous.title+'」连线已修改，请先核对图片提示词。');
        if(!link&&!project.graph.edges.some(e=>isFrameInput(e,nodeId,boardId)))
          operations.push({type:'connectPorts',edge:{id:id('edge'),...wire}});
      }else if(!link && !previous.inputs.image?.length && previous.params.firstFrameAssetId===undefined && !previous.params.first_frame_url){
        operations.push({type:'connectPorts',edge:{id:id('edge'),...wire}});
      }else if(link?.sourceNodeId!==wire.sourceNodeId||link.sourcePortId!==wire.sourcePortId){
        throw Error('「'+previous.title+'」连线已修改，请恢复分镜或首帧连接后再同步。');
      }
      const compatibleImage=image && matchesImageBasis(old.basis,table.shared,table.rows[shot.sequence-1]);
      // A prompt format upgrade alone must never invalidate a paid still.
      if (compatibleImage && previous.outputAssetIds.length && ['succeeded','cached'].includes(previous.status) &&
          (!route || sameRoute(previous.providerBinding,route)) && old.total===shot.total && old.start===shot.start && old.duration===shot.duration) continue;
      const custom=shotBasis(String(previous.params.prompt))!==old.basis;
      if (!compatibleImage && old.basis !== shot.basis && custom && previous.params.prompt !== prompt) {
        throw Error(`「${previous.title}」有独立修改，请先把提示词合并到分镜表，或恢复原提示词。`);
      }
      if (route && !sameRoute(previous.providerBinding,route)) operations.push({type:'bindProvider',nodeId,binding:{...route}});
      const changeMode=!image && 'video' in routes && previous.params.chainFromTail!==chain &&
        !['succeeded','cached'].includes(previous.status);
      if (changeMode || (Object.keys(shot) as (keyof TimedShot)[]).some(k => old[k] !== shot[k]) || (!image && previous.params.duration !== shot.request)) {
        const updated:StudioNode['params']={...previous.params,...params,...((old.basis === shot.basis || (compatibleImage && custom)) && {prompt:previous.params.prompt})};
        if(changeMode || old.basis!==shot.basis){
          delete updated.tailFrameId;
          delete updated.shotUploadId;
        }
        operations.push({type:'setNodeParams',nodeId,params:updated});
      }
    }
    if (!image) row++;
  }
  // A stills pass owns only the selected frames. Never prune or rebind other shots and videos.
  if (!('video' in routes)) return {operations,drafts};
  const redundant = new Set([...existing.values()].map(n => n.id));
  for (const node of existing.values()) {
    const shot = readTimedShot(node)!;
    const incomingFrame=shot.role==='image'&&project.graph.edges.some(e=>isFrameInput(e,node.id,boardId));
    const extra = project.graph.edges.some(e => e.sourceNodeId === node.id && !redundant.has(e.targetNodeId) && !isFrameInput(e,node.id,boardId));
    if (extra || node.status !== 'draft' || node.jobId || node.outputAssetIds.length || shot.basis !== shotBasis(String(node.params.prompt)) ||
        Object.keys(node.params).some(k => !['prompt','duration','timedShot','chainFromTail'].includes(k)) || Object.keys(node.inputs).length ||
        project.graph.edges.filter(e => e.targetNodeId === node.id && !(board.params.shotScriptId && e.sourceNodeId===board.id && e.targetPortId==='prompt')).length !== (incomingFrame?0:1)) {
      throw Error(`「${node.title}」不在新计划中且有其他内容，请先手动处理该节点，不会自动删除。`);
    }
    operations.push({type:'removeNode',nodeId:node.id});
  }
  return { operations, drafts };
}

/** Upgrade only the old managed board → still edges on opening an idle project.
 * Running jobs keep the exact graph used in their request fingerprints. */
export function migrateStoryboardInputs(project:VideoProject):VideoProject{
  if(project.graph.nodes.some(n=>['queued','running','retrying','paused'].includes(n.status)))return project;
  const nodes=new Map(project.graph.nodes.map(n=>[n.id,n]));
  const groups=new Map<string,StudioNode[]>();
  const edges=project.graph.edges.map(edge=>{
    const node=nodes.get(edge.targetNodeId);
    if(!node || node.capabilityId!=='image.generate'||!legacyFrameLink(edge,node.id,edge.sourceNodeId) ||
        nodes.get(edge.sourceNodeId)?.capabilityId!=='storyboard.plan')return edge;
    let tag;
    try{tag=readTimedShot(node);}catch{return edge;}
    if(tag?.role!=='image'||tag.boardId!==edge.sourceNodeId)return edge;
    const rows=groups.get(tag.boardId)??[];
    rows.push(node);groups.set(tag.boardId,rows);
    return {id:edge.id,...frameInput(node.id,tag.boardId)};
  });
  if(!groups.size)return project;
  const next={...project,graph:{...project.graph,edges}};
  // Keep custom graphs intact if reorienting these links would form a cycle.
  if(!validateStudioGraph(next,createVideoStudioCapabilityRegistry().asValidationMap()).ok)return project;
  const moved=new Map<string,StudioNode>();
  for(const [id,rows] of groups){
    const board=nodes.get(id)!;
    const others=project.graph.nodes.filter(n=>n.id!==id&&!rows.includes(n)).map(n=>moved.get(n.id)??n);
    // Reuse the space of the old auto-generated frame column where possible.
    const {x,y}=board.position;
    const slide=rows.every(n=>n.position.x===x+850) && !others.some(n=>
      n.position.x>x && n.position.x<x+1280 && Math.abs(n.position.y-y)<440);
    const left=slide?x:x-480;
    if(slide)moved.set(id,{...board,position:{x:x+480,y}});
    const brief=project.graph.edges.find(e=>e.targetNodeId===id&&e.targetPortId==='brief');
    const source=brief&&nodes.get(brief.sourceNodeId);
    if(slide && board.params.timedPromptHash && source?.capabilityId==='brief.input' &&
        source.position.x===x-430 && source.position.y===y &&
        !others.some(n=>n!==source && Math.abs(n.position.x-left)<430 && Math.abs(n.position.y-y)<440)){
      moved.set(source.id,{...source,position:{x:left,y}});
    }
    const place=placeShot(others.map(n=>moved.get(n.id)??n));
    const offset=slide && brief?440:0;
    // Reframe a partially clipped column only for the original automatic layout.
    const viewport=next.graph.viewport;
    const edge=left*viewport.zoom+viewport.x;
    if(slide && edge<0 && edge>-400*viewport.zoom)
      next.graph.viewport={...viewport,x:40-left*viewport.zoom};
    for(const n of rows.sort((a,b)=>a.position.y-b.position.y)){
      moved.set(n.id,{...n,position:place(left,n.position.y+offset)});
    }
  }
  next.graph.nodes=project.graph.nodes.map(n=>moved.get(n.id)??n);
  return next;
}
