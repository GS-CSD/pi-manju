import {useState} from 'react';
import {Clapperboard,ImageOff,Images,ChevronDown,TextQuote} from 'lucide-react';
import type {OrderedPicture} from '@jarvis/runtime/videoStudio/browser';
import {previewImageUri} from '../previewImageUri';
import {ImageLightbox} from '../NodeImagePreview';
import './referenceOrder.css';

const pad=(n:number)=>String(n).padStart(2,'0');

function Thumbnail({number,asset}:OrderedPicture){
  const uri=asset && previewImageUri(asset.uri);
  const [broken,setBroken]=useState<string>();
  return <span className="ref-thumb">
    {uri && broken!==uri?<img src={uri} alt={'图'+number} loading="lazy" draggable={false} onError={()=>setBroken(uri)}/>:
      <span className="ref-blank">{uri?<ImageOff size={17} aria-label="图片加载失败"/>:<Clapperboard size={18} aria-hidden/>}</span>}
    <span className="ref-number" aria-label={'参考图 '+number}>{pad(number)}</span>
  </span>;
}

function Caption({uses,asset}:OrderedPicture){
  if(!uses.length)return <span className="ref-copy">{asset?.name??'待核对'}</span>;
  return <div className="ref-copy">{uses.map((use,i)=>{
    const parts=use.kind==='角色'?use.description.match(/^([^：\n]{1,80})：(.+)$/s):null;
    return <div key={i} className="ref-use">
      <div className="ref-title">
        <b>{use.sequence?'镜头 '+pad(use.sequence):parts?.[1]??use.kind}</b>
        <span>{use.sequence?use.start+'–'+use.end+' 秒':parts?'角色':'参考'}</span>
        {!asset&&<em>待生成</em>}
      </div>
      <div className="ref-description">{parts?.[2]??use.description}</div>
    </div>;
  })}</div>;
}

export function PictureList({pictures,label='参考图片与用途'}:{pictures:OrderedPicture[];label?:string}){
  const [zoom,setZoom]=useState<string>();
  const active=pictures.find(p=>p.asset?.id===zoom && zoom);
  return <div className="ref-items nowheel" role="list" aria-label={label}>
    {pictures.map(item=><div key={item.number} className="ref-item" role="listitem">
      {item.asset?<button className="ref-zoom nodrag nopan" type="button" aria-label={'放大参考图 '+item.number}
        onClick={()=>setZoom(item.asset?.id)}><Thumbnail {...item}/></button>:<Thumbnail {...item}/>}
      <Caption {...item}/>
    </div>)}
    {active?.asset&&<ImageLightbox title={'图 '+pad(active.number)+' · '+active.asset.name}
      uri={previewImageUri(active.asset.uri)} close={()=>setZoom(undefined)}/>}
  </div>;
}

function PromptText({prompt}:{prompt:string}){
  const [raw,setRaw]=useState(false);
  return <div className="ref-full nowheel">
    <button type="button" className="ref-original" aria-pressed={raw} onClick={()=>setRaw(!raw)}>{raw?'易读模式':'查看原文'}</button>
    <p>{raw?prompt:prompt.split(/(\{\{图\d+\}\})/g).map((text,i)=>i%2?
      <span className="ref-inline" key={i}>图 {pad(Number(text.slice(3,-2)))}</span>:text)}</p>
  </div>;
}

type Props={pictures:OrderedPicture[];limit:number;prompt:string;length:number;issues:string[];expanded?:boolean;compact?:boolean};
export function ReferencePictures({pictures,limit,prompt,length,issues,expanded,compact}:Props){
  const [index,setIndex]=useState(0);
  const current=pictures[index]??pictures[0];
  const [reading,setReading]=useState(false);
  const missing=pictures.filter(p=>!p.asset).length;
  const warnings=issues.map(issue=><p key={issue} role="alert">{issue}</p>);
  if(compact)return <div className="ref-strip nowheel">
    <div className="ref-strip-head"><b>参考图 · {pictures.length}</b>
      <button type="button" onClick={()=>setReading(!reading)} aria-expanded={reading}>{reading?'返回图片':'完整提示词'}</button></div>
    {reading?<PromptText prompt={prompt}/>:<>
      <div className="ref-reel" role="group" aria-label="选择参考图">{pictures.map(item=>
        <button key={item.number} type="button" aria-pressed={current===item} aria-label={'查看参考图 '+item.number}
          onClick={event=>{setIndex(item.number-1);event.currentTarget.scrollIntoView?.({block:'nearest',inline:'nearest'});}}>
          <Thumbnail {...item}/>
        </button>)}</div>
      {current&&<Caption {...current}/>}
    </>}
    {warnings}
  </div>;
  return <details className="ref-order" open={expanded}>
    <summary><Images size={15}/><b>参考图</b><span>{pictures.length} / {limit}</span>
      {!!missing&&<em>{missing} 张待生成</em>}<ChevronDown size={14}/></summary>
    <PictureList pictures={pictures}/>
    <details><summary><TextQuote size={14}/>完整提示词<span>{length} 字</span><ChevronDown size={14}/></summary>
      <PromptText prompt={prompt}/>
    </details>
    {warnings}
  </details>;
}
