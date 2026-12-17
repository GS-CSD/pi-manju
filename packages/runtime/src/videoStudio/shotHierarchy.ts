import type {StudioNode,VideoProject,JsonObject} from './model';
import {type ShotTable,formatShotTable,parseShotTable} from './shotTable';
import type {ProjectOperation} from './patch';
import {isFrameInput,legacyFrameLink} from './frameLinks';
import {readTimedShot,shotBasis,shotImagePrompt} from './timedShots';

type Id=(prefix:string)=>string;
export const isLocalShot=(n:StudioNode)=>n.capabilityId==='storyboard.text'||n.capabilityId==='storyboard.shot';

export function shotRowParams(boardId:string,sequence:number,row:ShotTable['rows'][number]){
  return {boardId,sequence,duration:row.duration,framing:row.framing??'',motion:row.motion,analysis:row.analysis??'',source:row.source};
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
    if(!pictures.has(sequence)){
      for(const port of ['characterCards','sceneCards']){
        if(board.inputs[port]?.length)frame.inputs[port]=structuredClone(board.inputs[port]);
        for(const e of edges.filter(e=>e.targetNodeId===board.id&&e.targetPortId===port))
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
         e.targetNodeId===n.id&&!ids.has(e.sourceNodeId)&&e.sourceNodeId!==script.id))
      throw Error('删除的镜头有已绑定模型、结果或下游连线，请先核对对应节点。');
    ops.push({type:'removeNode',nodeId:n.id});
  }
  return ops;
}

/** Synchronize edits on the project's private patch copy. The sheet is also
 * stored as text for exporting and for older project readers. */
export function syncShotRows(project:VideoProject,board:StudioNode,table:ShotTable){
  let ms=0;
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
    const row=table.rows[tag.sequence-1];if(!row)continue;
    const prompt=shotImagePrompt(table.shared,row);
    if(tag.basis!==shotBasis(prompt)){
      if(shotBasis(String(n.params.prompt))!==tag.basis&&n.params.prompt!==prompt)
        throw Error('第 '+tag.sequence+' 镜首帧有独立修改，请先核对图片提示词。');
      n.params.prompt=prompt;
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
