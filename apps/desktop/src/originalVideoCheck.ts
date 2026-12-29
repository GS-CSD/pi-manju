import type {VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';
import {isUnsettledJob,needsRemoteCheck} from '@jarvis/runtime/videoStudio/browser';

export type OriginalVideoQuery={projectId:string;nodeId:string;jobId:string};
const states=['succeeded','failed','cancelled','pending','unconfirmed','missing','cooldown'] as const;
export type OriginalVideoState=typeof states[number];

export function isVideoQuery(value:unknown):value is OriginalVideoQuery{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==3)return false;
  return ['projectId','nodeId','jobId'].every(key=>{
    const id=(value as Record<string,unknown>)[key];
    return Object.hasOwn(value,key)&&typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id)
      &&!id.includes('..')&&!Object.hasOwn(Object.prototype,id)&&id!=='prototype';
  });
}
export function publicVideoState(state:OriginalVideoState){
  if(!states.includes(state))throw Error('原任务状态无效。');
  return state;
}

// Only the saved job owns the remote identifier. No prompt, URL, resume or submit operation is accepted here.
export function createOriginalVideoCheck(source:{
  getJob(id:string):Promise<VideoStudioJob|undefined>;
  pollJob(id:string):Promise<VideoStudioJob>;
}){
  const pending=new Map<string,Promise<OriginalVideoState>>();
  async function check({projectId,nodeId,jobId}:OriginalVideoQuery):Promise<OriginalVideoState>{
    const matches=(job:VideoStudioJob)=>job.projectId===projectId&&job.nodeId===nodeId&&job.id===jobId&&job.capabilityId==='video.generate';
    const job=await source.getJob(jobId);
    if(!job||!matches(job))throw Error('原任务不匹配。');
    if(!isUnsettledJob(job))return terminal(job);
    if(!job.remoteTaskId)return 'missing';
    if(Date.parse(job.nextPollAt??'')>Date.now())return 'cooldown';
    if(job.status==='paused'&&!needsRemoteCheck(job))return 'unconfirmed';
    const next=await source.pollJob(jobId);
    if(!matches(next)||next.remoteTaskId!==job.remoteTaskId)throw Error('原任务标识已变化。');
    return needsRemoteCheck(next)||next.status==='paused'?'unconfirmed':isUnsettledJob(next)?'pending':terminal(next);
  }
  function terminal(job:VideoStudioJob){
    if(job.status==='succeeded'||job.status==='failed'||job.status==='cancelled')return job.status;
    return 'unconfirmed';
  }
  return async (query:OriginalVideoQuery)=>{
    if(!isVideoQuery(query))throw Error('原任务参数无效。');
    const key=JSON.stringify([query.projectId,query.nodeId,query.jobId]);
    const active=pending.get(key);
    if(active)return active;
    const task=check(query).finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  };
}
