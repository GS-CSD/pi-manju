import {it,expect} from 'vitest';
import {removeTestDatabase} from './removeTestDatabase';
import {mkdtemp,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:http';import {pathToFileURL} from 'node:url';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createNodeAgentTaskRuntime,nodeAgentTaskSchema,nodeAgentTaskStartSchema} from '../canvas/execution/nodeAgentTaskRuntime';
it('shares three durable sends across director/parallel roles/visual/repair, counts failure, blocks fourth and new tasks, and refuses unknown routes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'strict-three-'));let sent=0;const phases:string[]=[];
 const supplier=createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;sent++;phases.push(raw);res.writeHead(raw.includes('character')?500:200,{'content-type':'text/event-stream'});res.end('data: [DONE]\n\n')});await new Promise<void>(r=>supplier.listen(0,'127.0.0.1',r));
 const {runStudioCodex}=await import(pathToFileURL(join(process.cwd(),'apps/desktop/scripts/agent/codex/session.mjs')).href);
 const project=createEmptyVideoProject({id:'p',title:'isolated question',prompt:'fixture',initialRevisionId:'r',createdAt:'2026-12-30T00:00:00.000Z'});let roundCalls=0;let configChecks=0;
 const rt=createNodeAgentTaskRuntime({directory:dir,requestLimit:3,getProject:async()=>({project,version:1,savedAt:new Date().toISOString()}),saveProject:async()=>{throw Error('no edits')},isAgentBusy:()=>false,cancelAsk:()=>{},runAgent:async(i,e)=>{
  let round=0;
  const text=await runStudioCodex({strictRequestBudget:true,model:'fixture',connection:{api:'openai-responses',baseUrl:'http://127.0.0.1:'+(supplier.address() as any).port,apiKey:'synthetic-only'},tools:[],images:[],instructions:'fixture',prompt:i.request,onTool:()=>{},onModelRequest:async()=>{roundCalls++;await e.beforeModelRequest(++round,new AbortController().signal)},fetchImpl:fetch,
   startClient:(_d:any,o:any)=>{expect(o.config['model_providers.studio.request_max_retries']).toBe(0);expect(o.config['model_providers.studio.stream_max_retries']).toBe(0);configChecks++;return {initialize:async()=>{},close:async()=>{},rpc:async(m:string)=>{
    if(m==='thread/start')return {thread:{id:'t'},model:'fixture',modelProvider:'studio'};
    if(m==='turn/start'){
     const response=await fetch(o.config['model_providers.studio.base_url']+'/responses',{method:'POST',headers:{authorization:'Bearer '+o.env.STUDIO_ROUTE_TOKEN,'content-type':'application/json'},body:JSON.stringify({model:'fixture',input:i.request})});await response.text();
     o.onEvent({method:'item/completed',params:{threadId:'t',item:{type:'agentMessage',text:'fixture'}}});o.onEvent({method:'turn/completed',params:{threadId:'t',turn:{status:'completed'}}});
    }
   }}}});return {text,configured:true,engine:'codex',provider:'fixture',model:'fixture',toolCalls:0};
 }});
 const adapter:any={kind:'creative',parseStart:(x:any)=>nodeAgentTaskStartSchema.parse(x),taskSchema:nodeAgentTaskSchema,tools:[],request:'fixture',fingerprint:()=>'',prepare:async()=>({state:{}}),execute:async()=>{},stopEffects:async()=>{},recover:async()=>{},runLocal:async(c:any)=>{
  const role=(name:string)=>c.roleSession({authorized:true,role:name,request:name,project,tools:[],execute:async()=>{}});
  await role('director');await Promise.allSettled([role('character'),role('visual-review')]);await role('repair');return true;
 }};rt.register(adapter);
 const input={projectId:'p',nodeId:'n',baseRevision:project.headRevision,engine:'codex',model:{provider:'fixture',id:'fixture'},policy:{maxToolCalls:24,maxRepairs:2,maxDurationMs:60000}};
 try{
  await expect(rt.start('creative',{...input,engine:'pi'})).rejects.toThrow('REQUEST_LIMIT_UNSUPPORTED');
  const start=await rt.start('creative',input);await expect.poll(()=>rt.isBusy(),{timeout:10000}).toBe(false);
  const task=await rt.get({projectId:'p',taskId:start.id});expect(sent).toBe(3);expect(roundCalls).toBe(4);expect(task?.modelCalls).toBe(3);expect(task?.requestLimit).toBe(3);expect(configChecks).toBe(4);expect(task?.error).toBe('NODE_AGENT_TASK_MODEL_BUDGET');
  const ledger=(await readFile(join(dir,'.isolated-request-budget.jsonl'),'utf8')).trim().split('\n').map(l=>JSON.parse(l));expect(ledger.map(l=>l.used).filter(Boolean)).toEqual([1,2,3]);expect(phases.some(p=>p.includes('visual-review'))).toBe(true);expect(phases.some(p=>p.includes('character'))).toBe(true);expect(phases.some(p=>p.includes('repair'))).toBe(false);
  const next=await rt.start('creative',input);await expect.poll(()=>rt.isBusy(),{timeout:10000}).toBe(false);expect(sent).toBe(3);expect((await rt.get({projectId:'p',taskId:next.id}))?.error).toBe('NODE_AGENT_TASK_MODEL_BUDGET');
  const second=createNodeAgentTaskRuntime({directory:dir,requestLimit:3,getProject:async()=>({project,version:1,savedAt:new Date().toISOString()}),saveProject:async()=>{throw Error()},isAgentBusy:()=>false,cancelAsk:()=>{},runAgent:async()=>{throw Error()}});second.register(adapter);await expect(second.start('creative',input)).rejects.toThrow();expect(sent).toBe(3);
  console.log('WIRE HARD CAP',JSON.stringify({sent,attemptedReservations:roundCalls,failedSupplierCalls:1,zeroFourth:true,newTaskCannotReset:true}));
 }finally{await new Promise<void>(r=>supplier.close(()=>r()));await rm(dir,{recursive:true,force:true})}
},20000);

