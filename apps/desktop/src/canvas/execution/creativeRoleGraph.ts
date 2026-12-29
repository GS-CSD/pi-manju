export type RoleJob={role:string;dependsOn:string[]};
export async function runCreativeRoleGraph(jobs:RoleJob[],options:{
 signal:AbortSignal;run(role:string,dependencies:string[]):Promise<void>;
 event(role:string,status:'running'|'succeeded'|'failed'|'blocked'):Promise<void>;
}){
 if(jobs.length>6||new Set(jobs.map(j=>j.role)).size!==jobs.length
  ||jobs.some(j=>j.dependsOn.some(d=>d===j.role||!jobs.some(n=>n.role===d))))throw Error('NODE_AGENT_TASK_ROLE_DEPENDENCY');
 const all=new Map(jobs.map(j=>[j.role,j]));
 const check=new Set<string>();
 for(;;){const ready=jobs.filter(j=>!check.has(j.role)&&j.dependsOn.every(d=>check.has(d)));
  if(!ready.length)break;ready.forEach(j=>check.add(j.role));}
 if(check.size!==jobs.length)throw Error('NODE_AGENT_TASK_ROLE_DEPENDENCY');
 const status=new Map<string,'running'|'succeeded'|'failed'|'blocked'>(),active=new Map<string,Promise<void>>();
 try{while(status.size<jobs.length||active.size){
  options.signal.throwIfAborted();
  for(const job of jobs){
   if(status.has(job.role))continue;
   if(job.dependsOn.some(d=>['failed','blocked'].includes(status.get(d)??''))){
    status.set(job.role,'blocked');await options.event(job.role,'blocked');continue;
   }
   if(active.size>=2||!job.dependsOn.every(d=>status.get(d)==='succeeded'))continue;
   status.set(job.role,'running');
   const work=(async()=>{
    await options.event(job.role,'running');
    try{await options.run(job.role,job.dependsOn);status.set(job.role,'succeeded');await options.event(job.role,'succeeded');}
    catch(error){if(options.signal.aborted)throw error;status.set(job.role,'failed');await options.event(job.role,'failed');}
   })().finally(()=>active.delete(job.role));
   active.set(job.role,work);
  }
  if(active.size)await Promise.race(active.values());
  else if(status.size<all.size)throw Error('NODE_AGENT_TASK_ROLE_DEPENDENCY');
 }
 }finally{await Promise.allSettled(active.values());}
 return Object.fromEntries(status);
}
