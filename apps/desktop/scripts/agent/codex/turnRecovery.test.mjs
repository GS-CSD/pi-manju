import test from 'node:test';
import assert from 'node:assert/strict';
import {createTurnRecovery} from './turnRecovery.mjs';
import {CONTINUE_AFTER_ERROR_PROMPT} from './vendor/retry.mjs';

const original=[{type:'text',text:'first'},{type:'image',url:'fixture'}];
const rate={codexErrorInfo:{responseTooManyFailedAttempts:{httpStatusCode:429}}};
const unavailable={message:'HTTP 503'};
function setup(options={}){
  const controller=new AbortController();
  const delays=[],events=[],starts=[],interrupts=[];
  const recovery=createTurnRecovery({signal:controller.signal,random:()=>.5,
    wait:async ms=>{delays.push(ms);},onReconnect:(...args)=>events.push(args),...options});
  function emit(method,extra={},turnId=String(starts.length)){
    recovery.event({method,params:{threadId:'thread',turnId,...extra}});
  }
  const complete=(status,error)=>emit('turn/completed',{turn:{id:String(starts.length),status,error}});
  const item=(type,text)=>emit('item/completed',{item:{type,text}});
  return {controller,starts,interrupts,delays,events,emit,item,recovery,
    fail:(error=unavailable)=>complete('failed',error),
    retry:()=>emit('error',{willRetry:true,error:{message:'Reconnecting... 2/5'}}),
    succeed:()=>{item('agentMessage','ok');complete('completed');},
    run:(step,interrupt=()=>{})=>recovery.run(async(method,p)=>{
      if(method==='turn/interrupt'){interrupts.push(p);return interrupt();}
      assert.equal(method,'turn/start');
      assert.equal(p.threadId,'thread');
      starts.push(p.input);
      const id=String(starts.length);
      emit('turn/started',{turn:{id}});
      step(starts.length);
      return {turn:{id}};
    },{threadId:'thread',input:original})};
}

