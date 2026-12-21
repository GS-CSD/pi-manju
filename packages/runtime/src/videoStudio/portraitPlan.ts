import type {StudioAsset,StudioNode,VideoProject} from './model';
import type {ProjectOperation} from './patch';
import {portraitInstruction,readCharacter,characterParams,characterVisual,type ScriptCharacter} from './scriptCast';
import {shotBasis} from './timedShots';

type Id=(prefix:string)=>string;
export function portraitDraft(project:VideoProject,source:string,scriptId:string|undefined,direction:string,
  cast:ScriptCharacter[],id:Id,boardId?:string){
  const operations:ProjectOperation[]=[];
  const script=scriptId??id('node'),group=boardId??id('node');
  const origin=project.graph.nodes.find(n=>n.id===script)?.position??{x:180,y:100};
  const y=Math.max(origin.y,...project.graph.nodes.filter(n=>n.id!==script).map(n=>n.position.y+510));
  function add(nodeId:string,capabilityId:string,title:string,x:number,top:number,params:StudioNode['params']){
    operations.push({type:'addNode',node:{id:nodeId,capabilityId,title,params,position:{x:origin.x+x,y:top},
      capabilityVersion:'1',approval:'required',status:'draft',inputs:{},outputAssetIds:[]}});
  }
  function link(from:string,out:string,to:string,port:string){
    operations.push({type:'connectPorts',edge:{id:id('edge'),sourceNodeId:from,sourcePortId:out,targetNodeId:to,targetPortId:port}});
  }
  if(!scriptId)add(script,'script.write','原剧本',0,y,{prompt:source});
  const hash=shotBasis(source);
  for(const [i,actor] of cast.entries()){
    const card=id('node'),image=id('node'),top=y+i*480;
    add(card,'character.design',actor.name+' · 角色卡',470,top,{...characterParams(group,actor),castScriptId:script,
      castHash:hash,castSize:cast.length,...(i===0&&{castDirection:direction})});
    add(image,'image.generate',actor.name+' · 定妆图',950,top,{portraitOf:card,
      prompt:portraitInstruction});
    link(script,'script',card,'brief');link(card,'card',image,'prompt');
  }
  return {baseRevision:project.headRevision,summary:'先建立 '+cast.length+' 张角色卡及定妆图草稿。确认生图后，图片全部就绪才规划剧情分镜。',
    operations,affectedNodeIds:operations.flatMap(op=>op.type==='addNode'?[op.node.id]:[]),estimatedCallCount:0,missingInputs:[] as string[]};
}

export function portraitBatch(project:VideoProject,group:string){
  const {nodes,edges}=project.graph;
  const cards=nodes.filter(n=>n.capabilityId==='character.design'&&n.params.castBoardId===group&&n.params.castScriptId);
  const script=nodes.find(n=>n.id===cards[0]?.params.castScriptId);
  if(!cards.length || !script || !['script.write','brief.input'].includes(script.capabilityId))throw Error('找不到原剧本和角色卡。');
  const texts=script.outputAssetIds.map(id=>project.assetIndex[id]?.text).filter(Boolean);
  const source=texts[0]||String(script.params.prompt??'');
  const hash=shotBasis(source);
  if(texts.length>1||!source.trim()||script.providerBinding&&!['succeeded','cached'].includes(script.status))throw Error('剧本版本不明确，请重新分析。');
  const entries=cards.map(card=>{
    const actor=readCharacter(card);
    const pictures=nodes.filter(n=>n.capabilityId==='image.generate'&&n.params.portraitOf===card.id);
    const picture=pictures[0];
    if(!actor||card.params.castSize!==cards.length||card.params.castScriptId!==script.id||card.params.castHash!==hash||
       !edges.some(e=>e.sourceNodeId===script.id&&e.targetNodeId===card.id&&e.targetPortId==='brief')||
       pictures.length!==1||!edges.some(e=>e.sourceNodeId===card.id&&e.sourcePortId==='card'&&e.targetNodeId===picture.id&&e.targetPortId==='prompt'))
      throw Error('剧本、角色或定妆图连线已变化，请重新核对。');
    let asset:StudioAsset|undefined;
    if(['succeeded','cached'].includes(picture.status)){
      asset=project.assetIndex[picture.outputAssetIds[0]];
      if(picture.outputAssetIds.length!==1||asset?.kind!=='image'||!asset.uri||asset.provenance.nodeId!==picture.id)
        throw Error(actor.name+' 的定妆图来源不匹配，未继续分镜。');
    }
    return {card,picture,actor:{...actor,visual:characterVisual(project,card)},asset};
  });
  const direction=String(cards.find(c=>c.params.castDirection)?.params.castDirection??'');
  return {group,entries,source,script,direction};
}

export function readyPortraits(project:VideoProject,group:string){
  const batch=portraitBatch(project,group);
  const frames=batch.entries.map(({asset,actor},index)=>{
    if(!asset)throw Error('请先完成「'+actor.name+'」的定妆图。');
    return {asset,sequence:index+1};
  });
  return {...batch,frames};
}
