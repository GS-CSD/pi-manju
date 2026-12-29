import {sharedNotes} from './localReview';
import {LocalReviewPanel} from './LocalReviewPanel';
import {useEffect,useRef,useState} from 'react';
import type {VideoProject,ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {batchDraft,roleBrief,selectionContext,specialistRoles} from './agentSelection';
import './agentSelection.css';

export function AgentSelectionDialog({project,ids,locked,save,compose,apply,close}:{
  project:VideoProject;ids:string[];locked:boolean;save(values:string[]):void;
  compose(text:string):boolean;apply(ops:ProjectOperation[]):boolean;close():void;
}){
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const element=modal.current!;element.showModal();return ()=>element.close();},[]);
  const [role,setRole]=useState<keyof typeof specialistRoles>('导演');
  const [note,setNote]=useState(''),[suffix,setSuffix]=useState(''),[error,setError]=useState('');
  const [review,setReview]=useState<{revision:string;ops:ReturnType<typeof batchDraft>}>();
  const [depth,setDepth]=useState<1|2|3>(1);
  const prefix=depth===1?'直接':depth+' 层内';
  const suggestions=sharedNotes(project,ids);
  const ctx=selectionContext(project,ids,depth),notes=project.brief.constraints??[];
  function preview(){
    try{setReview({revision:project.headRevision,ops:batchDraft(project,ids,suffix)});setError('');}
    catch(e){setError((e as Error).message);}
  }
  return <dialog className="agent-selection" aria-label="选区与项目约定" ref={modal} onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>选区与项目约定</strong><button type="button" onClick={close}>关闭选区助手</button></header>
    <div><span>依赖范围</span><select aria-label="依赖范围" value={depth} onChange={e=>setDepth(Number(e.target.value) as 1|2|3)}>
      <option value={1}>直接相邻</option><option value={2}>两层以内</option><option value={3}>三层以内</option>
    </select></div>
    <dl>{(['selected','upstream','downstream'] as const).map((key,index)=><div key={key}>
      <dt>{['选中',prefix+'上游',prefix+'下游'][index]} · {ctx[key].length}</dt>
      <dd>{ctx[key].slice(0,20).map(n=>n.title).join('、')||'无'}{ctx[key].length>20&&' …'}</dd>
    </div>)}</dl>
    <section>
      <strong>项目约定 · {notes.length}/100</strong>
      <small>保存到当前项目简报。后续使用 Agent 时可能随项目发送，请勿填写密钥。</small>
      {suggestions.map(([line,hits])=><div key={line}>
        <span>共同描述 · {hits} 个节点<br/>{line}</span>
        <button disabled={locked} onClick={()=>setNote(line)}>填入约定</button>
      </div>)}
      {notes.map((n,i)=><div key={i}><span>{n}</span><button type="button" disabled={locked} aria-label={'移除约定 '+(i+1)}
        onClick={()=>{save(notes.filter((_,j)=>i!==j));setReview(undefined);}}>移除</button></div>)}
      <div><input aria-label="新项目约定" value={note} maxLength={500} placeholder="例如，保持清晨冷色光" onChange={e=>setNote(e.target.value)}/>
      <button type="button" disabled={locked||!note.trim()||notes.length>=100||notes.includes(note.trim())}
        onClick={()=>{save([...notes,note.trim()]);setNote('');setReview(undefined);}}>记住约定</button></div>
    </section>
    <section>
      <div><select aria-label="审阅角色" value={role} onChange={e=>setRole(e.target.value as keyof typeof specialistRoles)}>{Object.keys(specialistRoles).map(r=><option key={r}>{r}</option>)}</select>
        <button type="button" disabled={locked||!ctx.selected.length||ctx.selected.length>20} onClick={()=>{
          if(!compose(roleBrief(project,ids,role,depth)))setError('内容过长或已有专用指令，请先整理输入框和项目约定。');
        }}>写入对话草稿</button></div>
      <small>{specialistRoles[role]} 附带各组前 20 个节点和已保存约定，写入后可编辑，需手动发送。</small>
    </section>
    <LocalReviewPanel key={JSON.stringify([project.id,...ids])} {...{project,ids,locked,apply,close}}/>
    <section>
      <strong>批量追加描述</strong>
      <small>仅限 2 至 30 个待审批的独立图像或视频草稿。只修改提示词，不会提交生成。下游结果可能标记为待更新。</small>
      <textarea aria-label="批量追加描述" rows={2} maxLength={400} value={suffix} onChange={e=>{setSuffix(e.target.value);setReview(undefined);setError('');}}/>
      {!review?<button type="button" disabled={locked||!suffix.trim()} onClick={preview}>预览批量修改</button>:<>
        {review.ops.map((op,i)=><p key={op.nodeId}><b>{ctx.selected[i]?.title}</b>{op.params.prompt}</p>)}
        <div><button type="button" onClick={()=>setReview(undefined)}>放弃草案</button>
        <button type="button" disabled={locked} onClick={()=>{
          try{
            if(review.revision!==project.headRevision||JSON.stringify(review.ops)!==JSON.stringify(batchDraft(project,ids,suffix)))throw Error('选区或项目已变化，请重新预览。');
            if(apply(review.ops))close();else setError('应用失败，请核对当前项目状态。');
          }catch(e){setReview(undefined);setError((e as Error).message);}
        }}>应用到 {review.ops.length} 个草稿</button></div>
      </>}
    </section>
    {error&&<p role="alert">{error}</p>}
  </dialog>;
}
