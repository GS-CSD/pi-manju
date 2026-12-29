import {useState} from 'react';
import {
  applyProjectPatch,assertTimedShotCurrent,assertVisualLocks,shotBranches,shotBasis,readTimedShot,
  type ProjectOperation,type StudioNode,type VideoProject
} from '@jarvis/runtime/videoStudio/browser';
import {cards,libraries,lockCard} from './visualLibraryData';

type Change={board:StudioNode;selected:number[];cardId:string;remove:boolean};
const shelves=['characterCards','sceneCards'] as const;

export function bindShotVisual(p:VideoProject,{board,selected,cardId,remove}:Change,
  capabilities:Parameters<typeof applyProjectPatch>[2],options:Parameters<typeof applyProjectPatch>[3]){
  if(!selected.length||selected.length>30||!board.params.shotScriptId||board.providerBinding||board.outputAssetIds.length||
     !p.graph.nodes.includes(board))throw Error('请选择当前本地分镜表的 1 至 30 镜。');
  const branches=shotBranches(p,board);
  const targets=selected.map(i=>{
    const frame=branches?.get(i+1)?.image;
    if(!frame||frame.jobId||frame.outputAssetIds.length||frame.status!=='draft'||frame.approval!=='required')
      throw Error('第 '+(i+1)+' 镜首帧不是待审批草稿，未更改任何镜头。');
    assertTimedShotCurrent(p,frame);
    assertVisualLocks(p,frame);
    const suffix=(frame.visualLocks??[]).map(l=>'\n'+l.text).join('');
    const value=String(frame.params.prompt);
    if(!value.endsWith(suffix)||shotBasis(value.slice(0,value.length-suffix.length))!==readTimedShot(frame)?.basis)
      throw Error('第 '+(i+1)+' 镜有独立修改，请先核对首帧。');
    return frame;
  });
  const shelf=shelves.find(key=>cards(p,key).some(c=>c.id===cardId));
  if(!shelf)throw Error('请先从视觉库保存角色或场景。');
  const card=cards(p,shelf).find(c=>c.id===cardId)!;
  const changed=targets.filter(n=>!!n.visualLocks?.some(l=>l.cardId===cardId)===remove);
  if(!changed.length)throw Error(remove?'所选镜头未锁定该设定。':'所选镜头已锁定该设定。');
  if(!remove)return lockCard(p,shelf,card,changed.map(n=>n.id),capabilities,options,undefined,board.id);

  const copy=structuredClone(p), operations:ProjectOperation[]=[];
  for(const frame of changed){
    const node=copy.graph.nodes.find(n=>n.id===frame.id)!;
    const locks=node.visualLocks!;
    const prompt=String(node.params.prompt);
    const base=prompt.slice(0,prompt.length-locks.reduce((len,l)=>len+l.text.length+1,0));
    node.visualLocks=locks.filter(l=>l.cardId!==cardId);
    operations.push({type:'setNodeParams',nodeId:node.id,params:{...node.params,
      prompt:[base,...node.visualLocks.map(l=>l.text)].join('\n')}});
  }
  return applyProjectPatch(copy,{baseRevision:p.headRevision,operations},capabilities,options).project;
}

export type ShotBinding=(change:Change)=>void;

export function ShotVisuals({project,board,selected,locked,bind}:{
  project:VideoProject;board:StudioNode;selected:number[];locked:boolean;bind:ShotBinding;
}){
  const [id,setId]=useState('');
  const [error,setError]=useState('');
  const choices=shelves.flatMap(key=>cards(project,key).map(c=>({id:c.id,label:libraries[key]+' · '+c.label})));
  let branches:ReturnType<typeof shotBranches>;
  try{branches=shotBranches(project,board);}
  catch{return <p role="alert">分镜连线不完整，请先同步分镜节点。</p>;}
  const selectedId=choices.find(c=>c.id===id)?.id??choices[0]?.id;
  function change(remove:boolean){
    if(!selectedId||locked)return;
    try{bind({board,selected,cardId:selectedId,remove});setError('');}
    catch(e){setError((e as Error).message);}
  }
  return <details>
    <summary>角色与场景 · 检查连续性</summary>
    <small>只修改勾选的待审批首帧。解锁会移除固定描述，已添加的参考图保留。请核对有意换景。</small>
    {!choices.length?<p>先到画布编辑 → 视觉库保存角色或场景。</p>:<>
      <select aria-label="分镜视觉设定" value={selectedId} onChange={e=>{setId(e.target.value);setError('');}}>
        {choices.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      <div>{[false,true].map(remove=><button key={String(remove)} type="button" disabled={locked||!selected.length||selected.length>30}
        onClick={()=>change(remove)}>{remove?'解锁':'锁定'}所选首帧</button>)}</div>
      {error&&<p role="alert">{error}</p>}
      {!branches?<p>请先同步分镜节点。</p>:choices.map(c=>{
        const frames=[...branches.entries()].sort(([a],[b])=>a-b);
        const has=frames.filter(([,b])=>b.image.visualLocks?.some(l=>l.cardId===c.id));
        if(!has.length&&c.id!==selectedId)return null;
        const missing=frames.filter(([,b])=>!b.image.visualLocks?.some(l=>l.cardId===c.id)).map(([n])=>n);
        const variants=new Set(has.map(([,b])=>JSON.stringify(b.image.visualLocks?.find(l=>l.cardId===c.id)?.references)));
        return <p key={c.id}>{c.label} · {has.length}/{frames.length} 镜
          {missing.length?' · 未锁定第 '+missing.join('、')+' 镜':' · 全部锁定'}
          {variants.size>1?' · 参考图组合不同':''}</p>;
      })}
    </>}
  </details>;
}
