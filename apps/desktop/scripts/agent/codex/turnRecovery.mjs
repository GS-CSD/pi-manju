// Adapted from Cindy 59ac4ce6 (XD Inc., Apache-2.0). See vendor/ORIGIN.md.
// One instance belongs to one user send, in one native Codex thread.
import {setTimeout as sleep} from 'node:timers/promises';
import {
  CONTINUE_AFTER_ERROR_PROMPT, InterruptedTurnAutoResumeGuard, TurnRetryTracker,
  RETRY_ESCALATION_MAX_COUNT, RETRY_ESCALATION_MAX_ELAPSED_MS,
  OVERLOAD_RETRY_MAX_ATTEMPTS, TERMINAL_RATE_LIMIT_RETRY_MAX_ATTEMPTS,
  codexErrorInfoTag, codexReconnectRecoveryNote, hasUserVisibleText,
  isAcceptedTurnContinuationOnlyReason, isInterruptedTurnError, isProviderSafetyRefusalError,
  isTerminalRateLimitRetryExhaustion, matchesDeterministicUsageExhaustionText,
  overloadRetryDelayMs, parseOverloadError, parseReconnectAttemptMessage, terminalRateLimitRetryDelayMs
} from './vendor/retry.mjs';

const nativeErrorCodes={
  CODEX_HTTP_502:502, CODEX_HTTP_503:503, CODEX_UPSTREAM_TIMEOUT:504,
  CODEX_AUTH_FAILED:401, CODEX_RATE_LIMIT:429
};
const networkCodes=new Set(['CODEX_NETWORK_FAILED','CODEX_STREAM_INTERRUPTED','CODEX_CONNECT_FAILED','CODEX_DNS_FAILED']);
const refusalTags=new Set(['cyberPolicy','misalignmentPolicyViolation','usageLimitExceeded','sessionBudgetExceeded','unauthorized','contextWindowExceeded','badRequest']);
const fixedCodes=new Set(['PI_RUNTIME_ERROR','CODEX_AUTH_FAILED','CODEX_PROTOCOL_ERROR','CODEX_TLS_FAILED','CODEX_INCOMPLETE']);
const logger={debug(){},warn(){}};

// Keep only semantic signals. Raw provider responses never leave the worker.
export function classifyFailure(code, error={}, status, body='') {
  const info=error?.codexErrorInfo;
  const tag=codexErrorInfoTag(info);
  const message=[error?.message,error?.additionalDetails,body].filter(x=>typeof x==='string').join(' ').slice(0,8192);
  const detail=tag && typeof info==='object' ? info[tag] : undefined;
  const http=status ?? detail?.httpStatusCode ?? nativeErrorCodes[code] ??
    (Number(/\b(?:HTTP(?: status)?|status(?: code)?)\s*[:=]?\s*(\d{3})\b/i.exec(message)?.[1] ?? 0) || undefined);
  const signals={errorStatus:http,codexErrorInfo:tag,message};
  if (!code || code==='CODEX_PROVIDER_ERROR'){
    if(http===401||http===403||tag==='unauthorized')code='CODEX_AUTH_FAILED';
    else if(http===429 || tag==='usageLimitExceeded' || tag==='rateLimitExceeded')code='CODEX_RATE_LIMIT';
    else if(http===502||http===503)code='CODEX_HTTP_'+http;
    else if(http===504)code='CODEX_UPSTREAM_TIMEOUT';
    else code='CODEX_PROVIDER_ERROR';
  }
  const blocked=fixedCodes.has(code)||refusalTags.has(tag)||isProviderSafetyRefusalError(message)||
    matchesDeterministicUsageExhaustionText(message)||/no available oauth accounts|invalid api key|insufficient_quota/i.test(message);
  if(blocked)return {code,blocked:true,permanent:true};
  if(isTerminalRateLimitRetryExhaustion(message,http,info))return {code:'CODEX_RATE_LIMIT',rate:true};
  if(code==='CODEX_RATE_LIMIT'||(http>=400&&http<500))return {code,blocked:true};
  const capacity=!!parseOverloadError(message,http,tag);
  const transient=capacity || networkCodes.has(code) || isInterruptedTurnError(signals) ||
    /stream disconnected before completion|stream closed before response\.completed/i.test(message);
  return {code,transient,capacity,http};
}