it('ordinary tasks separate repeated tools from model turns and may exceed the isolated value three',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'normal-model-budget-'));const project=createEmptyVideoProject({id:'p',title:'fixture',prompt:'fixture',initialRevisionId:'r',createdAt:'2026-12-30T00:00:00.000Z'});
 const rt=createNodeAgentTaskRuntime({directory:dir,getProject:async()=>({project,version:1,savedAt:new Date().toISOString()}),saveProject:async()=>{throw Error()},isAgentBusy:()=>false,cancelAsk:()=>{},runAgent:async(i,e)=>{
  expect(e.strictRequestBudget).toBeUndefined();const signal=new AbortController().signal;await e.beforeModelRequest(1,signal);
  if(i.request==='tools')for(let k=0;k<5;k++)await e.execute('inspect',{},signal,{modelRound:1});
  return {text:'fixture',configured:true,engine:'pi',provider:'fixture',model:'fixture',toolCalls:i.request==='tools'?5:0};
 }});
 rt.register({kind:'creative',parseStart:x=>nodeAgentTaskStartSchema.parse(x),taskSchema:nodeAgentTaskSchema,tools:[],request:'fixture',fingerprint:()=>'',prepare:async()=>({state:{}}),execute:async()=>{},stopEffects:async()=>{},recover:async()=>{},runLocal:async c=>{
  for(const name of ['tools','director','character','environment','visual-review','repair','repair-two','final-review'])await c.roleSession({authorized:true,role:name,request:name,project,tools:name==='tools'?[{name:'inspect',label:'fixture',policy:'read',availability:'ready',parameters:{type:'object',properties:{}}}]:[],execute:async()=>({})});
  c.task.status='needs_attention';return true;
 }});
 try{const task=await rt.start('creative',{projectId:'p',nodeId:'n',baseRevision:'r',engine:'pi',model:{provider:'fixture',id:'fixture'},policy:{maxToolCalls:5,noProgressLimit:null,maxRepairs:2,maxDurationMs:60000}});await expect.poll(()=>rt.isBusy()).toBe(false);const end=await rt.get({projectId:'p',taskId:task.id});expect(end?.modelCalls).toBe(8);expect(end?.toolCalls).toBe(5);expect(end?.error).toBeUndefined();expect(end?.requestLimit).toBeUndefined();}finally{await rm(dir,{recursive:true,force:true})}
});
it('refuses an old worker without wire-budget handshake before approving its first request',async()=>{
 const {createPiStudioAgentService}=await import('../agent/pi/agentService');const {writeFile}=await import('node:fs/promises');const dir=await mkdtemp(join(tmpdir(),'old-budget-worker-'));const worker=join(dir,'worker.mjs');await writeFile(worker,`for await(const _ of process.stdin){};process.on('message',()=>process.exit(9));process.send({type:'scoped_model_request',id:'ask',modelRound:1});`);
 const service=createPiStudioAgentService({directory:dir,workerPath:worker,sdkPath:'fixture',nodeExecutable:process.execPath,getSubscriptions:async()=>[],getGptConnections:async()=>[]});let reserved=0;
 try{await expect(service.ask({project:createEmptyVideoProject({id:'p',title:'fixture',prompt:'fixture',initialRevisionId:'r',createdAt:'2026-12-30T00:00:00.000Z'}),requestId:'old',request:'fixture',engine:'codex',model:{provider:'fixture',id:'fixture'}},{strictRequestBudget:true,timeoutMs:5000,maxToolCalls:24,maxModelCalls:25,tools:[{name:"studio_creative_inspect",label:"fixture",policy:"read",availability:"ready",parameters:{type:"object",properties:{}}}],execute:async()=>({}),beforeModelRequest:async()=>{reserved++}})).rejects.toMatchObject({code:'AGENT_ENGINE_UNSUPPORTED'});expect(reserved).toBe(0);}finally{service.dispose();await removeTestDatabase(dir)}
});

