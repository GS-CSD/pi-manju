import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {runStudioCodex} from './session.mjs';
import {startCodex} from './client.mjs';
import {studioResponseStream} from './response-stream.mjs';
import {EventEmitter} from 'node:events';
import {codexExecutable} from './executable.mjs';
const codexInstalled=spawnSync(codexExecutable(),['--version'],{timeout:5000}).status===0;

test('rejects undeclared provider tools before passing them to the native runtime', ()=>{
  const res=new EventEmitter(); const forwarded=[]; let closed=false;
  Object.assign(res,{writeHead(){},write:text=>forwarded.push(text),destroy:()=>{closed=true;}});
  const out=studioResponseStream(res,new Map());
  out.writeHead(200);
  out.write('data: '+JSON.stringify({type:'response.output_item.done',item:{type:'function_call',name:'unknown'}})+'\n\n');
  assert.equal(closed,true);assert.deepEqual(forwarded,[]);
});

for(const reset of [false,true])
test('real app-server returns a Studio tool result via Cindy chat translation'+(reset?' after a native retry':''), {skip:!codexInstalled,timeout:20000}, async()=>{
let rounds=0,calls=0,turns=0;
const text=await runStudioCodex({model:'gpt-6.2-astra',connection:{api:'openai-completions',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'},
tools:[{name:'studio_title',description:'Return project title',parameters:{type:'object',properties:{},additionalProperties:false},execute:async()=>{calls++;return {content:[{type:'text',text:'Studio fixture'}]}}}],
startClient:(dir,options)=>{
  const native=startCodex(dir,options);
  return {...native,rpc:(method,params)=>{
    if(method==='turn/start')turns++;
    return native.rpc(method,params);
  }};
},
instructions:'Use studio_title to answer.',prompt:'What is the project title?',images:[],effort:'low',onTool:()=>{},
fetchImpl:async (url,init)=>{const body=JSON.parse(init.body);rounds++; assert.equal(url,'https://fixture.invalid/v1/chat/completions');
assert.equal(body.model,'gpt-6.2-astra'); assert.deepEqual(body.tools.map(t=>t.function.name),['studio_title']);
if(reset && rounds===2)throw Object.assign(Error('reset'),{code:'ECONNRESET'});
if(rounds>1)assert.ok(init.body.includes('Studio fixture'));
let delta=rounds===1?{role:'assistant',tool_calls:[{index:0,id:'call_title',type:'function',function:{name:'studio_title',arguments:'{}'}}]}:{role:'assistant',content:'Studio fixture'};
const events=[{delta,finish_reason:null},{delta:{},finish_reason:rounds===1?'tool_calls':'stop'}].map(choice=>'data: '+JSON.stringify({id:'reply_'+rounds,model:body.model,choices:[{index:0,...choice}]})+'\n\n').join('');
return new Response(events+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})}});
assert.equal(text,'Studio fixture');assert.equal(calls,1);assert.equal(rounds,reset?3:2);assert.equal(turns,1);
});

