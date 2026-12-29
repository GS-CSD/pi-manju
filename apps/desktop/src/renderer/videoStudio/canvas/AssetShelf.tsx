import {useEffect,useRef,useState} from 'react';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {loadLocalAssetFile} from '../localAssetStore';
import {assetUses,shelf,type SharedFile} from './assetShelfStore';
import './agentSelection.css';

type Props={project:VideoProject;locked:boolean;notice:string;close():void;importMedia(files:File[]):void;remove(id:string):void};
const supported=(file:File|Blob)=>/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm)|audio\/(mpeg|mp4|ogg|wav|x-wav))$/i.test(file.type);
export function AssetShelf({project,locked,notice,close,importMedia,remove}:Props){
  const modal=useRef<HTMLDialogElement>(null);
  const [query,setQuery]=useState(''),[kind,setKind]=useState(''),[inspect,setInspect]=useState('');
  const [shared,setShared]=useState(false),[copies,setCopies]=useState<SharedFile[]>([]);
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState('');
  const asset=project.assetIndex[inspect];
  const uses=asset?assetUses(project,asset):[];
  const source=shared?copies:Object.values(project.assetIndex);
  const visible=source.filter(a=>(!kind||a.kind===kind)&&a.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  useEffect(()=>{const el=modal.current!;el.showModal();return ()=>el.close();},[]);
  async function manage(action:'save'|'list'|'remove',file?:SharedFile){
    if(busy||locked)return;
    setBusy(true);setMessage('');
    try{
      if(action==='save'){
        const bytes=await loadLocalAssetFile(project.id,asset.id);
        if(!bytes||!supported(bytes))throw Error('只支持已保存的本地图片、视频或音频。');
        file={id:crypto.randomUUID(),name:asset.name,kind:asset.kind,file:bytes.slice(0,bytes.size,bytes.type)};
      }
      setCopies(await shelf(action,file));setConfirm('');
      if(action==='save')setMessage('已复制到本机共享库。');
      if(action==='remove')setMessage('已删除共享副本，不影响任何项目内的独立文件。');
      if(action==='list'){setShared(true);setInspect('');}
    }catch(e){setMessage((e as Error).message);}
    finally{setBusy(false);}
  }
  function accept(files:File[]){
    if(locked||busy)return;
    if(!files.length||files.some(f=>!supported(f)||/\.m(?:d|arkdown)$/i.test(f.name))){setMessage('请拖入 PNG、JPEG、WebP、GIF、MP4、WebM 或音频文件。');return;}
    setMessage('');setQuery('');setKind('');setInspect('');setShared(false);importMedia(files);
  }
  const local=asset?.provenance.source==='upload'&&asset.uri.startsWith('blob:')&&['image','video','audio'].includes(asset.kind);
  return <dialog className="agent-selection asset-shelf" aria-label="素材管理" ref={modal} onCancel={close} onKeyDown={e=>e.stopPropagation()}
    onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();e.stopPropagation();accept(Array.from(e.dataTransfer.files));}}>
    <header><strong>素材管理</strong><button type="button" onClick={close}>关闭素材管理</button></header>
    <section>
      <div><button type="button" aria-pressed={!shared} onClick={()=>{setShared(false);setMessage('');}}>当前项目</button>
      <button type="button" aria-pressed={shared} disabled={busy||locked} onClick={()=>void manage('list')}>本机共享库</button></div>
      <small>共享副本可供本机同一浏览器环境中的其他项目使用。删除源项目不会删除共享副本。</small>
      <label className="file-drop">拖入媒体文件到当前项目，或点此选择
        <input type="file" aria-label="选择本地媒体" accept="image/*,video/*,audio/*" multiple disabled={locked||busy} onChange={e=>{accept(Array.from(e.target.files??[]));e.target.value='';}}/>
      </label>
      <div><input aria-label="搜索素材" placeholder="按名称搜索" value={query} onChange={e=>{setQuery(e.target.value);setInspect('');}}/>
        <select aria-label="素材分类" value={kind} onChange={e=>{setKind(e.target.value);setInspect('');}}>
          <option value="">全部 · {source.length}</option><option value="image">图片</option><option value="video">视频</option><option value="audio">音频</option><option value="caption">字幕</option><option value="document">文档</option>
        </select></div>
      {(notice||message)&&<small role="status">{message||notice}</small>}
      {asset&&!shared&&<section>
        <strong>{asset.name} · {uses.length} 处引用</strong>
        {uses.map((use,i)=><small key={i}>{use}</small>)}
        {local&&<><small>仅从本项目移除未引用记录，保留原文件及历史。可在画布撤销。</small>
          <div><button type="button" disabled={locked||busy} onClick={()=>void manage('save')}>复制到本机共享库</button>
          <button type="button" disabled={locked||busy||!!uses.length} onClick={()=>{if(confirm===asset.id){remove(asset.id);setInspect('');setConfirm('');}else setConfirm(asset.id);}}>{confirm===asset.id?'确认移除':'移除记录'}</button></div></>}
      </section>}
      {!visible.length&&<small>没有匹配的素材。</small>}
      {visible.slice(0,100).map(a=><div key={a.id}><span>{a.name} · {a.kind}</span>
        {'file' in a?<><button type="button" disabled={busy||locked} onClick={()=>accept([new File([a.file],a.name,{type:a.file.type})])}>导入副本</button>
          <button type="button" disabled={busy||locked} onClick={()=>confirm===a.id?void manage('remove',a):setConfirm(a.id)}>{confirm===a.id?'确认删除':'删除副本'}</button></>:
          <button type="button" aria-label={'查看引用 '+a.name} onClick={()=>{setInspect(a.id);setConfirm('');setMessage('');}}>查看引用</button>}
      </div>)}
      {visible.length>100&&<small>只显示前 100 项，请细化搜索。</small>}
    </section>
  </dialog>;
}
