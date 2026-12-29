import {useEffect,useRef,useState} from 'react';
import type {VideoProject,ProjectOperation,LocalRecipe,StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {approveRecipe,expandRecipe,proposeRecipe} from './recipes';
import './agentSelection.css';

const modes={sequence:'图片 → 视频',image:'图片',video:'视频'};
export function RecipeDialog({project,locked,save,insert,close,position}:{
  project:VideoProject;locked:boolean;save(items:LocalRecipe[]):void;insert(ops:ProjectOperation[]):boolean;
  close():void;position():StudioNode['position'];
}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close();},[]);
  const [id,setId]=useState(''),[title,setTitle]=useState(''),[instruction,setInstruction]=useState('');
  const [mode,setMode]=useState<LocalRecipe['mode']>('sequence');
  const [active,setActive]=useState(''),[subject,setSubject]=useState(''),[error,setError]=useState('');
  const items=project.graph.recipes??[];
  function perform(fn:()=>void){
    if(locked)return;
    try{setError('');fn();}catch(e){setError((e as Error).message);}
  }
  return <dialog className="agent-selection" aria-label="节点注册" ref={ref} onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>节点注册 · {items.length}/24</strong><button onClick={close}>关闭注册</button></header>
    <small>仅在本项目展开为原生草稿。批准定义后仍需单独审批生成。移除定义会保留画布上的草稿。</small>
    <section>
      <div><input aria-label="节点标识" placeholder="标识，如 dawn" maxLength={32} value={id} onChange={e=>setId(e.target.value)}/>
        <select aria-label="输出结构" value={mode} onChange={e=>setMode(e.target.value as LocalRecipe['mode'])}>
          {Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select></div>
      <input aria-label="定义名称" placeholder="节点名称" maxLength={40} value={title} onChange={e=>setTitle(e.target.value)}/>
      <textarea aria-label="固定描述" placeholder="附加到每个草稿的纯文本描述" rows={2} maxLength={400} value={instruction} onChange={e=>setInstruction(e.target.value)}/>
      <button disabled={locked||!id||!title.trim()||!instruction.trim()} onClick={()=>perform(()=>{
        save(proposeRecipe(items,{id:'local.'+id,title,mode,instruction}));setId('');setTitle('');setInstruction('');
      })}>提交定义待审</button>
    </section>
    {error&&<p role="alert">{error}</p>}
    {items.slice().reverse().map(item=><section key={item.id}>
      <div><b>{item.title} · {modes[item.mode]}</b><small>{item.approvedAt?'已批准':'待审'}</small></div>
      <small>{item.id} · v1 · 文本输入 · 仅创建草稿</small>
      <p>{item.instruction}</p>
      <div><button disabled={locked} onClick={()=>perform(()=>{save(items.filter(r=>r.id!==item.id));setActive('');})}>{item.approvedAt?'移除定义':'驳回并移除'}</button>
      {item.approvedAt?<button disabled={locked} onClick={()=>{setSubject('');setActive(item.id);}}>使用定义</button>:
        <button disabled={locked} onClick={()=>perform(()=>save(approveRecipe(items,item.id)))}>批准定义</button>}</div>
      {item.approvedAt&&active===item.id&&<>
        <textarea aria-label="本次输入" rows={2} placeholder="本次镜头的内容" maxLength={1000} value={subject} onChange={e=>setSubject(e.target.value)}/>
        <button disabled={locked||!subject.trim()} onClick={()=>perform(()=>{
          if(!insert(expandRecipe(project,item.id,subject,position())))throw Error('无法插入，请核对项目和连线。');
        })}>展开到画布</button>
      </>}
    </section>)}
  </dialog>;
}
