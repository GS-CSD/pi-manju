import {shotCardEdges,boardCharacters,readCharacter} from './scriptCast';
import type {StudioNode,VideoProject,JsonObject} from './model';
import {type ShotTable,formatShotTable,parseShotTable} from './shotTable';
import type {ProjectOperation} from './patch';
import {isFrameInput,legacyFrameLink} from './frameLinks';
import {readTimedShot,shotBasis,shotImagePrompt,matchesImageBasis} from './timedShots';

type Id=(prefix:string)=>string;
export const isLocalShot=(n:StudioNode)=>n.capabilityId==='storyboard.text'||n.capabilityId==='storyboard.shot';

export function shotRowParams(boardId:string,sequence:number,row:ShotTable['rows'][number]){
  return {boardId,sequence,duration:row.duration,framing:row.framing??'',motion:row.motion,action:row.action??'',analysis:row.analysis??'',source:row.source};
}

// Match rows by their visible content. An edit keeps its slot, while moving,
// copying or deleting a row must carry the original cast and portrait links.
function castOrder(previous:ShotTable, next:ShotTable) {
  const key=(r:ShotTable['rows'][number])=>JSON.stringify([r.description,r.framing,r.motion,r.action,r.analysis,r.duration]);
  const indices=new Map<string,number[]>();
  previous.rows.forEach((row,i)=>{
    const k=key(row);
    indices.set(k,[...indices.get(k)??[],i+1]);
  });
  const used=new Set<number>();
  const order=next.rows.map(row=>{
    const matches=indices.get(key(row));
    const seq=matches?.find(n=>!used.has(n))??matches?.[0];
    if(seq)used.add(seq);
    return seq;
  });
  return order.map((seq,i)=>seq??(!used.has(i+1)?i+1:0));
}