for(const protocol of ['openai-responses','anthropic-messages']){
  test('real app-server accepts '+protocol+' output',{skip:!codexInstalled,timeout:20000},async()=>{
    const text=await runStudioCodex({model:'gpt-6.2-astra',connection:{api:protocol,baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'},
      tools:[],instructions:'Answer briefly.',prompt:'test',images:[],effort:'low',onTool:()=>assert.fail(),
      fetchImpl:async(url,init)=>{
        const anthropic=protocol==='anthropic-messages';
        assert.equal(url,'https://fixture.invalid/v1/'+(anthropic?'messages':'responses'));
        const item={id:'msg_1',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'verified'}]};
        const events=anthropic?[
          {type:'message_start',message:{id:'msg_1',type:'message',role:'assistant',model:'test',content:[],usage:{input_tokens:1,output_tokens:0}}},
          {type:'content_block_start',index:0,content_block:{type:'text',text:''}},
          {type:'content_block_delta',index:0,delta:{type:'text_delta',text:'verified'}},{type:'content_block_stop',index:0},
          {type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:1}},{type:'message_stop'}]:
          [{type:'response.created',response:{id:'resp_1',status:'in_progress',output:[]}},
           {type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress',content:[]}},
           {type:'response.output_text.delta',item_id:'msg_1',output_index:0,content_index:0,delta:'verified'},
           {type:'response.output_item.done',output_index:0,item},
           {type:'response.completed',response:{id:'resp_1',status:'completed',output:[item]}}];
        return new Response(events.map(e=>'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
      }});
    assert.equal(text,'verified');
  });
}

test('native dynamic tool images and tool failures stay in one thread and one turn', {skip:!codexInstalled,timeout:20000}, async()=>{
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const methods=[],threadIds=[];
  let spawns=0,round=0,reservations=0;
  const text=await runStudioCodex({model:'gpt-5.4',connection:{api:'openai-completions',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'},
    instructions:'Use tools.',prompt:'Review scene',images:[],effort:'low',onTool:()=>{},
    onModelRequest:async()=>{await new Promise(resolve=>setTimeout(resolve,5));reservations++;},
    tools:[{name:'studio_scene_capture',description:'Capture three frames',parameters:{type:'object',properties:{},additionalProperties:false},
      execute:async()=>({content:[{type:'text',text:'capture-receipt'},...Array.from({length:3},()=>({type:'image',mimeType:'image/png',data:png.split(',')[1]}))]})},
      {name:'studio_scene_execute',description:'Run scene',parameters:{type:'object',properties:{},additionalProperties:false},execute:async()=>({isError:true,content:[{type:'text',text:'SCENE_COMPILE_FAILED'}]})}],
    startClient:(directory,options)=>{
      spawns++;
      const native=startCodex(directory,{...options,onRequest:message=>{if(message.method==='item/tool/call')threadIds.push(message.params.threadId);return options.onRequest(message);}});
      const rpc=native.rpc;
      return {...native,rpc:async(method,params)=>{methods.push(method);return rpc(method,params);}};
    },
    fetchImpl:async(_url,init)=>{
      const body=JSON.parse(init.body);
      assert.equal(reservations,round+1,'upstream must await the durable model reservation');
      const serialized=JSON.stringify(body.messages);
      if(round===0)assert.ok(!serialized.includes('data:image/'));
      if(round>=1){
        const urls=body.messages.flatMap(message=>Array.isArray(message.content)?message.content.filter(part=>part.type==='image_url').map(part=>part.image_url.url):[]);
        assert.deepEqual(urls,[png,png,png]);assert.ok(serialized.includes('capture-receipt'));
      }
      if(round===2)assert.ok(serialized.includes('SCENE_COMPILE_FAILED'));
      const name=['studio_scene_capture','studio_scene_execute'][round];
      const delta=name?{role:'assistant',tool_calls:[{index:0,id:'call_'+round,type:'function',function:{name,arguments:'{}'}}]}:{role:'assistant',content:'Plain non-JSON final'};
      round++;
      return new Response([{delta,finish_reason:null},{delta:{},finish_reason:name?'tool_calls':'stop'}].map(choice=>'data: '+JSON.stringify({id:'reply_'+round,model:body.model,choices:[{index:0,...choice}]})+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
    }});
  assert.equal(text,'Plain non-JSON final');assert.equal(spawns,1);assert.equal(round,3);
  assert.equal(methods.filter(method=>method==='thread/start').length,1);
  assert.equal(methods.filter(method=>method==='turn/start').length,1);
  assert.equal(threadIds.length,2);assert.equal(new Set(threadIds).size,1);
});

test('scoped model-round tracking explicitly rejects official accounts without a trusted generation boundary',async()=>{
  await assert.rejects(runStudioCodex({model:'account-model',officialAccount:{officialHome:'/fixture/owned-codex'},tools:[],
    prompt:'test',instructions:'test',images:[],onModelRequest:()=>assert.fail(),startClient:()=>assert.fail('must not start an untracked official thread')}),/AGENT_ENGINE_UNSUPPORTED/);
});

test('official subscription verifies the account and sends the selected model to native OpenAI',async()=>{
  const methods=[];
  const text=await runStudioCodex({model:'account-model',officialAccount:{officialHome:'/fixture/owned-codex'},
    prompt:'test',instructions:'test',tools:[],images:[],effort:'low',onTool:()=>assert.fail(),
    fetchImpl:()=>assert.fail('official route opened a compatibility relay'),
    startClient:(_directory,options)=>{
      assert.equal(options.config.model_provider,'openai');
      assert.equal(options.config.tool_output_token_limit,131072);
      assert.equal(options.env.CODEX_HOME,'/fixture/owned-codex');
      assert.equal(options.env.STUDIO_ROUTE_TOKEN,undefined);
      return {initialize:async()=>{},close:async()=>{},rpc:async(method,params)=>{
        methods.push(method);
        if(method==='account/read')return {account:{type:'chatgpt'}};
        if(method==='thread/start'){
          assert.equal(params.modelProvider,'openai'); assert.equal(params.allowProviderModelFallback,false);
          return {thread:{id:'t'},model:'account-model',modelProvider:'openai'};
        }
        assert.equal(method,'turn/start');
        options.onEvent({method:'item/completed',params:{threadId:'t',item:{type:'agentMessage',text:'native result'}}});
        options.onEvent({method:'turn/completed',params:{threadId:'t',turn:{status:'completed'}}});
      }};
    }});
  assert.equal(text,'native result');
  assert.deepEqual(methods,['account/read','thread/start','turn/start']);
});

test('a real signed-out Codex home cannot send a subscription turn',{skip:!codexInstalled,timeout:20000},async()=>{
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const home=await mkdtemp(tmpdir()+'/studio-official-test-');
  try{
    await assert.rejects(runStudioCodex({model:'account-model',officialAccount:{officialHome:home},tools:[],
      prompt:'test',instructions:'test',images:[],effort:'low',onTool:()=>assert.fail()}),/CODEX_PROVIDER_ERROR/);
  }finally{await rm(home,{recursive:true,force:true});}
});

test('Codex Image accepts only one completed native image in the correct thread, never prose or paths',async()=>{
  const image={type:'imageGeneration',id:'pic',status:'completed',result:'cG5n'};
  for(const [items,expected] of [[[image],'cG5n'],[[],null],[[{...image,status:'failed'}],null],[[image,{...image,id:'extra'}],null]]){
    const result=await runStudioCodex({imageOnly:true,model:'fixture',officialAccount:{getGrant:async()=>({accessToken:'fixture',chatgptAccountId:'test'})},images:['data:image/png;base64,cG5n'],tools:[],prompt:'ice',instructions:'test',effort:'auto',
      startClient:(_dir,{config,onEvent})=>{
        assert.equal(config['features.image_generation'],true);
        assert.equal(config['features.shell_tool'],false);
        return {initialize:async()=>{},close:async()=>{},rpc:async(method,params)=>{
          if(method==='account/login/start')return {type:'chatgptAuthTokens'};
          if(method==='account/read')return {account:{type:'chatgpt'}};
          if(method==='thread/start'){assert.deepEqual(params.dynamicTools,[]);return {model:'fixture',modelProvider:'openai',thread:{id:'one'}}}
          assert.equal(method,'turn/start');
          assert.deepEqual(params.input[1],{type:'image',url:'data:image/png;base64,cG5n'});
          onEvent({method:'item/completed',params:{threadId:'other',item:image}});
          for(const item of [...items,{type:'agentMessage',text:'image.png'}])onEvent({method:'item/completed',params:{threadId:'one',item}});
          onEvent({method:'turn/completed',params:{threadId:'one',turn:{status:'completed'}}});
        }};
      }});
    assert.equal(result,expected);
  }
});

// Force the daemon to surface its terminal result immediately in these
// tests, so they exercise Cindy's outer retry policy with no real backoff.
function noDaemonRetries(directory,options) {
  return startCodex(directory,{...options,config:{...options.config,
    'model_providers.studio.request_max_retries':0,'model_providers.studio.stream_max_retries':0}});
}
const immediate={random:()=>.5,wait:async()=>{}};

for(const [status,code] of [[401,'CODEX_AUTH_FAILED'],[429,'CODEX_RATE_LIMIT'],[502,'CODEX_HTTP_502'],[500,'CODEX_UPSTREAM_UNAVAILABLE'],[200,'CODEX_STREAM_INTERRUPTED']]){
  test('classifies '+status+' after a successful tool round without leaking provider details',{skip:!codexInstalled,timeout:20000},async()=>{
    let rounds=0,calls=0;
    await assert.rejects(runStudioCodex({model:'gpt-6.2-sol',connection:{api:'openai-completions',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'},
      tools:[{name:'studio_node_get',description:'Read scene',parameters:{type:'object',properties:{}},execute:async()=>{calls++;return {content:[{type:'text',text:'test scene'}]};}}],
      instructions:'Read the scene.',prompt:'test',images:[],effort:'low',onTool:()=>{},
      startClient:noDaemonRetries,recoveryOptions:{...immediate,isEnabled:()=>false},
      fetchImpl:async()=>{
        if(++rounds===1){
          const delta={role:'assistant',tool_calls:[{index:0,id:'call_node',type:'function',function:{name:'studio_node_get',arguments:'{}'}}]};
          return new Response('data: '+JSON.stringify({id:'one',model:'gpt-6.2-sol',choices:[{index:0,delta,finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
        }
        if(status===200)return new Response('data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n',{headers:{'content-type':'text/event-stream'}});
        return new Response('private-token',{status});
      }}),{message:code});
    assert.equal(rounds,2);assert.equal(calls,1);
  });
}

test('accepts the completed Chat stream even when the transport resets after DONE',{skip:!codexInstalled,timeout:15000},async()=>{
  const text=await runStudioCodex({model:'gpt-6.2-sol',connection:{api:'openai-completions',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'},
    tools:[],instructions:'Answer briefly.',prompt:'test',images:[],effort:'low',onTool:()=>assert.fail(),
    fetchImpl:async()=>{
      let sent=false;
      return new Response(new ReadableStream({pull(controller){
        if(sent)return controller.error(Error('private reset'));
        sent=true;
        const chunk={id:'finish',model:'gpt-6.2-sol',choices:[{index:0,delta:{role:'assistant',content:'complete'},finish_reason:'stop'}]};
        controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify(chunk)+'\r\n\r\ndata: [DONE]\r\n\r\n'));
      }}),{headers:{'content-type':'text/event-stream'}});
    }});
  assert.equal(text,'complete');
});

test('flushes and validates the last Responses event even without a trailing blank line',()=>{
  const res=new EventEmitter(), delivered=[];let closed=false;
  Object.assign(res,{writeHead(){},write:value=>delivered.push(value),destroy(){closed=true;},end(){}});
  const valid=studioResponseStream(res,new Map());
  valid.writeHead(200);
  valid.end('data: {"type":"response.completed","response":{"output":[]}}');
  assert.equal(delivered.length,1);assert.equal(closed,false);
  const invalid=studioResponseStream(res,new Map());
  invalid.writeHead(200);
  invalid.end('data: {"type":"response.output_item.done","item":{"type":"function_call","name":"unknown"}}');
  assert.equal(delivered.length,1);assert.equal(closed,true);
});

for(const reason of ['503','EAI_AGAIN','reset','scoped','write','twice']){
  test('Codex resumes with history after a tool: '+reason,{skip:!codexInstalled,timeout:15000},async()=>{
    const names=['studio_capabilities','studio_3d_capabilities',reason==='write'?'studio_canvas_draft':'studio_skill_get'];
    const calls=[],bodies=[],turns=[];
    let reserved=0;
    const promise=runStudioCodex({model:'gpt-6.3-astra',connection:{api:'openai-completions',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'},
      instructions:'Inspect the scene.',prompt:'继续生成',images:[],effort:'high',onTool:()=>{},
      recoveryOptions:immediate,
      startClient:(directory,options)=>{
        const native=noDaemonRetries(directory,options);
        return {...native,rpc:(method,params)=>{
          if(method==='turn/start')turns.push(params);
          return native.rpc(method,params);
        }};
      },
      ...(reason==='scoped'?{onModelRequest:async()=>{reserved++;}}:{}),
      tools:names.map(name=>({name,description:'Fixture',parameters:{type:'object',properties:{}},execute:async()=>{
        calls.push(name);return {content:[{type:'text',text:'fixture'}]};
      }})),
      fetchImpl:async(url,init)=>{
        const n=bodies.push(init.body)-1;
        if(n===3 || reason==='twice'&&n===4){
          if(reason==='reset'||reason==='EAI_AGAIN')throw Object.assign(Error('private'),{code:reason==='reset'?'ECONNRESET':'EAI_AGAIN'});
          return new Response('private',{status:503,headers:{'retry-after':'0'}});
        }
        // On continuation force the model to ask for the same draft again.
        const name=reason==='write' && n===4 ? names[2] : names[n];
        const delta=name?{role:'assistant',tool_calls:[{index:0,id:'call_'+n,type:'function',function:{name,arguments:'{}'}}]}:{role:'assistant',content:'recovered'};
        const event={id:'msg_'+n,model:'gpt-6.3-astra',choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}]};
        return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
      }});
    if(reason==='scoped'){
      await assert.rejects(promise,{message:'CODEX_HTTP_503'});
      assert.equal(reserved,4);assert.equal(turns.length,1);
    }else{
      assert.equal(await promise,'recovered');
      assert.equal(turns.length,reason==='twice'?3:2);
      for(const follow of turns.slice(1)){
        assert.equal(follow.threadId,turns[0].threadId);
        assert.match(follow.input[0].text,/^\[UI_ACTION_TRIGGER\]/);
        assert.ok(!follow.input[0].text.includes('继续生成'));
      }
      assert.ok(bodies.at(-1).includes('fixture'));
    }
    assert.deepEqual(calls,names);
  });
}

for(const reason of ['connect','dns','exhausted','tls','auth','reset','scoped']){
  test('Codex first request recovery boundary: '+reason,{skip:!codexInstalled,timeout:15000},async()=>{
    const bodies=[],reconnects=[];
    const run=runStudioCodex({model:'gpt-6.3-astra',connection:{api:'openai-completions',baseUrl:'https://fixture.invalid/v1',apiKey:'local-only'},
      startClient:noDaemonRetries,recoveryOptions:immediate,
      tools:[],instructions:'Answer briefly',prompt:'test',images:[],effort:'low',onTool:()=>assert.fail(),
      onReconnect:(attempt,limit,stage,delay)=>{if(attempt)reconnects.push([attempt,limit,stage,delay]);},
      ...(reason==='scoped'?{onModelRequest:async()=>{}}:{}),
      fetchImpl:async(url,init)=>{
        bodies.push(init.body);
        if(reason==='auth')return new Response('private',{status:401});
        if(reason==='tls')throw Object.assign(Error('private'),{code:'CERT_HAS_EXPIRED'});
        if(reason==='reset' && bodies.length===1)throw Object.assign(Error('private'),{code:'ECONNRESET'});
        if(reason==='dns'&&bodies.length===1)throw Error('wrapped',{cause:{code:'EAI_AGAIN'}});
        if(reason==='exhausted'||reason==='scoped'||reason==='connect'&&bodies.length<3)throw Object.assign(Error('private'),{code:'STUDIO_CONNECT_TIMEOUT'});
        const event={id:'msg',model:'gpt-6.3-astra',choices:[{index:0,delta:{role:'assistant',content:'recovered'},finish_reason:'stop'}]};
        return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
      }});
    const code={exhausted:'CODEX_RECOVERY_EXHAUSTED',scoped:'CODEX_CONNECT_FAILED',tls:'CODEX_TLS_FAILED',auth:'CODEX_AUTH_FAILED'}[reason];
    if(code)await assert.rejects(run,{message:code});else assert.equal(await run,'recovered');
    assert.equal(bodies.length,['dns','reset'].includes(reason)?2:reason==='connect'?3:reason==='exhausted'?6:1);
    assert.ok(bodies.every(body=>body.includes('test') && !body.includes('UI_ACTION_TRIGGER')));
    if(reason==='connect')assert.deepEqual(reconnects,[[1,5,'resume',3000],[2,5,'resume',6000]]);
    if(bodies.length===1)assert.equal(reconnects.length,0);
  });
}

test('Responses EOF without a terminal event reports a dropped stream exactly once',()=>{
  for(const type of ['response.output_text.delta','response.completed','response.incomplete','response.failed']){
    const res=new EventEmitter(),faults=[];
    Object.assign(res,{writeHead(){},write(){},end(){}});
    const stream=studioResponseStream(res,new Map(),code=>faults.push(code));
    stream.writeHead(200);
    stream.end('data: '+JSON.stringify({type})+'\n\n');
    assert.deepEqual(faults,type==='response.completed'?[]:
      [type==='response.incomplete'?'CODEX_INCOMPLETE':'CODEX_STREAM_INTERRUPTED']);
  }
});
