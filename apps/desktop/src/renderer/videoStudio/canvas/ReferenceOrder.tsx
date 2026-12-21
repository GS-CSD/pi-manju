import {useMemo,useState} from 'react';
import {ArrowUp,X} from 'lucide-react';
import {continuousPreview,sceneReferences,type StudioNode,type VideoProject,type SceneReference,type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {ReferencePictures} from './ReferencePictures';

type Input={project:VideoProject;video:StudioNode};
export function ReferenceOrder({project,video,expanded=false,compact=false}:Input & {expanded?:boolean;compact?:boolean}){
  const plan=useMemo(()=>{
    try{return continuousPreview(project,video);}
    catch(error){return (error as Error).message;}
  },[project,video]);
  if(typeof plan==='string')return <p role="alert">{plan}</p>;
  return <ReferencePictures {...plan} expanded={expanded} compact={compact}/>;
}

export function SceneReferences({project,video,apply,disabled}:Input & {
  disabled:boolean;apply(ops:ProjectOperation[],title:string):boolean|void;
}){
  const [selected,select]=useState('');
  const [description,describe]=useState('');
  let scenes:SceneReference[];
  try{scenes=sceneReferences(video);}catch(error){return <p role="alert">{(error as Error).message}</p>;}
  const images=Object.values(project.assetIndex).filter(a=>a.kind==='image'&&!scenes.some(s=>s.assetId===a.id));
  function save(next:SceneReference[]){
    return apply([{type:'setNodeParams',nodeId:video.id,params:{...video.params,sceneReferences:next}}],
      '更新连续运镜场景参考图')!==false;
  }
  return <details className="ref-scenes">
    <summary>场景参考图 · {scenes.length}</summary>
    {scenes.map((s,i)=><div className="ref-edit" key={s.assetId}>
      <input key={s.description} disabled={disabled} defaultValue={s.description} aria-label={'场景图 '+(i+1)+' 描述'} maxLength={300}
        onBlur={e=>{
          const value=e.target.value.trim();
          if(!value)e.target.value=s.description;
          else if(value!==s.description)save(scenes.map(item=>item===s?{...item,description:value}:item));
        }}/>
      <button type="button" aria-label={'上移场景图 '+(i+1)} disabled={disabled||!i}
        onClick={()=>{const next=[...scenes];[next[i],next[i-1]]=[next[i-1],next[i]];save(next);}}><ArrowUp size={13}/></button>
      <button type="button" aria-label={'移除场景图 '+(i+1)} disabled={disabled}
        onClick={()=>save(scenes.filter(item=>item!==s))}><X size={13}/></button>
    </div>)}
    <select disabled={disabled} aria-label="选择项目场景图" value={selected} onChange={e=>select(e.target.value)}>
      <option value="">选择项目图片</option>{images.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}
    </select>
    <input disabled={disabled} placeholder="描述地点、光线和空间关系" aria-label="新场景图描述" maxLength={300}
      value={description} onChange={e=>describe(e.target.value)}/>
    <button type="button" disabled={disabled||!description.trim()||!images.some(a=>a.id===selected)}
      onClick={()=>{if(save([...scenes,{assetId:selected,description:description.trim()}])){select('');describe('');}}}>添加场景图</button>
  </details>;
}