it('cancels a pending strict reservation before any supplier call and never refunds/retries it',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'cancel-wire-budget-'));const project=createEmptyVideoProject({id:'p',title:'fixture',prompt:'fixture',initialRevisionId:'r',createdAt:'2026-12-30T00:00:00.000Z'});let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);let sent=0;
 const rt=createNodeAgentTaskRuntime({directory:dir,requestLimit:3,getProject:async()=>({project,version:1,savedAt:new Date().toISOString()}),saveProject:async()=>{throw Error()},isAgentBusy:()=>false,cancelAsk:()=>release(),runAgent:async(i,e)=>{entered();await gate;await e.beforeModelRequest(1,new AbortController().signal);sent++;return {text:'fixture',configured:true,engine:'codex',provider:'fixture',model:'fixture',toolCalls:0}}});
 rt.register({kind:'creative',parseStart:x=>nodeAgentTaskStartSchema.parse(x),taskSchema:nodeAgentTaskSchema,tools:[],request:'fixture',fingerprint:()=>'',prepare:async()=>({state:{}}),execute:async()=>{},stopEffects:async()=>{},recover:async()=>{},runLocal:async c=>{await c.roleSession({authorized:true,role:'visual-review',request:'fixture',project,tools:[],execute:async()=>{}});return true;}});
 try{const t=await rt.start('creative',{projectId:'p',nodeId:'n',baseRevision:'r',engine:'codex',model:{provider:'fixture',id:'fixture'},policy:{maxToolCalls:24,maxRepairs:2,maxDurationMs:60000}});await ready;await rt.cancel({projectId:'p',nodeId:'n',taskId:t.id});await expect.poll(()=>rt.isBusy()).toBe(false);expect(sent).toBe(0);expect((await rt.get({projectId:'p',taskId:t.id}))?.status).toBe('cancelled');}finally{await removeTestDatabase(dir)}
});
