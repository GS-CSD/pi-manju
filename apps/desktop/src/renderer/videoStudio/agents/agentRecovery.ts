import {isUnsettledJob, needsRemoteCheck} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../../videoStudioBridge';

type Row = {
  nodeId:string;
  videoJobId?:string;
  revisionId:string;
  summary:string;
  detail:string;
  attention:boolean;
  updated:number;
};
export type RecoverySnapshot = {rows:Row[]; warnings:string[]; total:number};
type Reader = Pick<VideoStudioBridge,'listAutonomousNodes'|'listJobs'>;

const statuses = {running:'运行中',paused:'已暂停',failed:'失败',stopped:'停止',review_required:'待人工审阅',succeeded:'评估通过'};
const jobStates = {submitting:'提交中',queued:'排队中',running:'执行中',retrying:'重试中',paused:'已暂停',failed:'失败',cancelled:'取消',succeeded:'已完成'};

async function readSource<T>(read:()=>Promise<T>|undefined){
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    return await Promise.race([read(),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('查询超时')),5000);
    })]);
  }finally{clearTimeout(timer);}
}

// Read only on demand. Keep a minimal view model, never the raw goals, job payloads or provider errors.
export async function recoverySnapshot(bridge:Reader, projectId:string):Promise<RecoverySnapshot>{
  if(!projectId.trim())throw Error('缺少项目。');
  const [runs,jobs]=await Promise.allSettled([
    readSource(()=>bridge.listAutonomousNodes?.(projectId)),
    readSource(()=>bridge.listJobs?.(projectId))
  ]);
  const rows:Row[]=[], warnings:string[]=[];
  if(runs.status==='fulfilled'&&runs.value){
    for(const run of runs.value){
      if(run.projectId!==projectId)continue;
      const attention=!!run.pendingEffect||run.jobs.some(isUnsettledJob)||['running','paused','failed','review_required'].includes(run.status);
      const note=run.pendingEffect==='generation'?'生成受理未确认，请勿重新提交':
        run.pendingEffect==='controller'?'模型调用未确认，请先核对原记录':
        run.jobs.some(isUnsettledJob)?'原记录含未决生成，请核对任务状态':'';
      rows.push({nodeId:run.nodeId,revisionId:run.revisionId,updated:run.updatedAt,attention,
        summary:'自主任务 · '+statuses[run.status],
        detail:['规划 '+run.ledger.rounds+'/'+run.policy.maxRounds+' · 工具 '+run.ledger.toolCalls+'/'+run.policy.maxToolCalls,note].filter(Boolean).join(' · ')});
    }
  }else warnings.push('自主任务记录不可用');
  if(jobs.status==='fulfilled'&&jobs.value){
    for(const job of jobs.value){
      if(job.projectId!==projectId||!isUnsettledJob(job))continue;
      const detail=needsRemoteCheck(job)?'查询中断，远端结果未确认，请核对原任务':
        job.remoteTaskId?'已有远端记录，请查看原任务':'无远端回执，请勿重复提交';
      rows.push({nodeId:job.nodeId,revisionId:job.revisionId,
        ...(job.capabilityId==='video.generate'&&job.remoteTaskId?{videoJobId:job.id}:{}),attention:true,updated:Date.parse(job.updatedAt),
        summary:'生成记录 · '+(needsRemoteCheck(job)?'查询中断，待核对':jobStates[job.status]),detail});
    }
    if(jobs.value.length>=100)warnings.push('生成记录仅核对最近 100 条');
  }else warnings.push('生成记录不可用');
  rows.sort((a,b)=>Number(b.attention)-Number(a.attention)||b.updated-a.updated);
  return {rows:rows.slice(0,20),total:rows.length,warnings};
}
