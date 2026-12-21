import {createContext, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {Film} from 'lucide-react';
import {canvasWorkflowActiveNodeIds, isCanvasWorkflowActive, type CanvasWorkflowRun, type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';
import './videoGenerationProgress.css';

type Task = {label:string; start?:string; progress?:number; retry?:boolean};
const ProgressContext=createContext<ReadonlyMap<string,Task>>(new Map());

export function videoTask(job:VideoStudioJob):Task|undefined {
  if(job.capabilityId!=='video.generate')return;
  const label=job.status==='submitting' ? (job.manifestId==='studio-libtv-cli'?'LibTV 处理中':'正在提交')
    : job.status==='queued'?'平台排队中'
    : job.status==='running'?(job.progress===1?'等待成片':'视频生成中')
    : job.status==='retrying'?'等待重试':undefined;
  if(!label)return;
  return {label,start:job.createdAt,progress:job.progress,retry:job.status==='retrying'};
}

// Only live receipts and approved preparations animate. A restored project can
// still contain old "running" flags while its workflow is paused.
export function VideoProgressScope({children,projectId,run,single,preparing}:{
  children:ReactNode;projectId:string;run?:CanvasWorkflowRun;single?:VideoStudioJob;
  preparing?:{projectId:string;nodeId:string;start:string};
}){
  const tasks=useMemo(()=>{
    const result=new Map<string,Task>();
    if(run?.projectId===projectId && isCanvasWorkflowActive(run)){
      for(const id of canvasWorkflowActiveNodeIds(run)){
        const job=Object.hasOwn(run.jobs,id)?run.jobs[id]:undefined;
        if(!job){
          if(run.status!=='stopping')result.set(id,{label:'准备素材中'});
        }else if(job.projectId===projectId && job.nodeId===id){
          const task=videoTask(job);
          if(task)result.set(id,task);
        }
      }
    }
    if(single?.projectId===projectId){
      const task=videoTask(single);
      if(task)result.set(single.nodeId,task);
    }
    if(preparing?.projectId===projectId)result.set(preparing.nodeId,{label:'准备提交',start:preparing.start});
    return result;
  },[projectId,run,single,preparing]);
  return <ProgressContext.Provider value={tasks}>{children}</ProgressContext.Provider>;
}

function Elapsed({start}:{start:string}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[]);
  const seconds=Math.floor((now-Date.parse(start))/1000);
  if(!Number.isFinite(seconds)||seconds<0)return null;
  return <time className="vg-time" aria-label="已用时间">{String(Math.floor(seconds/60)).padStart(2,'0')}:{String(seconds%60).padStart(2,'0')}</time>;
}

export function VideoProgressBar({task,title,card=false}:{task:Task;title:string;card?:boolean}){
  const {progress,label,retry}=task;
  const percent=typeof progress==='number' && progress>=0 && progress<=1
    ? Math.min(progress<1?99:100,Math.round(progress*100)) : undefined;
  return <div className="vg-meter" data-retry={retry||undefined}>
    <div className="vg-info">
      {card && <Film aria-hidden size={16}/>}
      <b>{label}</b>
      {card && task.start && <Elapsed start={task.start}/>}
      {percent!==undefined && <strong>{percent}%</strong>}
    </div>
    <div className="vg-track" role="progressbar" aria-label={title+' · '+label}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div className="vg-fill" style={percent===undefined?undefined:{width:percent+'%'}}/>
    </div>
  </div>;
}

export function VideoGenerationPreview({node,poster,children}:{node:StudioNode;poster?:string;children:ReactNode}){
  const task=useContext(ProgressContext).get(node.id);
  if(!task)return <>{children}</>;
  return <div className="vg-preview">
    {poster && <img src={poster} alt="" draggable={false}/>}
    <VideoProgressBar task={task} title={node.title} card/>
  </div>;
}
