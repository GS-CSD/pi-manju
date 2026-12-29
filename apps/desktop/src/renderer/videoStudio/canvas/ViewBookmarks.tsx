import {useState} from 'react';
import type {Viewport} from '@xyflow/react';
import {parseBookmarks} from './canvasViews';

export function ViewBookmarks({projectId,current,go}:{
  projectId:string;current():Viewport|undefined;go(view:Viewport):void;
}){
  const key='studio.views.'+projectId;
  const [views,setViews]=useState(()=>{
    try{return parseBookmarks(localStorage.getItem(key));}catch{return [];}
  });
  const [notice,setNotice]=useState('');
  function save(next:Viewport[]){
    try{
      localStorage.setItem(key,JSON.stringify(next));
      setViews(next);
      setNotice('');
    }catch{setNotice('本机存储不可用，未保存。');}
  }
  return <div>
    <button type="button" disabled={views.length>=6} onClick={()=>{
      const view=current();
      if(!view)return;
      if(views.some(v=>v.x===view.x&&v.y===view.y&&v.zoom===view.zoom))setNotice('该视角已有书签。');
      else save([...views,view]);
    }}>保存视角 · {views.length}/6</button>
    <small role="status">{notice||'视角书签仅保存在本机。'}</small>
    {views.map((view,i)=><span className="view-bookmark" key={i}>
      <button type="button" onClick={()=>go(view)}>书签 {i+1} · {Math.round(view.zoom*100)}%</button>
      <button type="button" aria-label={'删除书签 '+(i+1)} onClick={()=>save(views.filter((_,idx)=>idx!==i))}>×</button>
    </span>)}
  </div>;
}
