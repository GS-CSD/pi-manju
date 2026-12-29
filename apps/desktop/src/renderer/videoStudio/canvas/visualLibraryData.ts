import {readTimedShot,assertTimedShotCurrent,applyProjectPatch,incompatibleVideoFrames,assertVisualLocks,type VideoProject,type VisualConsistencyCard,type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {independentMedia} from './mediaPresets';

export const libraries={characterCards:'角色',sceneCards:'场景',styleCards:'风格'};
export type Shelf=keyof typeof libraries;
export function cards(p:VideoProject,key:Shelf){
  return (key==='styleCards'?p.graph.styleCards:p.brief[key])??[];
}
export function replaceCards(p:VideoProject,key:Shelf,list:VisualConsistencyCard[]){
  if(list.length>({characterCards:100,sceneCards:200,styleCards:50})[key])throw Error('此类别已达项目容量上限。');
  return key==='styleCards'?{...p,graph:{...p.graph,styleCards:list}}:{...p,brief:{...p.brief,[key]:list}};
}

export function lockCard(p:VideoProject,key:Shelf,card:VisualConsistencyCard,ids:string[],
  capabilities:Parameters<typeof applyProjectPatch>[2],options:Parameters<typeof applyProjectPatch>[3],videoRef?:string,boardId?:string){
  const targets=new Set(ids);
  if(!targets.size||targets.size>30)throw Error('请选择 1 至 30 个独立图片或视频草稿。');
  const refs=[...new Set(card.referenceAssetIds??[])];
  if(refs.length>6||refs.some(id=>p.assetIndex[id]?.kind!=='image'))throw Error('参考图缺失或超过 6 张。');
  const snapshots=new Map<string,{text:string;references:string[];positions:number[]}>();
  const ops:ProjectOperation[]=[];
  for(const id of targets){
    const n=p.graph.nodes.find(node=>node.id===id);
    const shot=boardId&&n?readTimedShot(n):undefined;
    const controlled=!!boardId&&shot?.boardId===boardId&&shot.role==='image'&&n?.capabilityId==='image.generate';
    if(!n||!(boardId?controlled:independentMedia(n))||n.status!=='draft'||n.approval!=='required'||n.jobId||n.outputAssetIds.length)
      throw Error('请只选尚未提交的独立图片或视频草稿。');
    if(controlled)assertTimedShotCurrent(p,n);
    if(n.visualLocks?.some(lock=>lock.cardId===card.id))throw Error('选区已有节点锁定此设定。');
    if((n.visualLocks?.length??0)>=12)throw Error('每个节点最多锁定 12 项。');
    const video=n.capabilityId==='video.generate';
    if(video&&refs.length&&(!videoRef||!refs.includes(videoRef)))throw Error('为视频草稿选择一个参考视角。');
    if(video&&refs.length&&(incompatibleVideoFrames(n)||p.graph.edges.some(e=>e.targetNodeId===id&&e.targetPortId==='image')))
      throw Error('已有首尾帧、接续约定或上游图片，请先核对。未替换原输入。');
    const references=video&&videoRef&&refs.length?[videoRef]:refs;
    const port=video?'image':'reference';
    const bindings=[...(n.inputs[port]??[])];
    const positions=references.map(assetId=>{
      const index=bindings.findIndex(b=>b.kind==='asset'&&b.assetId===assetId);
      return index<0?bindings.push({kind:'asset',assetId})-1:index;
    });
    if(shot&&shot.sequence>1&&bindings.length>5)throw Error('从第二镜起需为上一镜预留一张参考图。');
    if(bindings.length>(video?1:6))throw Error(video?'已有其他视频参考图，未替换原输入。':'节点已有参考图，合计超过 6 张。');
    const anchors=card.visualAnchors.flatMap(anchor=>{
      const match=/^参考图 (\d+) · (.+)$/.exec(anchor);
      if(!match)return [anchor];
      const position=references.indexOf(refs[Number(match[1])-1]);
      if(controlled)return position<0?[]:['参考视角 · '+match[2]];
      return position<0?[]:['参考图 '+(positions[position]+1)+' · '+match[2]];
    });
    const text='【'+libraries[key]+' · '+card.label+'】'+[card.description,...anchors].join('；');
    snapshots.set(id,{text,references,positions});
    const prior=String(n.params.prompt??'');
    if(controlled&&prior.includes(text))throw Error('分镜已有相同设定，请先核对。');
    const prompt=prior.includes(text)?prior:[prior,text].filter(Boolean).join('\n');
    if(prompt.length>2000)throw Error('锁定后描述超过 2000 字，请精简。');
    const mode:Record<string,string>=video&&references.length?{image_mode:'reference_image'}:{};
    if(prompt!==prior||mode.image_mode&&n.params.image_mode!==mode.image_mode)
      ops.push({type:'setNodeParams',nodeId:id,params:{...n.params,prompt,...mode}});
    if(bindings.length!==(n.inputs[port]??[]).length)ops.push({type:'setNodeInput',nodeId:id,portId:port,bindings});
  }
  const next=ops.length?applyProjectPatch(p,{baseRevision:p.headRevision,operations:ops},capabilities,options).project:
    {...structuredClone(p),headRevision:options.revisionId,updatedAt:options.now};
  for(const n of next.graph.nodes)if(targets.has(n.id)){
    n.visualLocks=[...n.visualLocks??[],{cardId:card.id,...snapshots.get(n.id)!}];
    assertVisualLocks(next,n);
  }
  return next;
}
export function releaseCard(p:VideoProject,cardId:string,ids:string[]){
  if(p.graph.nodes.some(n=>ids.includes(n.id)&&n.params.timedShot&&n.visualLocks?.some(l=>l.cardId===cardId)))
    throw Error('受控分镜请从分镜批改中解锁。');
  const nodes=p.graph.nodes.map(n=>ids.includes(n.id)&&n.visualLocks?
    {...n,visualLocks:n.visualLocks.filter(lock=>lock.cardId!==cardId)}:n);
  return {...p,graph:{...p.graph,nodes}};
}
