import {readyPortraits} from './portraitPlan';
import {characterParams} from './scriptCast';
import type {StoryboardAnalysis} from './storyboardAnalysis';
import {applyMotionGuide,mentionsLibTV} from './motionWorkflow';
import type {DiscoveredModel} from './providerModel';
import {storyboardOperations} from './timedShotGraph';
import type {StudioNode,VideoProject} from './model';
import type {ProjectOperation} from './patch';
import {formatShotTable,parseShotTable,timeShotTable} from './shotTable';
import {parseStoryboardDocument} from './storyboardDocument';
import {parseTimedPrompt} from './timedPrompt';
import {shotBasis} from './timedShots';
import {storyboardScenes,storyboardVideo} from './storyboardOutput';
import {shotHierarchyOperations} from './shotHierarchy';
type Id=(prefix:string)=>string;

export function promptStoryboard(project:VideoProject,request:string,id:Id,existingBoardId?:string,scriptId?:string,options?:{portraitGroup?:string;useLibTV?:boolean;models?:DiscoveredModel[];guide?:string;direction?:string;analyzed?:StoryboardAnalysis}){
  const table=options?.analyzed?.table ?? (scriptId ? parseStoryboardDocument(request) : parseShotTable(request)??parseTimedPrompt(request));
  if(!table)return;
  if(!options?.analyzed)applyMotionGuide(table,options?.guide);
  const direction=options?.direction?.trim();
  const intent=direction ? direction+'\n'+request : request;
  const libtv=options?.useLibTV||mentionsLibTV(intent);
  const text=formatShotTable(table);
  const rows=timeShotTable(table), duration=rows.at(-1)!.end;
  const cast=options?.analyzed?.cast??[];
  const locked=options?.portraitGroup?readyPortraits(project,options.portraitGroup):undefined;
  if(locked && (locked.script.id!==scriptId || locked.source!==request || cast.length!==locked.entries.length ||
      cast.some((actor,i)=>actor.name!==locked.entries[i].actor.name)))throw Error('角色卡或原剧本不匹配，未生成分镜。');
  const basis=shotBasis(options?.analyzed ? JSON.stringify([scriptId,request,direction,text,...cast]) : request.trim());
  const boards=project.graph.nodes.filter(n=>n.capabilityId==='storyboard.plan');
  const duplicate=boards.find(n=>n.params.timedPromptHash===basis||(!options?.analyzed && n.params.prompt===text));
  if(duplicate)return {boardId:duplicate.id,duplicate:true as const};
  const existing=boards.find(n=>n.id===existingBoardId);
  if(existingBoardId && (!existing||existing.providerBinding||existing.status!=='draft'||existing.outputAssetIds.length||parseShotTable(String(existing.params.prompt??''))))
    throw Error('此分镜表已有内容或模型绑定，未覆盖。');
  const operations:ProjectOperation[]=[];
  const title=options?.guide?.match(/《([^》\n]{1,80})》/)?.[1]??request.match(/《([^》\n]{1,80})》/)?.[1]??'时间轴';
  const x=200, y=project.graph.nodes.length ? Math.max(...project.graph.nodes.map(n=>n.position.y))+540 : 100;
  const make=(capabilityId:string,title:string,left:number,params:StudioNode['params']):StudioNode=>({
    id:id('node'),title,capabilityId,capabilityVersion:'1',position:{x:left,y},inputs:{},params,status:'draft',approval:'required',outputAssetIds:[]});
  const onlyBoard=/只(?:要|生成|输出|做|创建)(?:一张)?分镜表|不展开/.test(intent);
  const chosen=scriptId&&project.graph.nodes.find(n=>n.id===scriptId&&n.capabilityId==='script.write');
  if(scriptId&&!chosen)throw Error('请选择有效的剧本节点。');
  const upstream=existing && project.graph.edges.find(e=>e.targetNodeId===existing.id&&['script','brief'].includes(e.targetPortId));
  const attached=existing && cast.length ? project.graph.nodes.find(n=>n.id===(existing.params.shotScriptId??upstream?.sourceNodeId)&&n.capabilityId==='script.write'):undefined;
  if(attached && !chosen && attached.params.prompt!==request)throw Error('分镜表已连接其他剧本，请选择对应剧本重新分析。');
  const source=chosen||attached||make('script.write',title+' · 剧本',existing?existing.position.x-(onlyBoard?960:1920):x,{prompt:request});
  if(existing && !chosen && !attached)source.position.y=existing.position.y;
  const board=existing ? {...existing,params:{...existing.params,prompt:text,timedPromptHash:basis}}
    :make('storyboard.plan',title+' · '+rows.length+' 镜分镜表',(chosen?chosen.position.x:x)+(onlyBoard?480:1440)+(cast.length?480:0),{prompt:text,timedPromptHash:basis,...(!onlyBoard&&{shotScriptId:source.id})});
  if(locked){
    board.id=locked.group;
    board.params.portraitGroup=locked.group;
    if(!existing){
      board.position.x=Math.max(...locked.entries.map(e=>e.picture.position.x))+(onlyBoard?480:1440);
      board.position.y=locked.entries[0].picture.position.y;
    }
  }
  if(options?.analyzed)board.params={...board.params,storyboardAnalysis:options.analyzed.analysis};
  const connect=(from:StudioNode,sourcePortId:string,to:StudioNode,targetPortId:string):ProjectOperation=>({
    type:'connectPorts',edge:{id:id('edge'),sourceNodeId:from.id,sourcePortId,targetNodeId:to.id,targetPortId}});
  const staged={...project,graph:{...project.graph,nodes:project.graph.nodes.map(n=>n.id===board.id?board:n),edges:[...project.graph.edges]}};
  function append(ops:ProjectOperation[]){
    for(const op of ops){
      operations.push(op);
      if(op.type==='addNode')staged.graph.nodes.push(op.node);
      if(op.type==='setNodeParams')staged.graph.nodes=staged.graph.nodes.map(n=>n.id===op.nodeId?{...n,params:op.params}:n);
      if(op.type==='connectPorts')staged.graph.edges.push(op.edge);
    }
  }
  if(existing){
    if(cast.length && !chosen && !attached)append([{type:'addNode',node:source}]);
    append([{type:'setNodeParams',nodeId:board.id,params:board.params}]);
    if(cast.length && onlyBoard && !upstream)append([connect(source,'script',board,'brief')]);
  }
  else {
    if(!chosen)append([{type:'addNode',node:source}]);
    append([{type:'addNode',node:board}]);
    if(onlyBoard)append([connect(source,'script',board,'brief')]);
  }
  for(const [i,actor] of cast.entries()){
    if(locked){
      const {card}=locked.entries[i];
      append([{type:'setNodeParams',nodeId:card.id,params:{...card.params,characterShots:actor.shots}},connect(card,'card',board,'characterCards')]);
      continue;
    }
    const card=make('character.design',actor.name+' · 角色卡',board.position.x-(onlyBoard?480:1440),characterParams(board.id,actor));
    card.position.y=board.position.y+i*400;
    append([{type:'addNode',node:card},connect(source,'script',card,'brief'),connect(card,'card',board,'characterCards')]);
  }
  const engineIntent = direction && /three\.?js|webgl|blender|建模/i.test(direction) ? direction : intent;
  const engine=/(?:不需要|不用|不要|无需)(?:3D|三维)?建模/i.test(engineIntent)?undefined:
    /three\.?js|webgl/i.test(engineIntent)?'three':/blender|建模/i.test(engineIntent)?'blender':undefined;
  const imagesOnly=/只(?:要|做|生成)(?:首帧|图片|文生图)/.test(intent);
  const continuous=libtv && !onlyBoard && !imagesOnly && !engine && /一镜到底|一镜直出|one[- ]shot/i.test(intent);
  const bindings=(kind:'image'|'video',preferred:string)=>{
    const candidates=options?.models?.filter(m=>m.connectionId.startsWith('libtv-cli-') &&
      m.capabilities.some(c=>c.operationId==='libtv.'+kind&&c.verified&&c.status!=='rejected'))??[];
    const requested=kind==='video'&&intent.match(/seedance[ -]*2\.([56])(?:[ -]*(flash))?/i);
    const selected=requested?candidates.find(m=>m.remoteId==='libtv-video-star-video2.'+requested[1]+(requested[2]?'-flash':'')):
      candidates.sort((a,b)=>b.displayName.length-a.displayName.length).find(m=>intent.toLowerCase().includes(m.displayName.replace(/^LibTV · /,'').trim().toLowerCase()))
      ??candidates.find(m=>m.remoteId==='libtv-'+kind+'-'+preferred);
    return selected && {connectionId:selected.connectionId,modelId:selected.remoteId,operationId:'libtv.'+kind};
  };
  const image=libtv?bindings('image','lib-image-2.6-a'):undefined;
  const video=libtv?bindings('video','star-video2.5'):undefined;
  if(!onlyBoard) {
    append(shotHierarchyOperations(staged,board,table,id,existing&&!cast.length?undefined:source));
    if(!existing && engine){
      if(/逐镜建模|按镜建模|每镜独立/.test(intent))append(storyboardScenes(staged,board.id,'all',engine,id).operations);
      else {
        const scene=make('model.generate',title+' · '+(engine==='three'?'Three.js':'Blender')+' 连续分镜',board.position.x+870,
          {sourceRequest:request,modelingEngine:engine,durationSeconds:Math.ceil(duration),storyboardSequence:board.id});
        append([{type:'addNode',node:scene},connect(board,'storyboard',scene,'storyboard')]);
      }
    }else if(!existing && continuous){
      const clip=make('video.generate',title+' · 连续运镜',board.position.x+870,
        {continuousBoardId:board.id,duration,image_mode:'reference_image',prompt:'按分镜表中的时间、画面、机位与动作连续拍摄。'});
      if(video)clip.providerBinding=video;
      append([{type:'addNode',node:clip},connect(board,'storyboard',clip,'prompt')]);
    }else if(!existing && !imagesOnly && image && video && /^libtv-video-(star-video2\.[56](-flash)?|kling-v4-5)$/.test(video.modelId)){
      append(storyboardOperations(staged,board.id,{image,video,adapter:'libtv-video',chainFromTail:true},id).operations);
    }else if(!existing && !imagesOnly)append(storyboardVideo(staged,board.id,undefined,id).operations);
    if(image && !existing){
      for(const op of operations)if(op.type==='addNode'&&op.node.capabilityId==='image.generate'&&!op.node.providerBinding)
        op.node.providerBinding=image;
    }
  }
  const added=operations.flatMap(op=>op.type==='addNode'?[op.node]:[]);
  const count=(cap:string)=>added.filter(n=>n.capabilityId===cap).length;
  const parts=[['character.design','角色卡'],['storyboard.shot','分镜子节点'],['image.generate','首帧'],['video.generate','视频'],['model.generate','建模']].flatMap(([cap,label])=>count(cap)?[count(cap)+' 个'+label+'草稿']:[]);
  const summary=(options?.analyzed?'模型规划了 ':'已识别 ')+rows.length+' 镜，共 '+duration+' 秒。'+(parts.length?'应用后展开 '+parts.join('、')+'。':'')+(continuous?'先按顺序准备各阶段参考图，再把全部画面和运镜交给一条连续视频。':'')+
    (libtv?'使用 LibTV CLI。':'')+'仅创建草稿，不提交生成。';
  const proposal={baseRevision:project.headRevision,summary,operations,estimatedCallCount:0,affectedNodeIds:[...new Set([board.id,...added.map(n=>n.id)])],missingInputs:[] as string[]};
  return {boardId:board.id,proposal,duplicate:false as const,table};
}
