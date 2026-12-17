import type {StudioNode,VideoProject} from './model';
import type {ProjectOperation} from './patch';
import {formatShotTable,parseShotTable,timeShotTable} from './shotTable';
import {parseTimedPrompt} from './timedPrompt';
import {shotBasis} from './timedShots';
import {storyboardScenes,storyboardVideo} from './storyboardOutput';
import {shotHierarchyOperations} from './shotHierarchy';
type Id=(prefix:string)=>string;

export function promptStoryboard(project:VideoProject,request:string,id:Id,existingBoardId?:string,scriptId?:string){
  const table=parseShotTable(request)??parseTimedPrompt(request);
  if(!table)return;
  const text=formatShotTable(table);
  const rows=timeShotTable(table), duration=rows.at(-1)!.end;
  const basis=shotBasis(request.trim());
  const boards=project.graph.nodes.filter(n=>n.capabilityId==='storyboard.plan');
  const duplicate=boards.find(n=>n.params.timedPromptHash===basis||n.params.prompt===text);
  if(duplicate)return {boardId:duplicate.id,duplicate:true as const};
  const existing=boards.find(n=>n.id===existingBoardId);
  if(existingBoardId && (!existing||existing.providerBinding||existing.status!=='draft'||existing.outputAssetIds.length||parseShotTable(String(existing.params.prompt??''))))
    throw Error('此分镜表已有内容或模型绑定，未覆盖。');
  const operations:ProjectOperation[]=[];
  const title=request.match(/《([^》\n]{1,80})》/)?.[1]??'时间轴';
  const x=200, y=project.graph.nodes.length ? Math.max(...project.graph.nodes.map(n=>n.position.y))+540 : 100;
  const make=(capabilityId:string,title:string,left:number,params:StudioNode['params']):StudioNode=>({
    id:id('node'),title,capabilityId,capabilityVersion:'1',position:{x:left,y},inputs:{},params,status:'draft',approval:'required',outputAssetIds:[]});
  const onlyBoard=/只(?:要|生成|输出|做|创建)(?:一张)?分镜表|不展开/.test(request);
  const chosen=scriptId&&project.graph.nodes.find(n=>n.id===scriptId&&n.capabilityId==='script.write');
  if(scriptId&&!chosen)throw Error('请选择有效的剧本节点。');
  const source=chosen||make('script.write',title+' · 剧本',x,{prompt:request});
  const board=existing ? {...existing,params:{...existing.params,prompt:text,timedPromptHash:basis}}
    :make('storyboard.plan',title+' · '+rows.length+' 镜分镜表',(chosen?chosen.position.x:x)+(onlyBoard?480:1440),{prompt:text,timedPromptHash:basis,...(!onlyBoard&&{shotScriptId:source.id})});
  const connect=(from:StudioNode,sourcePortId:string,to:StudioNode,targetPortId:string):ProjectOperation=>({
    type:'connectPorts',edge:{id:id('edge'),sourceNodeId:from.id,sourcePortId,targetNodeId:to.id,targetPortId}});
  const staged={...project,graph:{...project.graph,nodes:project.graph.nodes.map(n=>n.id===board.id?board:n),edges:[...project.graph.edges]}};
  function append(ops:ProjectOperation[]){
    for(const op of ops){
      operations.push(op);
      if(op.type==='addNode')staged.graph.nodes.push(op.node);
      if(op.type==='connectPorts')staged.graph.edges.push(op.edge);
    }
  }
  if(existing)append([{type:'setNodeParams',nodeId:board.id,params:board.params}]);
  else {
    if(!chosen)append([{type:'addNode',node:source}]);
    append([{type:'addNode',node:board}]);
    if(onlyBoard)append([connect(source,'script',board,'brief')]);
  }
  const engine=/(?:不需要|不用|不要|无需)(?:3D|三维)?建模/i.test(request)?undefined:
    /three\.?js|webgl/i.test(request)?'three':/blender|建模/i.test(request)?'blender':undefined;
  const imagesOnly=/只(?:要|做|生成)(?:首帧|图片|文生图)/.test(request);
  if(!onlyBoard) {
    append(shotHierarchyOperations(staged,board,table,id,existing?undefined:source));
    if(!existing && engine){
      if(/逐镜建模|按镜建模|每镜独立/.test(request))append(storyboardScenes(staged,board.id,'all',engine,id).operations);
      else {
        const scene=make('model.generate',title+' · '+(engine==='three'?'Three.js':'Blender')+' 连续分镜',board.position.x+870,
          {sourceRequest:request,modelingEngine:engine,durationSeconds:Math.ceil(duration),storyboardSequence:board.id});
        append([{type:'addNode',node:scene},connect(board,'storyboard',scene,'storyboard')]);
      }
    }else if(!existing && !imagesOnly)append(storyboardVideo(staged,board.id,undefined,id).operations);
  }
  const added=operations.flatMap(op=>op.type==='addNode'?[op.node]:[]);
  const count=(cap:string)=>added.filter(n=>n.capabilityId===cap).length;
  const parts=[['storyboard.shot','分镜子节点'],['image.generate','首帧'],['video.generate','视频'],['model.generate','建模']].flatMap(([cap,label])=>count(cap)?[count(cap)+' 个'+label+'草稿']:[]);
  const summary='已识别 '+rows.length+' 镜，共 '+duration+' 秒。'+(parts.length?'应用后展开 '+parts.join('、')+'。':'')+'仅创建草稿，不提交生成。';
  const proposal={baseRevision:project.headRevision,summary,operations,estimatedCallCount:0,affectedNodeIds:[...new Set([board.id,...added.map(n=>n.id)])],missingInputs:[] as string[]};
  return {boardId:board.id,proposal,duplicate:false as const,table};
}
