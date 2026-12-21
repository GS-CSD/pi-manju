import { useRef, useState, useLayoutEffect } from "react";
import {createPortal} from 'react-dom';
import {Minus,Plus,X} from 'lucide-react';
import "./nodeImagePreview.css";
import { previewImageUri } from "./previewImageUri";

export function ImageLightbox({title,uri,close}:{title:string;uri:string;close():void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const drag=useRef<{id:number;x:number;y:number}>();
  const [zoom,setZoom]=useState(100);
  const change=(step:number)=>setZoom(current=>Math.max(25,Math.min(400,current+step)));
  useLayoutEffect(()=>{
    if(!dialog.current?.open)dialog.current?.showModal();
    const view=stage.current!;
    const wheel=(e:WheelEvent)=>{
      e.preventDefault();e.stopPropagation();
      if(e.deltaY)change(e.deltaY<0?25:-25);
    };
    view.addEventListener('wheel',wheel,{passive:false});
    return ()=>view.removeEventListener('wheel',wheel);
  },[]);
  useLayoutEffect(()=>{
    const view=stage.current!;
    view.scrollLeft=(view.scrollWidth-view.clientWidth)/2;
    view.scrollTop=(view.scrollHeight-view.clientHeight)/2;
  },[zoom]);
  return createPortal(<dialog ref={dialog} onClose={close} onKeyDown={e=>{
    e.stopPropagation();
    if(['+','=','-','0'].includes(e.key)){
      e.preventDefault();
      if(e.key==='0')setZoom(100);else change(e.key==='-'?-25:25);
    }
  }} className="studio-image-lightbox" aria-label={title+' 放大预览'} onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)dialog.current?.close();}}>
    <header>
      <strong>{title}</strong>
      <button type="button" aria-label="缩小图片" disabled={zoom===25} onClick={()=>change(-25)}><Minus size={16}/></button>
      <button type="button" aria-label="重置图片大小" title="恢复适应窗口" onClick={()=>setZoom(100)}>{zoom}%</button>
      <button type="button" aria-label="放大图片" disabled={zoom===400} onClick={()=>change(25)}><Plus size={16}/></button>
      <button autoFocus type="button" aria-label="关闭图片预览" onClick={()=>dialog.current?.close()}><X size={18}/></button>
    </header>
    <div className="studio-image-zoom" ref={stage} data-zoomed={zoom>100}
      onPointerDown={e=>{
        if(e.button!==0||zoom<=100)return;
        const view=e.currentTarget;
        drag.current={id:e.pointerId,x:e.clientX+view.scrollLeft,y:e.clientY+view.scrollTop};
        view.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e=>{
        if(drag.current?.id!==e.pointerId)return;
        e.currentTarget.scrollLeft=drag.current.x-e.clientX;e.currentTarget.scrollTop=drag.current.y-e.clientY;
      }}
      onLostPointerCapture={()=>{drag.current=undefined;}}
      onDoubleClick={()=>setZoom(zoom===100?200:100)}>
      <img src={uri} draggable={false} alt={title+' 原图'} style={{width:zoom+'%',height:zoom+'%'}}/>
    </div>
  </dialog>,document.body);
}

export function NodeImagePreview({ title, uri, compact }: { title: string; uri: string; compact?: boolean }): JSX.Element {
  uri = previewImageUri(uri);
  const [failed, setFailed] = useState(false);
  const [open,setOpen] = useState(false);
  return <section className={compact?'studio-image-result is-shot nodrag nopan':'studio-image-result'} onClick={event=>event.stopPropagation()} aria-label="图片生成结果">
    {!compact && <header><strong>生成结果</strong><span>点击放大 · 不受画布缩放影响</span></header>}
    <button type="button" className="studio-image-result-thumb" aria-label={`放大查看 ${title}`} onClick={() => setOpen(true)}>
      <img src={uri} loading={compact?"lazy":undefined} alt={`${title} 大图预览`} onError={() => setFailed(true)} onLoad={() => setFailed(false)} />
    </button>
    {failed && <p role="alert">{compact?'图片加载失败':'图片加载失败，链接可能已过期或网络不可用。请勿重复生成，先检查素材地址。'}</p>}
    {open && <ImageLightbox key={uri} title={title} uri={uri} close={()=>setOpen(false)}/>}
  </section>;
}