// Cindy counts only awake time. A heartbeat without visible progress cannot
// give a stalled turn a fresh deadline.
function watchdog(ms, expire, now, timers) {
  let handle,remaining=ms,started,closed=false;
  function arm(){
    const slice=Math.min(remaining,60000);
    started=now();
    handle=timers.setTimeout(()=>{
      if(closed)return;
      const elapsed=now()-started;
      if(elapsed<=slice+30000)remaining-=Math.max(0,elapsed);
      if(remaining<=0)expire();else arm();
    },slice);
    handle.unref?.();
  }
  arm();
  return {
    shorten(budget){
      if(closed)return;
      const left=Math.max(1,remaining-Math.max(0,now()-started));
      if(budget>=left)return;
      timers.clearTimeout(handle);remaining=budget;arm();
    },
    clear(){closed=true;timers.clearTimeout(handle);}
  };
}

export function createTurnRecovery({onReconnect=()=>{},signal,enabled=true,isEnabled=()=>true,onProgress=()=>{},
  now=Date.now,random=Math.random,wait=sleep,timers=globalThis,idleMs=1800000}) {
  const guard=new InterruptedTurnAutoResumeGuard({isEnabled,now,random,log:logger});
  const retired=new Set();
  const pending=new Set();
  let turn,thread,callRpc,attemptToken,repeatReason,hasProgress=false,resuming=false;
  let replayCount=0,lastReported=-Infinity;
  const clearProgress=()=>{if(enabled)onReconnect(0,0,'idle',0);};
  function accepts(id){
    return !!turn && !turn.finished && !signal.aborted && (!id || (!retired.has(id)&&(!turn.id||turn.id===id)));
  }
  function progress(substantive=false){
    if(!turn || turn.finished)return;
    if(substantive){
      hasProgress=true;
      guard.noteProgress(thread,attemptToken);
    }
    if(enabled && now()-lastReported>=10000){lastReported=now();onProgress();}
    turn.tracker.reset();
    turn.capacity=false;
    turn.stall?.clear();turn.stall=undefined;
    // An item can arrive after the relay saw a failure. Only a new request
    // supersedes the transport diagnostic, never a buffered progress event.
    turn.idle?.clear();
    if(idleMs && !pending.size)turn.idle=watchdog(idleMs,()=>interrupt('upstream_response_idle_timeout'),now,timers);
    if(turn.showing){turn.showing=false;clearProgress();}
  }
  function finish(result){
    if(!turn||turn.finished)return;
    turn.finished=true;
    turn.idle?.clear();turn.stall?.clear();
    timers.clearTimeout(turn.drain);
    if(turn.id)retired.add(turn.id);
    turn.resolve(result);
  }
  async function interrupt(reason){
    const t=turn;
    if(!t || t.finished || t.interrupting)return;
    t.interrupting=true;
    const fault={code:'CODEX_RECONNECT_STALLED',transient:true,reason,
      capacity:reason==='upstream-overload',http:t.failure?.http};
    if(!t.id || pending.size){finish({error:{code:'CODEX_RECONNECT_STALLED'}});return;}
    let timer;
    try{
      await Promise.race([
        callRpc('turn/interrupt',{threadId:thread,turnId:t.id}),
        new Promise((_,reject)=>{timer=timers.setTimeout(()=>reject(Error()),10000);})
      ]);
      if(turn===t&&!t.finished)finish({error:fault});
    }catch{
      if(turn===t&&!t.finished)finish({error:{code:'CODEX_RECONNECT_STALLED'}});
    }finally{timers.clearTimeout(timer);}
  }
  function armStall(ms,capacity=false){
    const t=turn;
    if(capacity)t.capacity=true;
    if(t.stall)t.stall.shorten(ms);
    else t.stall=watchdog(ms,()=>interrupt(t.capacity?'upstream-overload':'codex_reconnect_stalled'),now,timers);
  }
  function reportForRequest(){
    const owner=turn,request=Symbol();
    if(owner){
      owner.request=request;
      if(owner.failure)owner.nativeRetry=true;
      owner.failure=undefined;
    }
    return (code,status,body,retryAfterMs)=>{
      if(!owner||owner!==turn||owner.finished || owner.request!==request)return;
      const fault=classifyFailure(code,{},status,body);
      if(!owner.failure?.permanent && (!owner.failure || fault.blocked || fault.capacity))owner.failure=fault;
      if(fault.capacity && enabled){
        armStall(retryAfterMs>120000?1500:30000,true);
        owner.showing=true;onReconnect(1,OVERLOAD_RETRY_MAX_ATTEMPTS,'capacity',0);
      }
    };
  }
  function event({method,params:p}){
    if(!thread || p?.threadId!==thread || !accepts(p.turnId??p.turn?.id))return;
    const t=turn;
    t.id??=p.turnId??p.turn?.id;
    if(method==='error'){
      const e=p.error??{};
      const fault=classifyFailure(t.failure?.code,e,t.failure?.http);
      if(p.willRetry===true){
        if(!enabled||fault.blocked||fault.rate||t.compacting||t.failure?.blocked)return;
        t.nativeRetry=true;
        const seq=parseReconnectAttemptMessage(e.message??'');
        if(fault.capacity||t.capacity){
          armStall(30000,true);
        }else{
          const track=t.tracker.track(t.id??'(pending)',now());
          if(track.escalate){void interrupt('codex_reconnect_stalled');return;}
          armStall(RETRY_ESCALATION_MAX_ELAPSED_MS);
          t.showing=true;
          onReconnect(seq?.attempt??track.retryCount,seq?.maxAttempts??RETRY_ESCALATION_MAX_COUNT,'native',0);
        }
        return;
      }
      if(!t.failure?.permanent && (!t.failure || fault.blocked || fault.rate || fault.capacity))t.failure=fault;
      const terminal=t.failure;
      if(!t.drain&&!t.interrupting)t.drain=timers.setTimeout(()=>{if(turn===t && !t.interrupting)finish({error:terminal});},250);
      return;
    }
    if(method==='turn/completed'){
      if(p.turn.status==='completed' && hasUserVisibleText(t.answer)){
        finish(Buffer.byteLength(t.answer)<=1024*1024?{text:t.answer}:{error:{code:'CODEX_INCOMPLETE'}});
      }else if(!t.interrupting){
        if(p.turn.status==='interrupted'){finish({error:{code:'CODEX_PROVIDER_ERROR'}});return;}
        const fault=classifyFailure(t.failure?.code,p.turn.error,t.failure?.http);
        if(t.failure?.permanent){finish({error:t.failure});return;}
        const empty=p.turn.status==='completed'&&!t.failure&&!p.turn.error;
        finish({error:empty?{code:'CODEX_INCOMPLETE',transient:true,reason:'empty-response'}:
          fault.permanent||fault.rate?fault:t.failure?.rate?t.failure:
          fault.blocked||fault.capacity?fault:t.failure??fault});
      }
      return;
    }
    if(method==='item/agentMessage/delta' && hasUserVisibleText(p.delta)){
      t.output=true;progress(true);
    }else if(method.startsWith('item/reasoning/') || method==='turn/plan/updated'){
      t.output=true;progress();
    }else if(['item/started','item/completed','item/updated'].includes(method) && p.item){
      const item=p.item;
      if(item.type==='userMessage'){if(method==='item/completed')t.accepted=true;return;}
      if(item.type==='contextCompaction')t.compacting=method!=='item/completed';
      t.output=true;
      if(item.type==='agentMessage'){
        if(method==='item/completed')t.answer=item.text??'';
        if(hasUserVisibleText(item.text))progress(true);
      }else progress();
    }
  }
  async function run(rpc,params){
    thread=params.threadId;callRpc=rpc;
    guard.noteUserSend(thread);
    let input=params.input;
    const abort=()=>finish({error:{code:'PI_CANCELLED'}});
    signal.addEventListener('abort',abort,{once:true});
    try{
      for(;;){
        signal.throwIfAborted();
        guard.noteTurnStarted(thread);
        let resolve;
        const done=new Promise(r=>{resolve=r;});
        const t=turn={resolve,answer:'',tracker:new TurnRetryTracker(),output:false,showing:resuming};
        progress();
        const start=Promise.resolve().then(()=>{
          signal.throwIfAborted();
          return rpc('turn/start',{...params,input});
        }).then(reply=>{
          const id=reply?.turn?.id;
          if(id && t.id && t.id!==id){t.mismatch=true;if(!t.finished)finish({error:{code:'CODEX_PROTOCOL_ERROR',blocked:true}});return;}
          t.id??=id;
          if(t.finished){if(id)retired.add(id);return;}
          if(reply?.turn?.status==='failed')event({method:'turn/completed',params:{threadId:thread,turn:reply.turn}});
        },error=>{
          if(t===turn&&!t.finished)finish({error:t.failure??classifyFailure(undefined,error?.codexFailure)});
        });
        const result=await done;
        if(result.text)return result.text;
        const fault=result.error;
        if(signal.aborted)throw signal.reason;
        if(!enabled||pending.size||fault.blocked)throw Error(fault.code);
        // Native notifications can precede the RPC response. Never open a
        // second turn while the daemon might still accept the previous one.
        let deadline,stopWaiting;
        try{
          await Promise.race([start,new Promise((_,reject)=>{
            stopWaiting=()=>reject(signal.reason);
            signal.addEventListener('abort',stopWaiting,{once:true});
            deadline=timers.setTimeout(()=>reject(Error('CODEX_RECONNECT_STALLED')),10000);
          })]);
          signal.throwIfAborted();
          if(t.mismatch)throw Error('CODEX_PROTOCOL_ERROR');
        }finally{
          timers.clearTimeout(deadline);
          signal.removeEventListener('abort',stopWaiting);
        }
        let stage,attempt,limit,delayMs;
        if((fault.capacity||fault.rate)&&!t.output){
          stage=fault.rate?'rate':'capacity';
          limit=fault.rate?TERMINAL_RATE_LIMIT_RETRY_MAX_ATTEMPTS:OVERLOAD_RETRY_MAX_ATTEMPTS;
          if(replayCount>=limit)throw Error(fault.rate?'CODEX_RATE_LIMIT':'CODEX_CAPACITY_EXHAUSTED');
          attempt=++replayCount;
          delayMs=(fault.rate?terminalRateLimitRetryDelayMs:overloadRetryDelayMs)(attempt,random);
          if(fault.rate&&t.accepted)input=[];
        }else{
          if(!fault.transient)throw Error(fault.code);
          const repeat=fault.reason==='codex_reconnect_stalled'&&repeatReason===fault.reason;
          const decision=guard.onInterruptedTurn(thread,now(),repeat?{maxConsecutiveAttempts:1}:undefined);
          if(decision.action!=='resume')throw Error(decision.action==='exhausted'?'CODEX_RECOVERY_EXHAUSTED':fault.code);
          ({attempt,maxAttempts:limit,delayMs,attemptToken}=decision);
          repeatReason=fault.reason;
          stage='resume';
          if(hasProgress || isAcceptedTurnContinuationOnlyReason(fault.reason)){
            const note=fault.reason==='codex_reconnect_stalled'?'\n\n'+codexReconnectRecoveryNote({errorStatus:fault.http,pendingToolCount:pending.size}):'';
            input=[{type:'text',text:CONTINUE_AFTER_ERROR_PROMPT+note,text_elements:[]}];
          }
          replayCount=0;
        }
        resuming=true;
        onReconnect(attempt,limit,stage,delayMs);
        await wait(delayMs,undefined,{signal});
        signal.throwIfAborted();
        if(stage==='resume' && !isEnabled(thread))throw Error(fault.code);
      }
    } finally {
      signal.removeEventListener('abort',abort);
      if(turn&&!turn.finished)abort();
      clearProgress();
    }
  }
  return {run,event,reportForRequest,accepts,
    get resuming(){return resuming || turn?.nativeRetry;},
    toolStarted(id){pending.add(id);turn.output=true;progress(true);},
    toolFinished(id){pending.delete(id);progress();}
  };
}
