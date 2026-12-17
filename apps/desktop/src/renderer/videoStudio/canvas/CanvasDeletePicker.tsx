import { useEffect, useId, useRef, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { studioNodeCategory } from './studioNodeUi';

export function CanvasDeletePicker({ nodes, disabled, onDelete }: {
  nodes: StudioNode[]; disabled: boolean; onDelete: (id: string) => void;
}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const heading=useId();
  const description=useId();
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[open]);
  useEffect(()=>{if(disabled||!nodes.length)setOpen(false);},[disabled,nodes.length]);
  const matches=nodes.filter(n=>(n.title+' '+n.id).toLowerCase().includes(query.trim().toLowerCase()));
  function close(){setOpen(false);trigger.current?.focus();}
  return <div ref={root} className="canvas-delete-picker" onBlur={e=>{
    if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node))setOpen(false);
  }} onKeyDown={e=>{if(open){e.stopPropagation();if(e.key==='Escape'){e.preventDefault();close();}}}}>
    <button ref={trigger} type="button" className="canvas-delete-trigger" aria-label="删除画布节点"
      data-tooltip="删除节点" aria-controls={`${heading}-picker`} aria-expanded={open} disabled={disabled||!nodes.length} onClick={()=>{setQuery('');setOpen(!open);}}>
      <Trash2 size={19} aria-hidden="true"/>
    </button>
    {open&&<section id={`${heading}-picker`} className="canvas-delete-popover" aria-labelledby={heading} aria-describedby={description}>
      <header className="canvas-delete-header">
        <strong id={heading}>选择要删除的节点</strong>
        <span className="canvas-delete-count">{nodes.length} 个节点</span>
        <p id={description}>删除节点与连线，可撤销；已生成素材保留</p>
      </header>
      <div className="canvas-delete-search">
        <Search size={16} aria-hidden="true"/>
        <input type="search" autoFocus aria-label="搜索要删除的节点" placeholder="搜索节点名称或 ID" value={query} onChange={e=>setQuery(e.target.value)}/>
      </div>
      <div className="canvas-delete-options">{matches.map(n=>{
        const duplicate=nodes.some(other=>other.id!==n.id&&other.title===n.title);
        const suffix=duplicate?' · '+n.id.slice(-8):'';
        return <button key={n.id} aria-label={'删除 '+n.title+suffix} type="button" disabled={disabled} onClick={()=>{close();onDelete(n.id);}}>
          <span title={n.title}>{n.title}</span><small>{studioNodeCategory(n)}{suffix}</small><Trash2 size={16} aria-hidden="true"/>
        </button>;
      })}{!matches.length&&<div className="canvas-delete-empty" role="status">
        <Search size={22} aria-hidden="true"/>
        <strong>没有匹配的节点</strong><p>试试其他名称或节点 ID</p>
      </div>}</div>
    </section>}
  </div>;
}