test('capacity admission replays only the original zero-output turn up to four times',async()=>{
  const h=setup();
  await assert.rejects(h.run(()=>h.fail({message:'HTTP 529'})),/CODEX_CAPACITY_EXHAUSTED/);
  assert.deepEqual(h.delays,[2000,4000,8000,16000]);
  assert.deepEqual(h.starts,Array(5).fill(original));
});
test('terminal failed attempts at 429 continue accepted history twice, without duplicating user input',async()=>{
  const h=setup();
  await assert.rejects(h.run(()=>{
    h.item('userMessage');
    h.emit('error',{error:rate,willRetry:false});
    h.fail({message:'HTTP 429'});
  }),/CODEX_RATE_LIMIT/);
  assert.deepEqual(h.delays,[15000,30000]);
  assert.deepEqual(h.starts,[original,[],[]]);
});
test('permanent failures, bare 429, quota, safety and invalid request never trigger outer recovery',async()=>{
  for(const error of [{message:'HTTP 429'},{message:'HTTP 401'},{message:'HTTP 400'},
    {...rate,message:'insufficient_quota'}, {codexErrorInfo:'cyberPolicy',message:'HTTP 503'},
    {codexErrorInfo:'usageLimitExceeded',message:'HTTP 429 too many failed attempts'}]){
    const h=setup();
    await assert.rejects(h.run(()=>h.fail(error)));
    assert.equal(h.starts.length,1);
  }
});
test('thinking and empty deltas do not refresh the five consecutive attempts',async()=>{
  const h=setup();
  await assert.rejects(h.run(()=>{
    h.emit('item/reasoning/textDelta',{delta:'thinking'});
    h.emit('item/agentMessage/delta',{delta:'   '});
    h.fail();
  }),/CODEX_RECOVERY_EXHAUSTED/);
  assert.deepEqual(h.delays,[3000,6000,12000,20000,20000]);
});
test('real progress resets consecutive attempts but retains twenty attempts per episode',async()=>{
  const h=setup();
  await assert.rejects(h.run(()=>{
    h.emit('item/agentMessage/delta',{delta:'working'});
    h.fail();
  }),/CODEX_RECOVERY_EXHAUSTED/);
  assert.deepEqual(h.delays,Array(20).fill(3000));
  assert.ok(h.starts.slice(1).every(input=>input.length===1 && input[0].text===CONTINUE_AFTER_ERROR_PROMPT));
});
test('late transport results and retired turn messages cannot overwrite a successful recovery',async()=>{
  const h=setup();
  const result=await h.run(i=>{
    if(i===1){
      const late=h.recovery.reportForRequest();
      h.recovery.reportForRequest()('CODEX_HTTP_503',503);
      late('CODEX_AUTH_FAILED',401);
      h.fail();
    }else{
      h.emit('turn/completed',{turn:{id:'1',status:'failed',error:{message:'HTTP 401'}}},'1');
      h.succeed();
    }
  });
  assert.equal(result,'ok');
  assert.deepEqual(h.starts,[original,original]);
});
test('user cancellation during backoff, recovery switch and pending tools stop dispatch',async()=>{
  const h=setup({wait:async()=>h.controller.abort(Error('cancelled'))});
  await assert.rejects(h.run(()=>h.fail()),/cancelled/);
  assert.equal(h.starts.length,1);
  for(const opts of [{enabled:false},{isEnabled:()=>false},{}]){
    const p=setup(opts);
    await assert.rejects(p.run(()=>{
      if(!Object.keys(opts).length)p.recovery.toolStarted('pending');
      p.fail();
    }));
    assert.equal(p.starts.length,1);
  }
});
test('native reconnect deadline starts at first notification, ignores usage and repeated reconnects',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout']});
  const h=setup();
  const result=await h.run(i=>{
    if(i===2){h.succeed();return;}
    h.retry();
    t.mock.timers.tick(60000);
    h.emit('thread/tokenUsage/updated');
    h.retry();
    t.mock.timers.tick(59999);
    assert.equal(h.interrupts.length,0);
    t.mock.timers.tick(1);
  });
  assert.equal(result,'ok');
  assert.deepEqual(h.interrupts,[{threadId:'thread',turnId:'1'}]);
  assert.deepEqual(h.events[0],[2,5,'native',0]);
  assert.ok(h.starts[1][0].text.startsWith(CONTINUE_AFTER_ERROR_PROMPT));
});
test('productive progress clears native escalation, two consecutive stalls end recovery',async()=>{
  const h=setup();
  await assert.rejects(h.run(()=>{
    for(let n=0;n<29;n++)h.retry();
    h.item('reasoning','partial');
    for(let n=0;n<30;n++)h.retry();
  }),/CODEX_RECOVERY_EXHAUSTED/);
  assert.equal(h.interrupts.length,2);
  assert.deepEqual(h.delays,[3000]);
});
for(const [retryAfter,grace] of [[undefined,30000],[121000,1500]]){
  test('capacity retry watchdog allows '+grace+'ms for native recovery',async t=>{
    t.mock.timers.enable({apis:['Date','setTimeout']});
    const h=setup();
    await h.run(i=>{
      if(i>1){h.succeed();return;}
      h.recovery.reportForRequest()('CODEX_UPSTREAM_UNAVAILABLE',529,'',retryAfter);
      t.mock.timers.tick(grace-1);
      assert.equal(h.interrupts.length,0);
      t.mock.timers.tick(1);
    });
    assert.equal(h.interrupts.length,1);
    assert.deepEqual(h.delays,[2000]);
  });
}
test('late completion while interrupt is pending wins, missing acknowledgement cannot start a competing turn',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout']});
  for(const success of [true,false]){
    const h=setup({idleMs:5000});
    const result=h.run(()=>{
      t.mock.timers.tick(5000);
      if(success)h.succeed();
      t.mock.timers.tick(10000);
    },()=>new Promise(()=>{}));
    if(success)assert.equal(await result,'ok');
    else await assert.rejects(result,/CODEX_RECONNECT_STALLED/);
    assert.equal(h.starts.length,1);
  }
});

test('a terminal notification before the start response cannot open a concurrent retry',async()=>{
  const h=setup();
  let accept,starts=0;
  const pending=h.recovery.run(async()=>{
    if(++starts===1){
      h.recovery.event({method:'turn/completed',params:{threadId:'thread',turn:{id:'a',status:'failed',error:{message:'HTTP 529'}}}});
      return new Promise(resolve=>{accept=resolve;});
    }
    h.emit('item/completed',{item:{type:'agentMessage',text:'ok'}},'b');
    h.emit('turn/completed',{turn:{id:'b',status:'completed'}},'b');
    return {turn:{id:'b'}};
  },{threadId:'thread',input:original});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(starts,1);
  assert.deepEqual(h.delays,[]);
  accept({turn:{id:'a'}});
  assert.equal(await pending,'ok');
  assert.equal(starts,2);
});

test('disabling recovery while waiting stops a scheduled dispatch',async()=>{
  let enabled=true;
  const h=setup({isEnabled:()=>enabled,wait:async()=>{enabled=false;}});
  await assert.rejects(h.run(()=>h.fail()),/CODEX_HTTP_503/);
  assert.equal(h.starts.length,1);
});
