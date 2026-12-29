import {AnchorImage} from './CanvasImageAnchors';
import {useEffect,useMemo,useState} from 'react';
import {ChevronLeft,ChevronRight,LocateFixed,UserRound,X} from 'lucide-react';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {NodeImagePreview} from '../NodeImagePreview';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import {getVerifiedTail} from './VideoTailPanel';
import {canvasCast,type CastView} from './canvasCast';
import './canvasCast.css';

type Source={project:VideoProject; getTail?:VideoStudioBridge['getVideoTail']};

function ReferenceStill({project,getTail,sourceId,name}:Source & {sourceId:string;name:string}){
  const source=project.assetIndex[sourceId];
  const [uri,setUri]=useState<string>();
  useEffect(()=>{
    if(!getTail||!source)return;
    let current=true;
    void getVerifiedTail(getTail,project.id,source).then(image=>{
      if(current)setUri(image.kind==='image'?image.uri:'');
    },()=>{if(current)setUri('');});
    return ()=>{current=false;};
  },[getTail,project.id,source]);
  return uri?<NodeImagePreview compact uri={uri} title={name}/>:
    <div className="cast-letter" role="status">{uri===undefined?'正在读取参考图…':'参考图暂不可用'}</div>;
}

function Role({card,locate,project,getTail}:Source & {card:CastView;locate(id:string):void}){
  const [selected,select]=useState<number>();
  const choices=card.portrait?[{asset:card.portrait,sequence:0}]:card.views;
  const index=selected!==undefined&&choices[selected]?selected:card.portrait?0:card.initial;
  const view=choices[index];
  const target=card.nodeId??card.boardId;
  return <article className="cast-tile" aria-label={card.name}>
    <div className="cast-media" data-portrait={Boolean(card.portrait)}>
      {!view?<div className="cast-letter"><UserRound size={30}/>暂无角色图片</div>
        :'asset' in view?<AnchorImage compact key={view.asset.id} asset={view.asset} characterId={card.portrait?card.id:undefined} label={card.name}/>
        :<ReferenceStill key={view.sourceId} sourceId={view.sourceId} project={project} getTail={getTail} name={card.name}/>}
    </div>
    <div className="cast-caption">
      <span>{!view?card.origin:view.sequence?'镜 '+String(view.sequence).padStart(2,'0')+' · 分镜参考图':card.nodeId?'定妆图':'参考图'}</span>
      {choices.length>1&&<>
        <button type="button" aria-label={card.name+' 上一张'} onClick={()=>select((index+choices.length-1)%choices.length)}><ChevronLeft size={15}/></button>
        <span>{index+1} / {choices.length}</span>
        <button type="button" aria-label={card.name+' 下一张'} onClick={()=>select((index+1)%choices.length)}><ChevronRight size={15}/></button>
      </>}
    </div>
    <div className="cast-bio">
      <div><strong>{card.name}</strong>{target&&<button type="button" onClick={()=>locate(target)} aria-label={'定位'+card.name}>
        <LocateFixed size={14}/>{card.nodeId?'角色卡':'分镜表'}</button>}</div>
      {card.description&&<p>{card.description}</p>}
      {card.visual&&<p>{card.visual}</p>}
      {!!card.shots.length&&<small>{card.origin==='共同设定'?'相关镜头':'出场镜头'}　{card.shots.map(seq=>String(seq).padStart(2,'0')).join(' · ')}</small>}
    </div>
  </article>;
}

export function CanvasCastPreview({project,getTail,close,locate}:Source & {close():void;locate(id:string):void}){
  const cards=useMemo(()=>canvasCast(project,!!getTail),[project,getTail]);
  return <section className="cast-shelf" id="canvas-cast" aria-label="画布角色预览" onKeyDown={e=>{
    if(e.key==='Escape'){e.stopPropagation();close();}
  }}>
    <header><UserRound size={17}/><strong>角色预览</strong><span>{cards.length}</span>
      <button type="button" aria-label="关闭角色预览" onClick={close}><X size={17}/></button>
    </header>
    {cards.length?<div className="cast-grid">{cards.map(card=><Role key={card.id} card={card} locate={locate} project={project} getTail={getTail}/>)}</div>:
      <p>还没有角色卡。将剧本拖到右侧对话框，分析并应用分镜方案后即可预览。</p>}
  </section>;
}
