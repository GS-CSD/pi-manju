import {uploadedModelFrame} from './storyboardModeling';
import type { StudioNode, VideoProject, ProviderBinding } from './model';
import type { ProjectOperation } from './patch';
import { directVideoShots } from './directVideoShots';
import { readTimedShot, shotBasis, storyboardSource, storyboardTable, readyShotFrame } from './timedShots';
import { timeShotTable } from './shotTable';
import { videoSubmissionDurations } from './videoDuration';

type Id = (prefix:string)=>string;
type VideoRoute = {binding:Required<ProviderBinding>;manifestId:string};
export type BoardModelEngine = 'three'|'blender';

function source(project:VideoProject, boardId:string) {
  const board=project.graph.nodes.find(n=>n.id===boardId);
  if(!board)throw Error('分镜表不存在。');
  const {text,generated}=storyboardSource(project,board);
  return {board,table:storyboardTable(text,generated)};
}

function nextPosition(project:VideoProject, board:StudioNode) {
  const x=board.position.x+850;
  let y=board.position.y;
  for(const node of project.graph.nodes.filter(n=>n.position.x<x+430 && x<n.position.x+(n.capabilityId==='storyboard.plan'?850:430))
    .sort((a,b)=>a.position.y-b.position.y)){
    if(Math.abs(node.position.y-y)<440)y=node.position.y+440;
  }
  return {x,y};
}

function connect(boardId:string,targetNodeId:string,targetPortId:string,id:Id):ProjectOperation {
  return {type:'connectPorts',edge:{id:id('edge'),sourceNodeId:boardId,sourcePortId:'storyboard',targetNodeId,targetPortId}};
}

/** Each modeling task gets its own goal. Keep already authored scenes immutable on a revised board. */
export function storyboardScenes(project:VideoProject,boardId:string,selection:number|'all',engine:BoardModelEngine,id:Id) {
  const {board,table}=source(project,boardId);
  const rows=timeShotTable(table,selection==='all'?undefined:selection);
  const operations:ProjectOperation[]=[], nodeIds:string[]=[];
  const occupied={...project,graph:{...project.graph,nodes:[...project.graph.nodes]}};
  for(const row of rows){
    if(selection!=='all' && selection!==row.sequence)continue;
    const uploaded=uploadedModelFrame(board,row,row.sequence,table.shared,project);
    const frame=uploaded?undefined:readyShotFrame(project,board,table,row.sequence);
    const frameAssetId=uploaded?.id??frame?.assetId;
    const label=String(row.sequence).padStart(2,'0');
    const engineName=engine==='three'?'Three.js':'Blender';
    const durationSeconds=Math.ceil(row.duration);
    const sourceRequest=[
      `用 ${engineName} 创作第 ${label} 镜，独立完成本镜建模与连续运镜。`,
      `成片时间 ${row.start}–${row.end} 秒，本镜时长 ${row.duration} 秒。输出 ${durationSeconds} 秒，${project.renderSettings.width}×${project.renderSettings.height}，${project.renderSettings.fps} fps。`,
      durationSeconds!==row.duration && '按本镜实际时长完成动作，剩余时间保持末帧，交付时裁去余量。',
      table.shared && '共同设定：'+table.shared, row.framing && '景别：'+row.framing,
      '画面：'+row.description, row.action && '动作与对白：'+row.action, row.motion && '运镜：'+row.motion,
      row.analysis && '镜头分析：'+row.analysis,
      frameAssetId && '按本镜参考图的主体造型、比例、材质和光线建模。'
    ].filter(Boolean).join('\n');
    if(sourceRequest.length>20000)throw Error(`第 ${label} 镜内容太长，请精简后再建模。`);
    const basis=shotBasis(JSON.stringify([sourceRequest,frameAssetId]));
    const prior=project.graph.nodes.find(n=>{
      const link=n.params.storyboardScene;
      return n.capabilityId==='model.generate' && link && typeof link==='object' && !Array.isArray(link)
        && link.boardId===board.id && link.sequence===row.sequence && link.engine===engine && link.basis===basis &&
        project.graph.edges.some(e=>e.sourceNodeId===board.id && e.sourcePortId==='storyboard' && e.targetNodeId===n.id && e.targetPortId==='storyboard')
        && (!frame || project.graph.edges.some(e=>e.sourceNodeId===frame.nodeId && e.targetNodeId===n.id && e.targetPortId==='image'));
    });
    if(prior){nodeIds.push(prior.id);continue;}
    const node:StudioNode={id:id('node'),title:`镜 ${label} · ${engineName} 建模`,capabilityId:'model.generate',capabilityVersion:'1',
      position:nextPosition(occupied,board), inputs:uploaded?{image:[{kind:'asset',assetId:uploaded.id}]}:{},params:{sourceRequest,durationSeconds,modelingEngine:engine,
        storyboardScene:{boardId,sequence:row.sequence,start:row.start,duration:row.duration,engine,basis,...(frameAssetId && {frameAssetId})}},
      status:'draft',approval:'required',outputAssetIds:[]};
    occupied.graph.nodes.push(node);nodeIds.push(node.id);
    operations.push({type:'addNode',node},connect(boardId,node.id,'storyboard',id));
    if(frame)operations.push({type:'connectPorts',edge:{id:id('edge'),sourceNodeId:frame.nodeId,sourcePortId:'image',targetNodeId:node.id,targetPortId:'image'}});
  }
  return {operations,nodeIds};
}

