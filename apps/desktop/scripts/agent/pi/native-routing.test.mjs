import {test as nodeTest} from 'node:test';
const test=(name,fn)=>nodeTest(name,{timeout:45000},fn);
const childLimits={timeout:10000,killSignal:'SIGKILL'};
import assert from 'node:assert/strict';
import {mkdtemp, rm, readFile} from 'node:fs/promises';
import {tmpdir, homedir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {apiRoute, supportedEngines, assertEngineSelection, validateGrant, promptImages} from './native-routing.mjs';
// This opt-in integration suite uses the standalone runtime, never its user config.
const root=process.env.PI_TEST_RUNTIME_ROOT ?? path.join(homedir(),'.local/share/pi-node/current');
const sdkPath=root+'/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
test('actual SDK errors and redirects fail closed; incompatible engine never sends',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pi-native-errors-'));
  let count=0, redirected=0, status=307;
  const target=createServer((req,res)=>{redirected++;res.end();});
  await new Promise(r=>target.listen(0,'127.0.0.1',r));
  const server=createServer((req,res)=>{count++;res.writeHead(status,{location:`http://127.0.0.1:${target.address().port}/steal`});res.end();});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const input={model:{provider:'studio-mock',id:'mock'},gptConnections:[{provider:'studio-mock',models:['mock'],api:'openai-responses',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'fake'}]};
  try{
    assert.equal((await run({...input,engine:'dsh'},directory)).at(-1).code,'AGENT_ENGINE_UNSUPPORTED');assert.equal(count,0);
    assert.equal((await run(input,directory)).at(-1).code,'PI_MODEL_RESPONSE');assert.equal(redirected,0);
    status=401;assert.equal((await run(input,directory)).at(-1).code,'PI_MODEL_RESPONSE');
  }finally{await new Promise(r=>server.close(r));await new Promise(r=>target.close(r));await rm(directory,{recursive:true,force:true});}
});
test('specialized official native SDK transport uses only pinned access grant',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pi-official-test-'));
  let captured;
  const server=createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    captured={headers:req.headers,body};res.writeHead(401,{'content-type':'application/json'});res.end('{}');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const access='x.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600,'https://api.openai.com/auth':{chatgpt_account_id:'fake-account'}})).toString('base64url')+'.x';
  const code=`
    import {ModelRuntime} from ${JSON.stringify(sdkPath)};
    import {registerNativeRoute,pinNativeTransport} from ${JSON.stringify(new URL('./native-routing.mjs',import.meta.url).href)};
    const runtime=await ModelRuntime.create({authPath:${JSON.stringify(path.join(directory,'auth.json'))},modelsPath:null,modelsStorePath:${JSON.stringify(path.join(directory,'models.json'))},allowModelNetwork:false});
    const model=await registerNativeRoute(runtime,{provider:'studio-account',id:'mock',input:['text']},undefined,{getGrant:async()=>({accessToken:${JSON.stringify(access)},chatgptAccountId:'fake-account'})});
    if(model.api!=='openai-codex-responses'||model.baseUrl!=='https://chatgpt.com/backend-api/codex')throw Error('route');
    pinNativeTransport(runtime,model,async(input,init)=>{
      if(String(input)!=='https://chatgpt.com/backend-api/codex/responses')throw Error('url');
      return fetch('http://127.0.0.1:${server.address().port}/responses',init);
    });
    const stream=runtime.streamSimple(model,{systemPrompt:'test',messages:[{role:'user',content:'hello',timestamp:Date.now()}]},{maxRetries:0});
    const result=await stream.result();if(result.stopReason!=='error')throw Error('expected error');
  `;
  try{
    await new Promise((resolve,reject)=>{const child=spawn(root+'/bin/node',['--input-type=module','-e',code],{...childLimits,env:{HOME:directory,PATH:process.env.PATH},stdio:['ignore','pipe','pipe']});let err='';child.stderr.on('data',b=>err+=b);child.on('error',reject);child.on('close',(n,signal)=>n!==0 || signal?reject(Error(`SDK child failed or timed out (${n}, ${signal}): ${err}`)):resolve());});
    assert.equal(captured.headers.authorization,'Bearer '+access);assert.equal(captured.headers['chatgpt-account-id'],'fake-account');
    assert.deepEqual(JSON.parse(await readFile(path.join(directory,'auth.json'),'utf8')),{});
  }finally{await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});}
});
test('status advertises shared HTTPS routes without credentials and rejects cross-origin overrides',async()=>{
  const connection={provider:'studio-shared',models:['mock'],api:'openai-responses',baseUrl:'https://example.com/v1',modelMetadata:{mock:{input:['text','image'],reasoning:true,contextWindow:64000,maxTokens:4000,provider:'must-not-override',id:'must-not-override'}}};
  const model={provider:connection.provider,id:'mock'};
  assert.deepEqual(supportedEngines(model,{connections:[connection]}),['pi','codex']);
  assert.throws(()=>apiRoute(connection,'mock'),/PI_MODEL_UNAVAILABLE/);
  assert.deepEqual(supportedEngines(model,{connections:[{...connection,api:'unsupported'}]}),[]);
  const changed={...connection,routes:[{models:['mock'],api:'anthropic-messages',baseUrl:'https://other.example/v1'}]};
  assert.throws(()=>apiRoute(changed,'mock',false),/PI_MODEL_UNAVAILABLE/);
  assert.deepEqual(supportedEngines(model,{connections:[changed]}),[]);
  const directory=await mkdtemp(path.join(tmpdir(),'pi-status-test-'));
  try{
    const result=await run({type:'status',engine:undefined,model,gptConnections:[connection]},directory);
    assert.equal(result.at(-1).type,'status');assert.deepEqual(result.at(-1).models.find(m=>m.provider===model.provider).engines,['pi','codex']);
    assert.equal(JSON.stringify(result).includes('apiKey'),false);
    assert.deepEqual(result.at(-1).model.inputModalities,['text','image']);
    assert.equal(result.at(-1).model.reasoning,true);
    assert.equal(result.at(-1).model.contextWindow,64000);
    assert.equal(result.at(-1).model.id,'mock');
    assert.equal(result.at(-1).model.provider,'studio-shared');
  }finally{await rm(directory,{recursive:true,force:true});}
});
test('strict engine, route, grant and image validation',()=>{
  assert.throws(()=>assertEngineSelection({engine:'pi'},undefined,[]),/AGENT_ENGINE_UNSUPPORTED/);
  assert.throws(()=>assertEngineSelection({engine:'codex',model:{}},{},['pi']),/AGENT_ENGINE_UNSUPPORTED/);
  assert.throws(()=>apiRoute({models:['a'],api:'bogus',baseUrl:'https://example.com'},'a'),/AGENT_ENGINE_UNSUPPORTED/);
  assert.throws(()=>apiRoute({models:['a'],api:'openai-responses',baseUrl:'http://example.com',apiKey:'fake'},'a'),/PI_MODEL_UNAVAILABLE/);
  const token=payload=>'x.'+Buffer.from(JSON.stringify(payload)).toString('base64url')+'.x';
  assert.throws(()=>validateGrant({accessToken:token({exp:1}),chatgptAccountId:'a'}),/PI_MODEL_UNAVAILABLE/);
  assert.throws(()=>validateGrant({accessToken:token({exp:9999999999,'https://api.openai.com/auth':{chatgpt_account_id:'b'}}),chatgptAccountId:'a'}),/PI_MODEL_UNAVAILABLE/);
  assert.equal(promptImages(['data:image/png;base64,YQ=='])[0].data,'YQ==');
});
function startWorker(input, directory){
  const child=spawn(root+'/bin/node',[new URL('./worker.mjs',import.meta.url).pathname],{...childLimits,env:{PATH:process.env.PATH,HOME:directory,PI_CODING_AGENT_DIR:directory},stdio:['pipe','pipe','pipe']});
  let out='',err='';child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);
  const closed=new Promise((resolve,reject)=>{
    child.on('error',reject);
    child.on('close',(code,signal)=>resolve({code,signal,out,err}));
  });
  child.stdin.end(JSON.stringify({sdkPath,cwd:directory,agentDir:directory,engineMode:'auto',engine:'pi',type:'ask',thinkingLevel:'off',systemPrompt:'Test',prompt:'hello',project:{id:'p',graph:{nodes:[],edges:[]},assetIndex:{},timeline:{clips:[]}},...input}));
  return {child,closed,output:()=>out};
}
async function run(input, directory){
  const {out,err,signal}=await startWorker(input,directory).closed;
  assert.equal(signal,null,`Worker killed or timed out: ${signal}; ${err}`);
  try{return out.trim().split('\n').map(JSON.parse);}catch{throw Error(err+out);}
}
async function bounded(promise,ms=5000){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timed out waiting for worker/network lifecycle')),ms);})]);}
  finally{clearTimeout(timer);}
}
test('actual Pi in-flight cancellation closes its request and cannot send late results',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pi-native-cancel-'));
  let received,disconnected,response,requests=0;
  const requestStarted=new Promise(resolve=>{received=resolve;});
  const requestClosed=new Promise(resolve=>{disconnected=resolve;});
  const server=createServer((req,res)=>{
    requests++;response=res;req.resume();
    res.on('close',disconnected);
    res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();
    received(); // Deliberately never finish the SSE response.
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const worker=startWorker({model:{provider:'studio-cancel',id:'mock'},gptConnections:[{provider:'studio-cancel',models:['mock'],api:'openai-responses',baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'fake'}]},directory);
  try{
    await bounded(requestStarted);
    assert.equal(worker.child.exitCode,null);
    assert.equal(worker.output(),'');
    assert.equal(worker.child.kill('SIGTERM'),true);
    const settled=await bounded(worker.closed);
    assert.equal(settled.signal,'SIGTERM');
    await bounded(requestClosed);
    assert.equal(response.destroyed,true);
    const output=worker.output();
    // A late upstream completion cannot escape a cancelled worker.
    response.end('event: response.completed\ndata: {}\n\n');
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(worker.output(),output);assert.equal(output,'');assert.equal(requests,1);
  }finally{
    if(worker.child.exitCode===null && worker.child.signalCode===null)worker.child.kill('SIGKILL');
    await worker.closed;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  }
});
for(const variant of ['openai-completions','openai-responses','anthropic-messages','copilot']) test('real SDK 1.2.0 '+variant,async()=>{
  const api=variant==='copilot'?'anthropic-messages':variant;
  const provider=variant==='copilot'?'studio-copilot':'studio-mock';
  const directory=await mkdtemp(path.join(tmpdir(),'pi-native-test-'));
  const requests=[];
  const server=createServer(async(req,res)=>{
    let body='';for await(const b of req)body+=b;requests.push({url:req.url,headers:req.headers,body:JSON.parse(body)});
    res.writeHead(200,{'content-type':'text/event-stream'});
    const event=(type,data)=>res.write(`event: ${type}\ndata: ${JSON.stringify({type,...data})}\n\n`);
    if(api==='openai-completions' && requests.length===1){
      res.write('data: '+JSON.stringify({id:'r',choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'tool1',type:'function',function:{name:'studio_project_overview',arguments:'{}'}}]},finish_reason:null}]})+'\n\n');
      res.end('data: '+JSON.stringify({id:'r',choices:[{index:0,delta:{},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');return;
    }
    if(api==='openai-completions'){
      res.write('data: '+JSON.stringify({id:'r',choices:[{index:0,delta:{role:'assistant',content:'hello'},finish_reason:null}]})+'\n\n');
      res.write('data: '+JSON.stringify({id:'r',choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    }else if(api==='openai-responses'){
      event('response.created',{response:{id:'r',status:'in_progress',output:[]}});
      event('response.output_item.added',{output_index:0,item:{type:'message',id:'m',role:'assistant',content:[]}});
      event('response.content_part.added',{output_index:0,content_index:0,part:{type:'output_text',text:''}});
      event('response.output_text.delta',{output_index:0,content_index:0,delta:'hello'});
      event('response.output_item.done',{output_index:0,item:{type:'message',id:'m',role:'assistant',content:[{type:'output_text',text:'hello'}]}});
      event('response.completed',{response:{id:'r',status:'completed',usage:{input_tokens:1,output_tokens:1},output:[]}});
    }else{
      event('message_start',{message:{id:'r',type:'message',role:'assistant',content:[],model:'mock',usage:{input_tokens:1,output_tokens:0}}});
      event('content_block_start',{index:0,content_block:{type:'text',text:''}});
      event('content_block_delta',{index:0,delta:{type:'text_delta',text:'hello'}});
      event('content_block_stop',{index:0});event('message_delta',{delta:{stop_reason:'end_turn'},usage:{output_tokens:1}});event('message_stop',{});
    }res.end();
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{
    const result=await run({model:{provider,id:'mock'},gptConnections:[{provider,models:['mock'],api,baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'fake-test-key'}]},directory);
    assert.equal(result.at(-1).type,'result',JSON.stringify(result));assert.equal(result.at(-1).engine,'pi');assert.equal(result.at(-1).model.provider,provider);assert.equal(result.at(-1).text,'hello');
    assert.equal(requests.length,api==='openai-completions'?2:1);
    if(api==='openai-completions'){assert.equal(result.at(-1).toolCalls,1);assert.ok(requests[1].body.messages.some(m=>m.role==='tool'));}assert.equal(requests[0].body.model,'mock');
    assert.equal(api==='anthropic-messages' && variant!=='copilot'?requests[0].headers['x-api-key']:requests[0].headers.authorization,api==='anthropic-messages' && variant!=='copilot'?'fake-test-key':'Bearer fake-test-key');
    if(variant==='copilot')assert.equal(requests[0].headers['x-api-key'],undefined);
    assert.ok(requests[0].body.tools.length>0);
    assert.deepEqual(JSON.parse(await readFile(path.join(directory,'auth.json'),'utf8').catch(()=>'{}')),{});
    const rejected=await run({engine:'codex',model:{provider:'missing',id:'mock'}},directory);assert.equal(rejected.at(-1).code,'PI_MODEL_UNAVAILABLE');
  }finally{await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});}
});
