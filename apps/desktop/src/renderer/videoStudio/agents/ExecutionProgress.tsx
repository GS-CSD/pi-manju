import {needsRemoteCheck,type CanvasWorkflowRun,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';
import type {MotionRenderTask} from '../../../canvas/motion/types';

export type ProgressSources={motion?:MotionRenderTask;run?:CanvasWorkflowRun;job?:VideoStudioJob};
const motionLabels={running:'渲染中',succeeded:'已完成',cancelled:'已取消',stale:'版本已改变',interrupted:'已中断',failed:'失败'};
const workflowLabels={running:'执行中',queued:'排队中',stopping:'正在停止',stopped:'已停止',succeeded:'已完成',failed:'失败',paused:'已暂停'};
const jobLabels={submitting:'提交中',queued:'排队中',running:'执行中',paused:'已暂停',retrying:'重试中',failed:'失败',succeeded:'已完成',cancelled:'已取消'};

// Reuse the workspace subscriptions. Opening this view never starts or polls a task.
export function ExecutionProgress({project,sources,focus}:{
  project:VideoProject;sources:ProgressSources;focus(id:string):void
}){
  const motion=sources.motion?.projectId===project.id?sources.motion:undefined;
  const run=sources.run?.projectId===project.id&&sources.run.project.id===project.id?sources.run:undefined;
  const job=sources.job?.projectId===project.id&&run?.jobs[sources.job.nodeId]?.id!==sources.job.id?sources.job:undefined;
  if(!motion&&!run&&!job)return null;
  function locate(id:string,revision:string){
    const node=project.graph.nodes.find(n=>n.id===id);
    return <div><small>{node?.title??'原节点已移除'}{revision!==project.headRevision?' · 其他版本':''}</small>
      {node&&<button type="button" onClick={()=>focus(id)}>定位节点</button>}</div>;
  }
  return <section aria-label="项目执行进度" aria-live="polite">
    <strong>项目执行进度</strong>
    {motion&&<article>
      <div><b>动画渲染 · {motionLabels[motion.status]}</b>
        {Number.isFinite(motion.progress)&&<small>上次进度 {Math.round(100*Math.max(0,Math.min(1,motion.progress)))}%</small>}
      </div>
      {Number.isFinite(motion.progress)&&<progress aria-label="动画渲染进度" max={1} value={motion.progress} style={{width:'100%'}}/>}
      {locate(motion.nodeId,motion.resultRevision??motion.sourceRevision)}
    </article>}
    {run&&<article><b>画布流程 · {workflowLabels[run.status]}</b>
      <small>已完成 {run.completedNodeIds.length} / {run.plan.executeNodeIds.length} 个节点 · 详细状态见队列</small></article>}
    {job&&<article><b>节点生成 · {needsRemoteCheck(job)?'待核对原任务':jobLabels[job.status]}</b>
      {locate(job.nodeId,job.revisionId)}</article>}
    <small>只读工作区已有进度，历史未决任务请在下方核对。</small>
  </section>;
}