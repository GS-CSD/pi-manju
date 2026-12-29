import {useRef,useState} from 'react';
import type {useProjectDatabase} from './useProjectDatabase';
import type {Draft} from './pendingDrafts';
import '../canvas/agentSelection.css';

function download(draft:Pick<Draft,"raw"|"session">){
  const url=URL.createObjectURL(new Blob([draft.raw],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;link.download='studio-draft-'+(draft.session?.slice(0,8)??'legacy')+'.json';
  link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function DraftRecovery({db,locked}:{db:ReturnType<typeof useProjectDatabase>;locked:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  const [reading,setReading]=useState(false);
  const [message,setMessage]=useState('');
  const [open,setOpen]=useState(false);
  if(!db.enabled||(!db.drafts.length&&!open&&!db.backupError))return null;
  return <>
    <div style={{position:'fixed',right:12,bottom:64,zIndex:950,maxWidth:'min(380px,90vw)',fontSize:13}}>
      {db.backupError&&<p role="alert" style={{background:'#33241c',padding:10,color:'#ffe4c0'}}>{db.backupError} <button onClick={()=>download({raw:JSON.stringify(db.current),session:'current'})}>下载当前项目</button></p>}
      <button type="button" style={{float:'right',padding:'10px 14px',borderRadius:12,border:'1px solid #58746f',background:'#173531',color:'#bcf5e9'}}
        onClick={()=>{db.scan();setMessage('');setOpen(true);ref.current?.showModal();}}>恢复草稿 · {db.drafts.length}</button>
    </div>
    <dialog className="agent-selection" ref={ref} aria-label="恢复本机草稿" onClose={()=>setOpen(false)}
      onCancel={e=>{if(reading)e.preventDefault();}} onKeyDown={e=>e.stopPropagation()}>
      <header><strong>恢复本机草稿</strong><button disabled={reading} onClick={()=>ref.current?.close()}>保留并关闭</button></header>
      <p>请先确认其他标签页已停止编辑。恢复时核对数据库版本，只保存所选草稿，所有节点需重新审批。</p>
      {message&&<p role="status">{message}</p>}
      {db.drafts.map(d=>{
        const version=db.records.find(p=>p.project.id===d.project.id)?.version;
        const conflict=version!==undefined&&version!==d.expectedVersion;
        return <section key={d.key}>
          <div><b>{d.project.title}</b><small>{d.session?'会话 '+d.session.slice(0,8):'旧版备份'}</small></div>
          <small>{d.time?'备份时间':'项目修改时间'} · {new Date(d.time??d.project.updatedAt).toLocaleString()} · 版本 {d.expectedVersion??'新项目'}</small>
          {conflict&&<small>版本可能冲突 · 本页记录为 {version}，不同内容会保留副本。</small>}
          <div><button onClick={()=>download(d)}>下载副本</button>
            <button disabled={locked||reading} onClick={async()=>{
              setReading(true);setMessage('');
              try{setMessage(await db.recover(d));}
              catch(e){setMessage(e instanceof Error?e.message:'恢复失败，已保留副本。');}
              finally{setReading(false);db.scan();}
            }}>{conflict?'核对版本':'核对并恢复'}</button></div>
        </section>;
      })}
      {!db.drafts.length&&<p>没有可读取的待恢复草稿。</p>}
    </dialog>
  </>;
}
