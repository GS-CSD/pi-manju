import {parallelReview} from './parallelReview';
import {assignment,startReview,finishParallel} from './localReview';
import {useState,useRef,useEffect} from 'react';
import type {ProjectOperation,VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {nextReview,reviewEdits,reviewRoles,type Review} from './localReview';

export function LocalReviewPanel({project,ids,locked,apply,close}:{
  project:VideoProject;ids:string[];locked:boolean;apply(ops:ProjectOperation[]):boolean;close():void;
}){
  const [running,setRunning]=useState(false);
  const controller=useRef<AbortController>();
  const current=useRef({project,ids});
  current.current={project,ids};
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function inspect(){
    if(locked||controller.current)return;
    const request=new AbortController();
    controller.current=request;
    setRunning(true);setError('');
    try{
      const scope=startReview(project,ids);
      const tasks=([0,1,2] as const).map(role=>assignment(project,scope,role));
      const answers=await parallelReview(tasks,request.signal);
      if(!request.signal.aborted)setReview(finishParallel(current.current.project,current.current.ids,scope,answers));
    }catch(error){
      if(!request.signal.aborted)setError((error as Error).message);
    }finally{
      controller.current=undefined;
      setRunning(false);
    }
  }
  const [review,setReview]=useState<Review>();
  const [note,setNote]=useState('');
  const [draft,setDraft]=useState<ProjectOperation[]>();
  const [error,setError]=useState('');
  const stage=review?.stage??0;
  const notes=project.brief.constraints??[];
  function reset(){setReview(undefined);setNote('');setDraft(undefined);setError('');}
  function check(fn:()=>void){
    try{setError('');fn();}catch(e){setDraft(undefined);setError((e as Error).message);}
  }
  return <section className="local-review">
    <div><strong>本地会审 · {stage}/4</strong>{review&&<button onClick={reset}>结束会审</button>}</div>
    <small>1–20 个节点。按端口、参数、项目约定和剪辑记录检查，仅用本地规则。未调用模型，未判断画面语义。</small>
    {review&&<>
      <progress aria-label="已完成角色" max={4} value={stage}/>
      <div className="review-list" aria-live="polite">{review.rows.map(row=><article key={row.id}>
        <b>{row.title}</b>
        {row.findings.map(f=><p key={f.role}>{f.role} · {f.text}</p>)}
      </article>)}</div>
    </>}
    {!stage&&(running?<button onClick={()=>controller.current?.abort()}>取消并行检查</button>:
      <button disabled={locked||!ids.length||ids.length>20} onClick={()=>void inspect()}>并行检查摄影、美术和剪辑</button>)}
    {stage<4?<button disabled={running||!ids.length||ids.length>20||locked}
      onClick={()=>check(()=>setReview(nextReview(project,ids,review)))}>
      {stage?'交给'+reviewRoles[stage]:'摄影指导开始检查'}</button>:review&&<>
      {notes.length?<select aria-label="待补入约定" value={note} onChange={e=>{setNote(e.target.value);setDraft(undefined);setError('');}}>
        <option value="">选择项目约定</option>
        {notes.map((n,i)=><option key={i} value={n}>{n}</option>)}
      </select>:<small>尚无项目约定。可在上方保存约定后重新会审。</small>}
      {note&&<p>{note}</p>}
      {!draft?<button disabled={!note||locked} onClick={()=>check(()=>setDraft(reviewEdits(project,ids,review,note)))}>预览会审改稿</button>:<>
        <small>仅追加至以下待审批草稿。保留原文，下游可能需要更新。</small>
        {draft.map(op=>op.type==='setNodeParams'&&<p key={op.nodeId}><b>{review.rows.find(r=>r.id===op.nodeId)?.title}</b>{String(op.params.prompt)}</p>)}
        <button disabled={locked} onClick={()=>check(()=>{
          const fresh=reviewEdits(project,ids,review,note);
          if(JSON.stringify(fresh)!==JSON.stringify(draft))throw Error('草稿已变化，请重新预览。');
          if(!apply(fresh))throw Error('会审改稿未应用，请重新核对。');
          close();
        })}>确认修改 {draft.length} 个草稿</button>
      </>}
    </>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