/** Build local text and composite nodes around the real, independently bound image nodes. */
export function shotHierarchyOperations(project:VideoProject,board:StudioNode,table:ShotTable,id:Id,script?:StudioNode){
  const ops:ProjectOperation[]=[];
  const {nodes,edges}=project.graph;
  const add=(capabilityId:string,title:string,x:number,y:number,params:JsonObject)=>{
    const node:StudioNode={id:id('node'),capabilityId,title,position:{x,y},params,capabilityVersion:'1',
      approval:'required',status:'draft',inputs:{},outputAssetIds:[]};
    ops.push({type:'addNode',node});return node;
  };
  const connect=(from:StudioNode,sourcePortId:string,to:StudioNode,targetPortId:string)=>{
    const current=edges.filter(e=>e.targetNodeId===to.id&&e.targetPortId===targetPortId);
    if(current.some(e=>e.sourceNodeId===from.id&&e.sourcePortId===sourcePortId))return;
    if(current.length&&targetPortId!=='shots')throw Error('「'+to.title+'」已有其他输入，请先核对连线。');
    ops.push({type:'connectPorts',edge:{id:id('edge'),sourceNodeId:from.id,sourcePortId,targetNodeId:to.id,targetPortId}});
  };
  const {x,y}=board.position;
  const existing=edges.find(e=>e.targetNodeId===board.id&&['brief','script'].includes(e.targetPortId));
  const upstream=nodes.find(n=>n.id===existing?.sourceNodeId);
  script??=nodes.find(n=>n.id===board.params.shotScriptId);
  if(script&&script.capabilityId!=='script.write')throw Error('上游必须是剧本节点。');
  if(board.params.shotScriptId&&!script)throw Error('原剧本节点已删除，请先恢复原剧本。');
  if(!script && upstream?.capabilityId==='script.write')script=upstream;
  if(!script){
    script=add('script.write','分镜剧本',x-1440,y,{prompt:upstream?.params.prompt||formatShotTable(table)});
    if(upstream&&existing)connect(upstream,existing.sourcePortId,script,'brief');
  }
  if(existing)ops.push({type:'disconnectPorts',edgeId:existing.id});
  if(board.params.shotScriptId!==script.id)ops.push({type:'setNodeParams',nodeId:board.id,
    params:{...board.params,shotScriptId:script.id,prompt:formatShotTable(table)}});
  const pictures=new Map<number,StudioNode>();
  for(const n of nodes){
    if(n.capabilityId!=='image.generate')continue;
    const tag=readTimedShot(n);
    if(tag?.boardId!==board.id)continue;
    if(pictures.has(tag.sequence))throw Error('第 '+tag.sequence+' 镜首帧重复。');
    pictures.set(tag.sequence,n);
  }
  const actors=boardCharacters(project,board.id);
  const actorIds=new Set(actors.map(n=>n.id));
  const portraits=new Set(nodes.filter(n=>n.capabilityId==='image.generate' && typeof n.params.portraitOf==='string' &&
    actorIds.has(n.params.portraitOf)).map(n=>n.id));
  const previous=actors.length && parseShotTable(String(nodes.find(n=>n.id===board.id)?.params.prompt??''));
  const order=previous?castOrder(previous,table):undefined;
  if(order)for(const actor of actors){
    const before=readCharacter(actor)!.shots;
    const after=order.flatMap((original,i)=>before.includes(original)?[i+1]:[]);
    if(JSON.stringify(before)!==JSON.stringify(after))ops.push({type:'setNodeParams',nodeId:actor.id,params:{...actor.params,characterShots:after}});
  }
  const children=nodes.filter(n=>isLocalShot(n)&&n.params.boardId===board.id);
  let start=0;
  for(const [index,row] of table.rows.entries()){
    const sequence=index+1,label='镜 '+String(sequence).padStart(2,'0'),top=y+index*840;
    const find=(type:string)=>children.find(n=>n.capabilityId===type&&n.params.sequence===sequence);
    const text=find('storyboard.text')??add('storyboard.text',label+' · 文本',x-960,top,{boardId:board.id,sequence,prompt:row.description});
    const prompt=shotImagePrompt(table.shared,row);
    const frame=pictures.get(sequence)??add('image.generate',label+' · 首帧',x-960,top+420,
      {prompt,timedShot:{role:'image',boardId:board.id,sequence,order:sequence,part:1,total:table.rows.length,
        start,duration:row.duration,request:0,basis:shotBasis(prompt)}});
    start=Math.round((start+row.duration)*1000)/1000;
    const original=order?.[index]??sequence;
    const cards=shotCardEdges(project,board.id,original);
    const cast=cards.filter(e=>e.targetPortId==='characterCards'&&actorIds.has(e.sourceNodeId));
    const portraitLinks=portraits.size?edges.filter(e=>e.targetNodeId===pictures.get(original)?.id &&
      e.targetPortId==='reference' && portraits.has(e.sourceNodeId)):[];
    if(!pictures.has(sequence)){
      for(const edge of cast){
        const portrait=nodes.find(n=>portraits.has(n.id)&&n.params.portraitOf===edge.sourceNodeId&&
          ['succeeded','cached'].includes(n.status)&&edges.some(e=>e.sourceNodeId===edge.sourceNodeId&&e.targetNodeId===n.id&&e.targetPortId==='prompt'));
        if(portrait&&!portraitLinks.some(e=>e.sourceNodeId===portrait.id))
          portraitLinks.push({...edge,sourceNodeId:portrait.id,sourcePortId:'image',targetPortId:'reference'});
      }
      for(const port of ['characterCards','sceneCards']){
        if(board.inputs[port]?.length)frame.inputs[port]=structuredClone(board.inputs[port]);
        for(const e of cards.filter(e=>e.targetPortId===port))
          ops.push({type:'connectPorts',edge:{...e,id:id('edge'),targetNodeId:frame.id}});
      }
    }else if(!board.params.shotScriptId){
      ops.push({type:'moveNode',nodeId:frame.id,position:{x:x-960,y:top+420}});
    }
    const child=find('storyboard.shot')??add('storyboard.shot',label+' · 分镜',x-480,top+210,shotRowParams(board.id,sequence,row));
    for(const e of edges)if(isFrameInput(e,frame.id,board.id)||legacyFrameLink(e,frame.id,board.id))
      ops.push({type:'disconnectPorts',edgeId:e.id});
    connect(script,'script',text,'script');
    connect(script,'script',frame,'prompt');
    for(const target of [child,frame]){
      const required=target===child?cast:[...cast,...portraitLinks];
      const current=edges.filter(e=>e.targetNodeId===target.id &&
        ((e.targetPortId==='characterCards'&&actorIds.has(e.sourceNodeId))||
         (e.targetPortId==='reference'&&portraits.has(e.sourceNodeId))));
      for(const e of current)if(!required.some(r=>r.sourceNodeId===e.sourceNodeId))
        ops.push({type:'disconnectPorts',edgeId:e.id});
      for(const e of required){
        if(target===frame&&!pictures.has(sequence)&&e.targetPortId==='characterCards')continue;
        if(!current.some(c=>c.sourceNodeId===e.sourceNodeId))
          ops.push({type:'connectPorts',edge:{...e,id:id('edge'),targetNodeId:target.id}});
      }
    }
    connect(text,'text',child,'text');
    connect(frame,'image',child,'image');
    connect(child,'shot',board,'shots');
  }
  // A shorter table may drop empty generated branches. Never remove paid data or custom links.
  const extra=[...children.filter(n=>Number(n.params.sequence)>table.rows.length),
    ...[...pictures].filter(([seq])=>seq>table.rows.length).map(([,n])=>n)];
  const ids=new Set(extra.map(n=>n.id));
  for(const n of extra){
    if(n.status!=='draft'||n.outputAssetIds.length||n.jobId||n.providerBinding||
       (n.capabilityId==='image.generate'&&readTimedShot(n)?.basis!==shotBasis(String(n.params.prompt)))||
       edges.some(e=>e.sourceNodeId===n.id&&!ids.has(e.targetNodeId)&&e.targetNodeId!==board.id||
         e.targetNodeId===n.id&&!ids.has(e.sourceNodeId)&&e.sourceNodeId!==script.id&&!actorIds.has(e.sourceNodeId)&&!portraits.has(e.sourceNodeId)))
      throw Error('删除的镜头有已绑定模型、结果或下游连线，请先核对对应节点。');
    ops.push({type:'removeNode',nodeId:n.id});
  }
  return ops;
}

