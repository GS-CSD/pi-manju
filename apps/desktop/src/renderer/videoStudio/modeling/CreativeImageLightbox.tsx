import {useEffect,useRef} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';

/** Displays the already verified image URL. Opening this view never grants
 * review readiness, creates a request, or fetches a different artifact. */
export function CreativeImageLightbox({src,frame,onClose,onError}:{src:string;frame?:number;onClose():void;onError():void}){
 const close=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  const previous=document.activeElement,overflow=document.body.style.overflow;
  document.body.style.overflow='hidden';close.current?.focus();
  const key=(event:KeyboardEvent)=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();}
   if(event.key==='Tab'){event.preventDefault();close.current?.focus();}
  };
  document.addEventListener('keydown',key,true);
  return()=>{document.removeEventListener('keydown',key,true);document.body.style.overflow=overflow;if(previous instanceof HTMLElement&&previous.isConnected)previous.focus();};
 },[onClose]);
 return createPortal(<div className="creative-image-lightbox" role="dialog" aria-modal="true" aria-label="放大小样" onClick={event=>{if(event.target===event.currentTarget)onClose();}}>
  <header><div><strong>小样放大查看</strong><span>{frame?`实渲第 ${frame} 帧`:'当前小样'} · 仅查看，不记录认可</span></div><button ref={close} type="button" onClick={onClose} aria-label="退出放大"><X size={19}/>退出放大 <kbd>Esc</kbd></button></header>
  <figure><img src={src} alt={frame?`放大的 Blender 第 ${frame} 帧`:'放大的 Blender 小样'} onError={onError}/></figure>
 </div>,document.body);
}
