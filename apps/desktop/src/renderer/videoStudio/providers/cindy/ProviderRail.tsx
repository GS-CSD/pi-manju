import {useState,type ReactNode} from 'react';
import {legacyOrder,legacyOrderKey,type LayoutController} from './useProviderLayout';

export function ProviderRail({items,filtered,clearFilter,layout}:{layout?:LayoutController;filtered?:boolean;clearFilter():void;items:Array<{id:string;row:ReactNode}>}){
  const [fallback,setOrder]=useState(legacyOrder);
  const order=layout?.data.order ?? fallback;
  const locked=filtered || (!!layout && layout.status!=='ready');
  const [sorting,setSorting]=useState(false);
  const [drag,setDrag]=useState('');
  const rank=(id:string)=>order.includes(id)?order.indexOf(id):order.length;
  const sorted=[...items].sort((a,b)=>rank(a.id)-rank(b.id));
  function move(from:string,to:string){
    if(locked)return;
    const ids=sorted.map(item=>item.id);
    const source=ids.indexOf(from), target=ids.indexOf(to);
    if(source<0||target<0||source===target)return;
    if(layout){
      void layout.update({kind:'move',items:ids,from,to,after:source<target});
      return;
    }
    ids.splice(source,1);ids.splice(target,0,from);
    try{localStorage.setItem(legacyOrderKey,JSON.stringify(ids));}catch{/* Keep this session. */}
    setOrder(ids);
  }
  return <section aria-label="我的供应商">
    {layout?.status==='error' && <div className="cy-layout-error" role="alert">
      供应商显示设置未同步。<button type="button" onClick={layout.reload}>重新读取</button>
    </div>}
    <div className="cy-sort-caption"><p className="cy-sort-label" aria-live="polite">{layout?.status==='saving'?'保存中…':layout?.status==='loading'?'读取中…':filtered ? `找到 ${items.length} 个供应商` : items.length>1 ? '拖动排序' : '我的供应商'}</p>
      {!filtered && items.length>1 && <button type="button" disabled={locked} aria-pressed={sorting} onClick={()=>setSorting(!sorting)}>{sorting?'完成':'排序'}</button>}
    </div>
    {!items.length && <div className="cy-no-match">
      {filtered ? <button type="button" className="cy-button" onClick={clearFilter}>清除供应商筛选</button> : '尚未接入供应商。请选择官方渠道，或添加自己的连接。'}
    </div>}
    {sorted.map(({id,row},i)=><div className="cy-sortable" key={id} draggable={!locked} title="拖动排序，或按 Alt + 上下方向键"
      onDragStart={e=>{setDrag(id);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',id);}}
      onDragOver={e=>{if(drag)e.preventDefault();}}
      onDrop={e=>{e.preventDefault();move(drag,id);setDrag('');}}
      onDragEnd={()=>setDrag('')}
      onKeyDown={e=>{
        if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){
          e.stopPropagation();e.preventDefault();
          const other=sorted[i+(e.key==='ArrowUp'?-1:1)];if(other)move(id,other.id);
        }
      }}>{row}{sorting&&!filtered&&<div className="cy-move-row">
        <button type="button" disabled={locked||!i} aria-label={`上移第 ${i+1} 个供应商`} onClick={()=>move(id,sorted[i-1].id)}>↑</button>
        <button type="button" disabled={locked||i===sorted.length-1} aria-label={`下移第 ${i+1} 个供应商`} onClick={()=>move(id,sorted[i+1].id)}>↓</button>
      </div>}</div>)}
  </section>;
}