/** Synchronize edits on the project's private patch copy. The sheet is also
 * stored as text for exporting and for older project readers. */
export function syncShotRows(project:VideoProject,board:StudioNode,table:ShotTable){
  let ms=0;
  const prior=parseShotTable(String(board.params.prompt));
  const order=prior?castOrder(prior,table):undefined;
  const starts=table.rows.map(r=>{const start=ms/1000;ms+=Math.round(r.duration*1000);return start;});
  for(const n of project.graph.nodes){
    if(isLocalShot(n)&&n.params.boardId===board.id){
      const seq=Number(n.params.sequence),row=table.rows[seq-1];
      if(!row)continue;
      if(n.capabilityId==='storyboard.text')n.params.prompt=row.description;
      else Object.assign(n.params,shotRowParams(board.id,seq,row));
    }
    if(n.capabilityId!=='image.generate')continue;
    const tag=readTimedShot(n);
    if(!tag||tag.boardId!==board.id)continue;
    const row=table.rows[tag.sequence-1];
    if(n.visualLocks?.length&&(!row||order?.[tag.sequence-1]!==tag.sequence))
      throw Error('第 '+tag.sequence+' 镜已锁定视觉设定，请先解锁再调整镜头顺序。');
    if(!row)continue;
    const prompt=shotImagePrompt(table.shared,row);
    if(tag.basis!==shotBasis(prompt)){
      // Preserve the exact locked suffix only when the original row has no independent edits.
      const suffix=(n.visualLocks??[]).map(lock=>'\n'+lock.text).join('');
      const current=String(n.params.prompt);
      if(suffix&&current.endsWith(suffix)&&shotBasis(current.slice(0,-suffix.length))===tag.basis){
        if(prompt.length+suffix.length>2000)throw Error('分镜描述和锁定设定合计超过 2000 字。');
        n.params.prompt=prompt+suffix;
      }else if(shotBasis(current)===tag.basis)n.params.prompt=prompt;
      else if(n.params.prompt!==prompt && !matchesImageBasis(tag.basis,table.shared,row))
        throw Error('第 '+tag.sequence+' 镜首帧有独立修改，请先核对图片提示词。');
    }
    n.params.timedShot={...tag,basis:shotBasis(prompt),total:table.rows.length,start:starts[tag.sequence-1],duration:row.duration};
  }
}

export function editShotText(board:StudioNode,text:StudioNode,value:string){
  const table=parseShotTable(String(board.params.prompt));
  const row=table?.rows[Number(text.params.sequence)-1];
  if(!table||!row)throw Error('找不到对应的分镜行。');
  row.description=value;
  return formatShotTable(table);
}
