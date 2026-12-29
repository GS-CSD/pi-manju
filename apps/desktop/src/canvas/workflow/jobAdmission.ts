import {SharedWait,type SharedConnectionLimits} from './sharedConnectionLimits';
import {setTimeout as delay} from 'node:timers/promises';
import {readFileSync,readdirSync,renameSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import path from 'node:path';
import {DEFAULT_CANVAS_WORKFLOW_SCHEDULING,isUnsettledJob,workflowCapacity} from '@jarvis/runtime/videoStudio/browser';
import {parseVideoStudioJob,type VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';

export type JobWrite = {
  signal?:AbortSignal;
  expected?:VideoStudioJob;
  observed?:VideoStudioJob[];
  acknowledged?:string;
  limit?:number;
};

// SQLite supplies an OS-released local mutex only. JSON is the sole ledger:
// a process can die on either side of rename without stranding a second lease.
export async function commitSnapshot(directory:string,commit:()=>void){
  for(let attempt=0;;attempt++){
    try{return locked(directory,commit);}
    catch(error){
      // Windows may temporarily deny replacement while another host reads.
      // Drop the mutex before waiting and repeat the snapshot check on retry.
      const {code,syscall}=error as NodeJS.ErrnoException;
      if(attempt>=5||syscall!=='rename'||(code!=='EPERM'&&code!=='EBUSY'&&code!=='EACCES'))throw error;
      await delay(8*2**attempt);
    }
  }
}

function locked(directory:string,commit:()=>void){
  const {DatabaseSync}=process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  const lock=new DatabaseSync(path.join(directory,'.studio-writes.sqlite'));
  try{
    lock.exec('PRAGMA busy_timeout=500; BEGIN IMMEDIATE');
    commit();
  }finally{lock.close();}
}

function readJob(file:string){
  const job=parseVideoStudioJob(JSON.parse(readFileSync(file,'utf8')));
  if(path.basename(file)!==job.id+'.json')throw Error('任务记录不匹配。');
  return job;
}

function checkAdmission(directory:string,job:VideoStudioJob,write:JobWrite,observed:Map<string,VideoStudioJob>){
  // Reuse the async scan done for validation. Only concurrent additions
  // and unsettled jobs need their contents read again under the mutex.
  const active:VideoStudioJob[]=[];
  for(const name of readdirSync(directory)){
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name))continue;
    const id=name.slice(0,-5);
    if(id===job.id)throw Error('任务已存在，未提交。');
    const known=observed.get(id);
    if(known&&!isUnsettledJob(known))continue;
    const old=readJob(path.join(directory,name));
    const same=old.projectId===job.projectId&&old.nodeId===job.nodeId;
    if(same&&!known)throw Error('节点已有新的执行记录，未重复提交。');
    if(!isUnsettledJob(old))continue;
    if(same&&old.id===write.acknowledged&&old.status==='paused'&&
       old.pauseReason==='submission_outcome_unknown'&&!old.remoteTaskId)continue;
    // A previously acknowledged ambiguous record is superseded by a later job.
    if(!old.remoteTaskId&&old.pauseReason==='submission_outcome_unknown'&&
      write.observed!.some(j=>j.projectId===old.projectId&&j.nodeId===old.nodeId&&j.createdAt>old.createdAt))continue;
    if(same)throw Error('该节点仍有未决任务，未重复提交。');
    active.push(old);
  }
  const limits={...DEFAULT_CANVAS_WORKFLOW_SCHEDULING};
  if(write.limit!==undefined)limits.maxPerConnection=write.limit;
  const reason=workflowCapacity([],limits,Date.now(),undefined,active).blockedBy(job.projectId,job.connectionId);
  if(reason)throw Error(reason+'，未提交。');
}

export async function publishJob(directory:string,file:string,temp:string,job:VideoStudioJob,shared:SharedConnectionLimits,write?:JobWrite){
  const observed=write?.observed&&new Map(write.observed.map(old=>[old.id,old]));
  const debit=job.status==='submitting'&&(observed||write?.expected?.status==='retrying');
  const publish=()=>commitSnapshot(directory,()=>{
    if(debit)write?.signal?.throwIfAborted();
    if(write?.expected){
      const current=readJob(file);
      // A trace may be attached independently, but execution state must still
      // be exactly the state on which this attempt was based.
      // Cancelling before the POST returns only marks the attempt unknown.
      // The matching original response can still establish its remote ID.
      const original=write.expected;
      const accepted=original.status==='submitting'&&current.status==='paused'&&
        current.pauseReason==='submission_outcome_unknown'&&!current.remoteTaskId&&
        current.attempts===original.attempts&&current.inputHash===original.inputHash&&
        current.projectId===job.projectId&&current.nodeId===job.nodeId&&current.revisionId===job.revisionId&&
        (Boolean(job.remoteTaskId)||job.status==='succeeded');
      if(!accepted&&!isDeepStrictEqual({...current,agentRun:undefined},{...original,agentRun:undefined}))
        throw Error('任务状态已更新，请重新核对原任务。');
    }else if(write&&observed)checkAdmission(directory,job,write,observed);
    if(debit)shared.submit(job.connectionId,()=>renameSync(temp,file));
    else renameSync(temp,file);
  });
  for(;;){
    try{return await publish();}
    catch(error){
      if(!(error instanceof SharedWait)||!write?.signal)throw error;
      // A peer won the last token after scheduling. No intent has been
      // written yet. Leave both critical sections before waiting.
      await shared.wait(error.until-Date.now(),write.signal);
    }
  }
}