/** An unbound node is a real graph input. Splitting waits for a known provider duration contract. */
export function storyboardVideo(project:VideoProject,boardId:string,route:VideoRoute|undefined,id:Id,chainFromTail=true) {
  const {board,table}=source(project,boardId);
  const rows=timeShotTable(table);
  if(route?.manifestId==='dashscope-wan27-t2v')chainFromTail=false;
  const previous=project.graph.nodes.find(n=>{
    if(n.capabilityId!=='video.generate')return false;
    const tag=readTimedShot(n);
    return tag ? tag.boardId===boardId && tag.order===1 : project.graph.edges.some(e=>e.sourceNodeId===boardId && e.targetNodeId===n.id && e.targetPortId==='prompt');
  });
  if(previous && (previous.params.timedShot || previous.params.storyboardInput!==boardId || previous.providerBinding || !route)){
    return {operations:[] as ProjectOperation[],nodeId:previous.id};
  }
  if(route && ['dashscope-wan27-i2v','minimax-hailuo'].includes(route.manifestId)){
    const missing=rows.find(row=>(!chainFromTail || row.sequence===1) && !(chainFromTail && uploadedModelFrame(board,row,row.sequence,table.shared,project)) && !readyShotFrame(project,board,table,row.sequence));
    if(missing)throw Error(`第 ${missing.sequence} 镜缺少首帧，请补图或选择支持文生视频的模型。`);
  }
  if(route && route.manifestId==='dashscope-wan27-t2v' && rows.some(row=>
      uploadedModelFrame(board,row,row.sequence,table.shared,project) || readyShotFrame(project,board,table,row.sequence)))
    throw Error('当前模型仅支持文生视频，已有首帧请改选支持图片的模型。');
  if(previous && route){
      const bound={...previous,providerBinding:route.binding};
      const split=directVideoShots(project,bound,videoSubmissionDurations(route.manifestId,route.binding.modelId,true),id,chainFromTail);
      if(!split)throw Error('请先核对分镜与视频模型。');
      const operations:ProjectOperation[]=[{type:'bindProvider',nodeId:previous.id,binding:route.binding},...split.operations];
      return {operations,nodeId:previous.id};
  }
  const node:StudioNode={id:id('node'),title:route?'镜 01 · 视频 1':'分镜视频 · '+board.title.slice(0,80),capabilityId:'video.generate',capabilityVersion:'1',
    position:nextPosition(project,board),inputs:{},params:{storyboardInput:boardId,chainFromTail},
    ...(route && {providerBinding:route.binding}),status:'draft',approval:'required',outputAssetIds:[]};
  const edge={id:id('edge'),sourceNodeId:boardId,sourcePortId:'storyboard',targetNodeId:node.id,targetPortId:'prompt'};
  const operations:ProjectOperation[]=[{type:'addNode',node},{type:'connectPorts',edge}];
  if(route){
    const staged={...project,graph:{...project.graph,nodes:[...project.graph.nodes,node],edges:[...project.graph.edges,edge]}};
    const durations=videoSubmissionDurations(route.manifestId,route.binding.modelId,true);
    const split=directVideoShots(staged,node,durations,id,chainFromTail);
    if(!split)throw Error('无法按所选视频模型拆分，请先核对分镜。');
    operations.push(...split.operations);
  }
  return {operations,nodeId:node.id};
}
