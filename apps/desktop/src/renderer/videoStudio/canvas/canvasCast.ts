import {parseShotTable, readCharacter, readTimedShot, characterVisual, type StudioAsset, type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {portraitFor} from './ScriptCast';
import {indexStoryboardFrames} from './storyboardFrames';

type CastImage = {sequence:number} & ({asset:StudioAsset} | {sourceId:string});
export type CastView = {
  id:string; name:string; description:string; visual:string; origin:string;
  shots:number[]; nodeId?:string; boardId?:string; portrait?:StudioAsset;
  views:CastImage[];
  initial:number;
};

// Legacy boards have no character nodes. Read only explicitly labelled assets
// in this board's shared settings. Shot matches are references, not portraits.
function legacyCast(boardId:string,text:string):CastView[]{
  let table;
  try{table=parseShotTable(text);}catch{return [];}
  if(!table)return [];
  const cards:CastView[]=[];
  for(const match of table.shared.matchAll(/【([^【】\n]{1,60})】([^【]*)/gu)){
    const key=match[1].trim(),visual=match[2].trim();
    const named=key.match(/^(?:人物|角色)[：:]\s*(.+)$/u);
    const asset=key.match(/^(.{1,20}?)资产\s*([A-Z0-9]*)$/u);
    if(!visual || (!named && (!asset || !/(?:人物|角色|主角|反派|机甲|机器人|兽|怪物|生物|动物|精灵|龙|人类|驾驶员)$/.test(asset[1]))))continue;
    const name=named?.[1]??asset![1];
    const shots=table.rows.flatMap((row,i)=>[row.description,row.framing,row.motion,row.analysis].some(s=>s?.includes(name))?[i+1]:[]);
    const close=shots.findIndex(seq=>/近景|特写/.test(table.rows[seq-1].framing?.split('→')[0]??''));
    cards.push({id:boardId+'-'+match.index,boardId,name:named?name:[name,asset![2]].filter(Boolean).join(' '),
      origin:'共同设定',description:'',visual,shots,views:[],initial:close>=0?close:Math.floor(shots.length/2)});
  }
  return cards;
}

export function canvasCast(project:VideoProject, canExtract=false):CastView[]{
  const {nodes}=project.graph;
  const cards:CastView[]=[];
  const boardsWithCards=new Set<string>();
  for(const node of nodes){
    if(node.capabilityId!=='character.design')continue;
    const actor=readCharacter(node);
    const boardId=actor?String(node.params.castBoardId):undefined;
    if(boardId)boardsWithCards.add(boardId);
    const output=node.outputAssetIds.map(id=>project.assetIndex[id]).find(asset=>asset?.kind==='image');
    const portrait=portraitFor(project,node).asset??(['succeeded','cached'].includes(node.status)?output:undefined);
    cards.push({id:node.id,nodeId:node.id,name:actor?.name??node.title,boardId,shots:actor?.shots??[],
      portrait,description:actor?.description??'',visual:characterVisual(project,node),origin:'角色卡',views:[],initial:0});
  }
  for(const card of project.brief.characterCards??[]){
    if(cards.some(c=>c.id===card.id))continue;
    const portrait=card.referenceAssetIds?.map(id=>project.assetIndex[id]).find(a=>a?.kind==='image');
    cards.push({id:card.id,name:card.label,description:card.description,visual:card.visualAnchors.join(' · '),
      origin:'一致性资产',portrait,shots:[],views:[],initial:0});
  }
  for(const board of nodes)if(board.capabilityId==='storyboard.plan'&&!boardsWithCards.has(board.id)){
    cards.push(...legacyCast(board.id,String(board.params.prompt??'')));
  }
  if(!cards.some(card=>card.boardId&&!card.portrait))return cards;
  const frames=indexStoryboardFrames(project,true);
  // A continuation frame is indexed by its NEXT shot in the storyboard.
  // Match it back to the original output, otherwise it can show another role.
  const stills=new Map<string,StudioAsset>();
  for(const n of nodes){
    if(n.capabilityId!=='video.generate'||typeof n.params.tailFrameId!=='string')continue;
    const image=project.assetIndex[n.params.tailFrameId];
    if(image?.kind!=='image'||image.provenance.source!=='derived')continue;
    const [parent]=image.provenance.parentAssetIds;
    if(parent && project.assetIndex[parent]?.provenance.nodeId===image.provenance.nodeId)stills.set(parent,image);
  }
  const references=new Map<string,CastImage>();
  for(const node of nodes){
    if(node.capabilityId!=='video.generate'||!['succeeded','cached'].includes(node.status))continue;
    let shot;
    try{shot=readTimedShot(node);}catch{continue;}
    const source=project.assetIndex[node.outputAssetIds[0]];
    if(shot?.role!=='video'||source?.kind!=='video'||source.provenance.nodeId!==node.id)continue;
    const {sequence,boardId}=shot;
    const key=boardId+':'+sequence;
    const asset=stills.get(source.id);
    if(asset)references.set(key,{asset,sequence});
    else if(canExtract && !references.has(key) && (source.localVideoUri??source.uri).startsWith('/api/jarvis/studio-media/'))
      references.set(key,{sourceId:source.id,sequence});
  }
  for(const card of cards){
    if(!card.boardId||card.portrait)continue;
    const wanted=card.shots[card.initial];
    for(const sequence of card.shots){
      const row=frames.get(card.boardId)?.get(sequence);
      const image=row&&!row.issue&&!row.tail?row.asset:undefined;
      if(image?.kind==='image')card.views.push({asset:image,sequence});
      else if(card.origin==='共同设定'){
        const ref=references.get(card.boardId+':'+sequence);
        if(ref)card.views.push(ref);
      }
    }
    card.initial=Math.max(0,card.views.findIndex(view=>view.sequence===wanted));
  }
  return cards;
}
