import {useEffect,useRef,useState} from 'react';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import {StudioExecutionLogs} from '../StudioExecutionLogs';
import {OriginalVideoButton} from './OriginalVideoButton';
import {recoverySnapshot,type RecoverySnapshot} from './agentRecovery';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {FullSceneAutomationController} from '../modeling/useFullSceneAutomation';
import {nodeTaskPhase,nodeTaskStatus,nodeTaskError} from './nodeTaskLabels';
import '../canvas/agentSelection.css';

import {ExecutionProgress,type ProgressSources} from './ExecutionProgress';
import {ChatTaskProgress,type ChatScope} from './ChatTaskProgress';

export function AgentMonitor({project,controller,connected,focus,close,bridge,chat,sources}:{
  sources?:ProgressSources;
  chat?:ChatScope;
  bridge?:VideoStudioBridge;
  project:VideoProject;controller:FullSceneAutomationController;connected:boolean;focus(id:string):void;close():void;
}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close();},[]);
  const [snapshot,setSnapshot]=useState<RecoverySnapshot>();
  const [logs,setLogs]=useState(false);
  const [reading,setReading]=useState(false);
  const request=useRef(0);
  useEffect(()=>()=>{request.current++;},[]);
  async function readHistory(){
    if(!bridge||reading)return;
    const token=++request.current;
    setReading(true);
    try{
      const result=await recoverySnapshot(bridge,project.id);
      if(token===request.current)setSnapshot(result);
    }catch{
      if(token===request.current)setSnapshot({rows:[],total:0,warnings:['无法核对本地任务记录']});
    }finally{if(token===request.current)setReading(false);}
  }
  const {task,busy,lookupFailed,recheck}=controller;
  const node=project.graph.nodes.find(n=>n.id===task?.nodeId);
  const terminal=task&&task.status!=='running'&&!task.settling;
  const attention=project.graph.nodes.filter(n=>['paused','failed','stale','retrying','running','queued'].includes(n.status));
  return <dialog className="agent-selection" ref={ref} aria-label="Agent 任务" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>Agent 任务</strong><button onClick={close}>关闭记录</button></header>
    {bridge?.listJobs&&<button type="button" onClick={()=>{setLogs(!logs);setSnapshot(undefined);request.current++;setReading(false);}}>
      {logs?'返回任务概览':'查看本项目执行日志'}</button>}
    {logs?<StudioExecutionLogs key={project.id} embedded scoped project={project} bridge={bridge} localError="" onClose={()=>setLogs(false)}/>:<>
    <p><small>当前项目 · 节点 Agent、渲染、生成与对话任务。</small></p>
    <section aria-live="polite">
      {!connected?<p>此环境没有任务查询服务。</p>:<>
        {lookupFailed&&<p role="alert">任务状态暂不可用。已保留原版本，恢复连接后只查询原任务。</p>}
        {!task&&!lookupFailed&&<p>{busy?'正在核对后台状态…':'没有节点 Agent 自动任务记录'}</p>}
        {task&&<>
          <div><b>{node?.title??'原节点已移除'}</b><span>{task.settling?'正在收尾':nodeTaskStatus[task.status]}</span></div>
          <p>{lookupFailed?'上次记录 · ':''}{nodeTaskPhase[task.phase]??'建立任务'} · 工具 {task.toolCalls}/{task.policy.maxToolCalls} · 模型请求 {task.modelCalls??0} · 修正 {task.repairs}/{task.policy.maxRepairs}</p>
          {task.currentRevision!==project.headRevision&&<small>记录与当前版本不同，未覆盖项目。</small>}
          {task.error&&<p>{task.error.startsWith('NODE_AGENT_TASK_')?nodeTaskError(task.error):'任务需要处理，请回到节点检查记录。'}</p>}
          {node&&<button onClick={()=>focus(node.id)}>定位原节点</button>}
        </>}
        {!terminal&&<button onClick={recheck}>重新核对状态</button>}
      </>}
    </section>
    {sources&&<ExecutionProgress sources={sources} project={project} focus={focus}/>}
    {chat&&<ChatTaskProgress key={JSON.stringify([project.id,chat.conversationId])} projectId={project.id} scope={chat} bridge={bridge}/>}
    {bridge&&(bridge.listJobs||bridge.listAutonomousNodes)&&<section aria-label="恢复核对">
      <div><strong>恢复核对</strong><button disabled={reading} onClick={()=>void readHistory()}>{reading?'核对中…':'核对本地记录'}</button></div>
      <small>查看自主任务及最近 100 条生成记录中的未决项。两类记录可能关联同一次生成。读取本地记录不访问供应商。</small>
      {snapshot&&!reading&&<>
        {snapshot.warnings.map(w=><p role="alert" key={w}>{w}</p>)}
        {!snapshot.total&&!snapshot.warnings.length&&<small>没有自主任务或未决生成记录。</small>}
        {snapshot.rows.map((row,index)=>{
          const target=project.graph.nodes.find(n=>n.id===row.nodeId);
          return <article key={index}>
            <div><b>{target?.title??'原节点已移除'} · {row.summary}</b>
              {target&&<button onClick={()=>focus(target.id)}>定位节点</button>}</div>
            <p>{row.detail}</p>
            {target?.capabilityId==='video.generate'&&row.videoJobId&&
              <OriginalVideoButton key={row.videoJobId} bridge={bridge} query={{projectId:project.id,nodeId:target.id,jobId:row.videoJobId}}/>}
            {row.revisionId!==project.headRevision&&<small>记录版本不同，仅供核对。</small>}
          </article>;
        })}
        {snapshot.total>20&&<small>共 {snapshot.total} 条记录，仅显示前 20 条，优先列出需处理的记录。</small>}
      </>}
    </section>}
    <section><strong>进行中或需处理的节点 · {attention.length}</strong>
      {attention.slice(0,50).map(n=><div key={n.id}><span>{n.title}</span><button onClick={()=>focus(n.id)}>
        {({paused:'已暂停',failed:'失败',stale:'待更新',retrying:'重试中',running:'运行中',queued:'排队中'} as Record<string,string>)[n.status]} · 定位</button></div>)}
      {attention.length>50&&<small>仅显示前 50 项</small>}
      <small>核对不会重放提交。受理情况不明时，请先从原节点查看记录。</small>
    </section></>}
  </dialog>;
}
