import type {VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';
import {isUnsettledJob,canvasWorkflowActiveNodeIds, isCanvasWorkflowActive, needsRemoteCheck, workflowCapacity, workflowRateLimited,
  type CanvasWorkflowRun, type CanvasWorkflowScheduling, type WorkflowQueueSnapshot} from '@jarvis/runtime/videoStudio/browser';
import {WorkflowReadyQueue} from './workflowReadyQueue';
import {WorkflowFeedback} from './workflowFeedback';
import {WorkflowDelays} from './workflowDelays';
import {WorkflowMetrics} from './workflowMetrics';

export type QueueState = {ready: WorkflowReadyQueue; paused: boolean; connections: Map<string,string>};
export type Ticket = {nodeId:string; connectionId:string};
type Consumer = {run:CanvasWorkflowRun; candidates():Ticket[]; grant(ticket:Ticket):void};
const terminal = (status?:string) => status === 'succeeded' || status === 'failed' || status === 'cancelled';
const key = (run:CanvasWorkflowRun,id:string) => JSON.stringify([run.id,id]);

/** Pending requests do not own I/O slots. A permit is released in finally, even on transport failure. */
class PermitPool {
  readonly active = new Set<string>();
  private readonly waiting = new Set<() => void>();
  constructor(readonly limit:number) {}
  async use<T>(id:string, signal:AbortSignal, operation:()=>Promise<T>) {
    signal.throwIfAborted();
    if (this.active.size >= this.limit) await new Promise<void>((resolve,reject) => {
      const grant = () => { signal.removeEventListener('abort',abort); this.active.add(id); resolve(); };
      const abort = () => { this.waiting.delete(grant); reject(signal.reason); };
      this.waiting.add(grant); signal.addEventListener('abort',abort,{once:true});
    });
    this.active.add(id);
    try { signal.throwIfAborted(); return await operation(); }
    finally {
      this.active.delete(id);
      const next = this.waiting.values().next().value;
      if (next) { this.waiting.delete(next); next(); }
    }
  }
}

/** One local scheduler per execution service. All permits are acquired synchronously
 * before creating a worker. Live queues and telemetry never enter the run journal. */
export class WorkflowScheduler {
  readonly states = new Map<string,QueueState>();
  readonly metrics:WorkflowMetrics;
  readonly feedback:WorkflowFeedback;
  readonly delays:WorkflowDelays;
  readonly submits:PermitPool;
  readonly queries:PermitPool;
  readonly submitting = new Set<string>();
  private readonly consumers = new Map<string,Consumer>();
  private readonly credits = new Map<string,Map<string,number>>();
  private readonly skipped = new Map<string,number>();
  private readonly timers = new Map<string,AbortController>();
  private readonly pendingChecks = new Map<string,Promise<unknown>>();
  private policyChanged=new AbortController();
  signalPolicy() {
    this.policyChanged.abort();this.policyChanged=new AbortController();
  }
  async waitToRetry(run:CanvasWorkflowRun,connection:string,signal:AbortSignal) {
    while(!signal.aborted) {
      const state=this.states.get(run.id);
      if(!state)return;
      const now=this.now();
      const due=Math.max(this.feedback.inspect(connection,now).cooldownUntil??0,this.capacity().cooldownOn(connection));
      if(!state.paused && due<=now)return;
      await this.delays.wait(state.paused ? Infinity : due-now,AbortSignal.any([signal,this.policyChanged.signal]));
    }
  }
  private last?:string;
  private scheduled = false;
  constructor(private runs:Map<string,CanvasWorkflowRun>, private limits:CanvasWorkflowScheduling,
    private now:()=>number, submitLimit=limits.maxActiveNodes, pollLimit=limits.maxActiveNodes) {
    this.submits = new PermitPool(submitLimit); this.queries = new PermitPool(pollLimit);
    this.metrics = new WorkflowMetrics(now()); this.feedback = new WorkflowFeedback(limits.maxPerConnection);
    this.delays = new WorkflowDelays(now);
  }
  prepare(run:CanvasWorkflowRun) {
    const time=this.now();
    const ready=new WorkflowReadyQueue(run.project,run.plan.executeNodeIds,time,(...args)=>this.feedback.estimate(...args),
      id=>this.metrics.ready(run,id,this.now()));
    const approved=new Set(run.plan.executeNodeIds);
    const connections=new Map(run.project.graph.nodes.filter(n=>approved.has(n.id)).map(n=>[n.id,n.providerBinding?.connectionId??'']));
    const state={ready,paused:false,connections};
    this.states.set(run.id,state);
    return state;
  }
  watchHolds?:()=>()=>void;
  private unwatch?:()=>void;
  heldJobs(){
    return [...this.direct].filter(([id,hold])=>id===hold.jobId).map(([id])=>id);
  }
  register(consumer:Consumer) {
    this.consumers.set(consumer.run.id,consumer);
    this.unwatch??=this.watchHolds?.();
    this.wake();
  }
  withdraw(id:string) {
    this.consumers.delete(id);
    this.skipped.delete(id);
    for (const [connection,pool] of this.credits) {
      pool.delete(id); if (!pool.size) this.credits.delete(connection);
    }
    if (!this.consumers.size) {
      this.timers.get('release')?.abort();
      this.unwatch?.();
      this.unwatch=undefined;
    }
  }
  release(id:string) {
    this.withdraw(id);this.states.delete(id);this.metrics.release(id);this.wake();
  }
  // Standalone jobs have no workflow journal. Hold capacity from admission
  // through the durable terminal receipt, not just until POST returns.
  private direct=new Map<string,{projectId:string;connectionId:string;nodeId:string;jobId?:string;receipt?:VideoStudioJob}>();
  private directPolls=new Map<string,Promise<VideoStudioJob>>();
  private capacity(except?:string) {
    const holds=except ? [...this.direct].filter(([id])=>id!==except).map(([,v])=>v) : this.direct.values();
    return workflowCapacity(this.runs.values(),this.limits,this.now(),id=>this.states.get(id)?.paused ?? false,holds);
  }
  restoreDirect(jobs:VideoStudioJob[]){
    const owned=new Set([...this.runs.values()].flatMap(run=>Object.values(run.jobs).map(j=>j.id)));
    const latest=new Map<string,VideoStudioJob>();
    const keyOf=(job:VideoStudioJob)=>JSON.stringify([job.projectId,job.nodeId]);
    for(const job of jobs){
      const key=keyOf(job),prev=latest.get(key);
      if(!prev||prev.createdAt<job.createdAt)latest.set(key,job);
    }
    for(const job of jobs){
      if(owned.has(job.id)||!isUnsettledJob(job))continue;
      if(job.remoteTaskId||latest.get(keyOf(job))===job)
        this.direct.set(job.id,{projectId:job.projectId,connectionId:job.connectionId,nodeId:job.nodeId,jobId:job.id});
    }
  }
  directReceipt(job:VideoStudioJob){
    for(const [key,hold] of this.direct){
      if(hold.projectId!==job.projectId||hold.connectionId!==job.connectionId||hold.nodeId!==job.nodeId)continue;
      if(hold.jobId ? hold.jobId!==job.id : job.status!=='submitting'||job.attempts!==0)continue;
      hold.jobId=job.id;
      // A cancellation can be committed before the submitting call unwinds.
      if(key!==job.id)hold.receipt=job;
      else if(!isUnsettledJob(job)){this.direct.delete(key);this.wake();}
      return;
    }
  }
  async directSubmit(projectId:string,nodeId:string,connectionId:string,run:()=>Promise<VideoStudioJob>,retry?:VideoStudioJob){
    if(retry&&[...this.direct.entries()].some(([key,h])=>key!==retry.id&&h.jobId===retry.id))
      throw Error('正在处理原任务，请勿重复提交。');
    const slots=this.capacity(retry?.id);
    const reason=slots.blockedBy(projectId,connectionId);
    if(reason)throw Error(reason+'，请稍后再试，未提交。');
    const start=this.now(),owner='direct:'+crypto.randomUUID();
    if(!this.feedback.take(connectionId,start,slots.busyOn(connectionId),owner))
      throw Error('连接正在限流或冷却，未提交。');
    const hold={projectId,nodeId,connectionId,jobId:retry?.status==='retrying'?retry.id:undefined,receipt:undefined as VideoStudioJob|undefined};
    if(retry)this.direct.delete(retry.id);
    this.direct.set(owner,hold);
    let job:VideoStudioJob|undefined;
    try{
      job=await this.submits.use(owner,new AbortController().signal,run);
      return job;
    }finally{
      this.direct.delete(owner);
      const receipt=hold.receipt??job??retry;
      if(receipt&&isUnsettledJob(receipt))
        this.direct.set(receipt.id,{projectId,nodeId,connectionId:receipt.connectionId,jobId:receipt.id});
      this.feedback.finish(connectionId,this.now(),job,this.now()-start,owner);
      this.wake();
    }
  }
  async directPoll(id:string,operation:()=>Promise<VideoStudioJob>){
    const existing=this.directPolls.get(id);
    if(existing)return existing;
    const work=this.directQuery(operation);
    this.directPolls.set(id,work);
    try{return await work;}finally{this.directPolls.delete(id);}
  }
  directQuery<T>(operation:()=>Promise<T>){
    return this.queries.use('query:'+crypto.randomUUID(),new AbortController().signal,operation);
  }
  private alarm(at:number) {
    this.timers.get('release')?.abort(); this.timers.delete('release');
    if (!Number.isFinite(at) || !this.consumers.size) return;
    const timer=new AbortController();this.timers.set('release',timer);
    void this.delays.wait(Math.max(1,at-this.now()),timer.signal).then(()=>{if(!timer.signal.aborted)this.wake();});
  }
  wake() {
    if (this.scheduled || !this.consumers.size) return;
    this.scheduled=true;
    queueMicrotask(()=>{
      this.scheduled=false;
      const slots=this.capacity();
      let release=slots.nextRelease;
      // Deficit round-robin per connection. Every reservation costs one unit.
      // Never bank unbounded credit while a project is idle, paused or at capacity.
      for (;;) {
        const list=[...this.consumers.values()];
        const offset=list.findIndex(c=>c.run.id===this.last)+1;
        const round=[...list.slice(offset),...list.slice(0,offset)];
        const offers=round.map(c=>({c, tickets:c.candidates()})); // also drain stopped runs when full
        if (slots.full() || this.submitting.size>=this.submits.limit) break;
        const eligible=new Map<string,Set<string>>();
        for(const {c,tickets} of offers) for(const {connectionId:conn} of tickets) {
          if (slots.blockedBy(c.run.projectId,conn)) continue;
          const gate=this.feedback.inspect(conn,this.now());
          if(gate.cooldownUntil!==undefined) {release=Math.min(release,gate.cooldownUntil);continue;}
          if(slots.busyOn(conn)>=gate.limit)continue;
          let ids=eligible.get(conn);if(!ids)eligible.set(conn,ids=new Set());ids.add(c.run.id);
        }
        for(const [conn,ids] of eligible) {
          let pool=this.credits.get(conn); if(!pool)this.credits.set(conn,pool=new Map());
          for(const id of ids) if(!pool.has(id))pool.set(id,1);
          if(![...ids].some(id=>pool.get(id)!>0)) for(const id of ids)pool.set(id,1);
        }
        // Prefer a contested first choice to filling the last service slot with
        // a private lane. Keep the rotating project order for ties.
        const contention = (offer:typeof offers[number]) => {
          const first=offer.tickets[0]?.connectionId;
          return first && eligible.get(first)?.has(offer.c.run.id) && this.credits.get(first)?.get(offer.c.run.id)
            ? eligible.get(first)!.size : 0;
        };
        // A private connection must still get a turn when a contested pool
        // continuously refills a single global slot.
        const rank = (offer:typeof offers[number]) =>
          (this.skipped.get(offer.c.run.id) ?? 0) >= list.length ? Infinity : Math.max(1,contention(offer));
        offers.sort((a,b)=>rank(b)-rank(a));
        let granted=false;
        outer: for(const {c,tickets} of offers) for(const ticket of tickets) {
          const conn=ticket.connectionId,id=c.run.id;
          if(!eligible.get(conn)?.has(id))continue;
          const pool=this.credits.get(conn)!;
          if(!pool.get(id) || !this.feedback.take(conn,this.now(),slots.busyOn(conn),key(c.run,ticket.nodeId)))continue;
          if(!slots.reserve(c.run.projectId,conn)) throw Error('Inconsistent workflow capacity');
          pool.set(id,pool.get(id)!-1);this.last=id;
          for (const {c:other,tickets:choices} of offers) {
            const otherId=other.run.id;
            if (otherId!==id && choices.some(t=>eligible.get(t.connectionId)?.has(otherId)))
              this.skipped.set(otherId,(this.skipped.get(otherId)??0)+1);
            else this.skipped.delete(otherId);
          }
          this.submitting.add(key(c.run,ticket.nodeId));c.grant(ticket);granted=true;break outer;
        }
        if(!granted)break;
      }
      this.alarm(release);
    });
  }
  releaseSubmit(run:CanvasWorkflowRun,nodeId:string) {
    if(this.submitting.delete(key(run,nodeId)))this.wake();
  }
  submit<T>(run:CanvasWorkflowRun,id:string,signal:AbortSignal,fn:()=>Promise<T>) {
    return this.submits.use(key(run,id),signal,fn);
  }
  async poll<T>(run:CanvasWorkflowRun,id:string,signal:AbortSignal,fn:()=>Promise<T>):Promise<T> {
    const k=key(run,id);
    const pending=this.pendingChecks.get(k);
    if(pending)return pending as Promise<T>;
    const work=this.queries.use(k,signal,fn);this.pendingChecks.set(k,work);
    try {return await work;} finally {this.pendingChecks.delete(k);}
  }
  snapshot(run?:CanvasWorkflowRun,filter?:string):WorkflowQueueSnapshot {
    const now=this.now(), slots=this.capacity();
    const state=run && this.states.get(run.id);
    const result:WorkflowQueueSnapshot={now,paused:state?.paused??false,nodes:[],connections:[],slots:{
      submitting:0,remote:0,polling:0,maxSubmitting:this.submits.limit,maxRemote:this.limits.maxActiveNodes,maxPolling:this.queries.limit}};
    if(!run)return result;
    const active=new Set(canvasWorkflowActiveNodeIds(run));
    const connections=state?.connections??new Map(run.project.graph.nodes.map(n=>[n.id,n.providerBinding?.connectionId??'']));
    const names=new Set<string>();
    for(const nodeId of run.plan.executeNodeIds) {
      const conn=connections.get(nodeId)??'';if(filter!==undefined && conn!==filter)continue;
      if(conn)names.add(conn);
      const job=Object.hasOwn(run.jobs,nodeId)?run.jobs[nodeId]:undefined;
      const entry=state?.ready.describe(nodeId), k=key(run,nodeId);
      const row:WorkflowQueueSnapshot['nodes'][number]={nodeId,priority:entry?.priority??0,critical:entry?.critical??false,phase:'waiting'};
      if(job && needsRemoteCheck(job)) {
        row.phase='unresolved';row.reason='原任务状态未知，需核对';result.slots.remote++;
      } else if(terminal(job?.status))row.phase=job?.status==='succeeded'?'done':'failed';
      else if(active.has(nodeId)||job) {
        result.slots.remote++; // reservations include pre-submit intents and unknown outcomes
        if(this.submitting.has(k)||this.submits.active.has(k))result.slots.submitting++;
        if(this.queries.active.has(k)){row.phase='polling';result.slots.polling++;}
        else if(!isCanvasWorkflowActive(run)||job?.status==='paused'){row.phase='unresolved';row.reason='需核对原任务';}
        else if(!job||job.status==='submitting'||this.submits.active.has(k))row.phase='submitting';
        else if(job.status==='retrying'){row.phase='cooldown';row.reason=workflowRateLimited(job)?'连接限流':'等待安全重试';}
        else row.phase='remote';
        const due=Date.parse(job?.nextPollAt??''); if(Number.isFinite(due))row.dueAt=due;
      } else if(!state || !isCanvasWorkflowActive(run)) row.reason='本次未派发';
      else if(entry?.ready){
        row.phase='ready';const gate=this.feedback.inspect(conn,now);
        row.reason=state.paused?'已暂停派发':slots.blockedBy(run.projectId,conn)??
          (active.size>=this.limits.maxPerWorkflow?'流程并发已满':this.submitting.size>=this.submits.limit?'提交槽已满':
          gate.cooldownUntil?'等待连接冷却':slots.busyOn(conn)>=gate.limit?'等待自适应窗口':undefined);
        if(gate.cooldownUntil)row.dueAt=gate.cooldownUntil;
      } else row.reason=`等待 ${entry?.waiting??0} 个上游结果`;
      result.nodes.push(row);
    }
    for(const conn of names){
      const gate=this.feedback.inspect(conn,now);
      const until=Math.max(gate.cooldownUntil??0,slots.cooldownOn(conn));
      result.connections.push({...gate,busy:slots.busyOn(conn),...(until>now?{cooldownUntil:until}:{})});
    }
    const estimate=state?.ready.etaMs();
    if(!filter && estimate && !state?.paused && !result.nodes.some(n=>n.phase==='unresolved'||n.phase==='cooldown'))result.etaMs=Math.ceil(estimate);
    return result;
  }
}
