import {AGENT_PNG_MAX_BYTES,AGENT_IMAGE_DATA_URL_MAX_CHARS,PNG_DATA_URL_PREFIX} from '../media/imageInputLimits';
import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,realpath,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createNodeAgentTaskRuntime} from '../canvas/execution/nodeAgentTaskRuntime';
import {createCreativeTaskAdapter,type CreativeTask} from '../canvas/execution/creativeTaskAdapter';
import {createPiStudioAgentService} from '../agent/pi/agentService';
import {createProjectDatabase} from '../projectDatabase';
import {removeTestDatabase} from './removeTestDatabase';
const clean:Array<()=>Promise<unknown>>=[];
afterEach(async()=>{for(const f of clean.splice(0).reverse())await f()});
it('forwards actual initial image attachments through the existing scoped Pi host and permits only visual_emit (fixture worker, no model)',async()=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'creative-native-vision-')));clean.push(()=>removeTestDatabase(directory));const workerPath=join(directory,'visual-fixture.mjs');
 await writeFile(workerPath,String.raw`let raw='';for await(const c of process.stdin)raw+=c;const i=JSON.parse(raw);
 if(!i.scopedTask||i.imageDataUrls?.length!==1||i.systemTools.length!==1||i.systemTools[0].name!=='studio_creative_visual_emit'||i.sessionDirectory)throw Error('Bad image scope');
 process.on('message',p=>{if(p.type==='scoped_model_request_result')process.send({type:'system_tool',id:'emit',name:'studio_creative_visual_emit',input:{data:JSON.stringify({summary:'fixture only',issues:[]})},modelRound:1});if(p.type==='system_tool_result')process.stdout.write(JSON.stringify({type:'result',engine:i.engine,model:i.model,text:'fixture received attached image',toolCalls:1})+'\n',()=>process.exit(0));});
 process.send({type:'scoped_model_request',id:'reserve',modelRound:1});`);
 const service=createPiStudioAgentService({directory,workerPath,sdkPath:'fixture',nodeExecutable:process.execPath,persistSessions:true,getSubscriptions:async()=>[],getGptConnections:async()=>[],timeoutMs:5000});clean.push(async()=>service.dispose());
 const p=createEmptyVideoProject({id:'p',title:'unit',prompt:'unit',createdAt:new Date().toISOString(),initialRevisionId:'r'});p.graph.nodes=[{id:'n',title:'review',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{sourceRequest:'unit'},status:'draft',approval:'approved',outputAssetIds:[]}];
 const beforeModelRequest=vi.fn(async()=>{}),execute=vi.fn(async()=>({received:true,accepted:false}));
 const result=await service.ask({requestId:'native-visual-fixture',project:p,selectedNodeId:'n',request:'inspect fixture',engine:'pi',model:{provider:'offline',id:'mock'},imageDataUrls:['data:image/png;base64,aGVsbG8=']},{beforeModelRequest,timeoutMs:5000,maxToolCalls:2,tools:[{name:'studio_creative_visual_emit',label:'review',policy:'read',availability:'ready',parameters:{type:'object',properties:{data:{type:'string'}},required:['data'],additionalProperties:false}}],execute});
 expect(result).toMatchObject({engine:'pi',provider:'offline',model:'mock'});expect(beforeModelRequest).toHaveBeenCalledTimes(1);expect(execute).toHaveBeenCalledWith('studio_creative_visual_emit',expect.objectContaining({data:expect.any(String)}),expect.any(AbortSignal),{modelRound:1});
 const scoped={beforeModelRequest,timeoutMs:5000,maxToolCalls:2,tools:[{name:'studio_creative_visual_emit',label:'review',policy:'read' as const,availability:'ready' as const,parameters:{type:'object',properties:{data:{type:'string'}},required:['data'],additionalProperties:false}}],execute};
 for(const bytes of[AGENT_PNG_MAX_BYTES-1,AGENT_PNG_MAX_BYTES,AGENT_PNG_MAX_BYTES+1,315000]){
  const dataUrl=PNG_DATA_URL_PREFIX+Buffer.alloc(bytes).toString('base64'),prior=beforeModelRequest.mock.calls.length;
  const call=service.ask({requestId:'image-boundary-'+bytes,project:p,selectedNodeId:'n',request:'synthetic transport boundary, no image decoding claim',engine:'pi',model:{provider:'offline',id:'mock'},imageDataUrls:[dataUrl]},scoped);
  if(bytes<=AGENT_PNG_MAX_BYTES){expect(dataUrl.length).toBeLessThanOrEqual(AGENT_IMAGE_DATA_URL_MAX_CHARS);await expect(call).resolves.toMatchObject({engine:'pi',provider:'offline',model:'mock'});expect(beforeModelRequest.mock.calls.length).toBe(prior+1);}
  else{expect(dataUrl.length).toBeGreaterThan(AGENT_IMAGE_DATA_URL_MAX_CHARS);await expect(call).rejects.toMatchObject({code:'PI_REPLY_INVALID'});expect(beforeModelRequest.mock.calls.length).toBe(prior);}
  console.log('ISOLATED HOST IMAGE BOUNDARY',bytes,dataUrl.length,bytes<=AGENT_PNG_MAX_BYTES);
 }
});
it('joins actual isolated native role worker processes on one project without a planner session lock',async()=>{
 const directory=await realpath(await mkdtemp(join(tmpdir(),'creative-native-')));clean.push(()=>removeTestDatabase(directory));
 const workerPath=join(directory,'fixture.mjs');
 await writeFile(workerPath,String.raw`import {appendFile,writeFile,readdir} from 'node:fs/promises';import {watch} from 'node:fs';
let raw='';for await(const c of process.stdin)raw+=c;const i=JSON.parse(raw),role=i.project.graph.nodes[0].params.creativeContext.role;
if(!i.scopedTask||i.sessionDirectory||i.systemTools.length!==1||i.systemTools[0].name!=='studio_creative_role_emit')throw Error('Bad scope');
const event=async kind=>appendFile('events.jsonl',JSON.stringify({kind,role,pid:process.pid,id:i.requestId,at:Date.now()})+'\n');
await event('start');
if(role!=='director'){
 await writeFile(role+'.entered','1');
 await new Promise((resolve,reject)=>{const observer=watch('.',async()=>{if((await readdir('.')).filter(x=>x.endsWith('.entered')).length===2){observer.close();resolve()}});readdir('.').then(xs=>{if(xs.filter(x=>x.endsWith('.entered')).length===2){observer.close();resolve()}});});
}
process.on('message',async p=>{
 if(p.type==='scoped_model_request_result'){
  const output=role==='director'?{intent:'free creation',style:'test only',coordinateSystem:'z-up-meters',camera:'mid',lightDirection:'left',qualityGoals:['test'],roles:['character','environment']}:
  {role,rationale:'simulated native worker output, no model inference',source:'model',plan:{version:1,objects:[{name:role,shape:'sphere',location:[0,0,3]}]}};
  process.send({type:'system_tool',id:'emit',name:'studio_creative_role_emit',input:{data:JSON.stringify(output)},modelRound:1});
 }
 if(p.type==='system_tool_result'){await event('end');process.stdout.write(JSON.stringify({type:'result',engine:i.engine,model:i.model,text:'simulated worker',toolCalls:1})+'\n',()=>process.exit(0));}
});
process.send({type:'scoped_model_request',id:'reserve',modelRound:1});`);
 const db=createProjectDatabase(join(directory,'project.sqlite'));clean.push(()=>db.close());
 const p=createEmptyVideoProject({id:'p',title:'offline',prompt:'free floating',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 p.graph.nodes=[{id:'n',title:'creative',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{prompt:'free floating'},status:'draft',approval:'approved',outputAssetIds:[]}];await db.save({project:p,expectedVersion:null});
 const service=createPiStudioAgentService({directory,workerPath,sdkPath:'fixture',nodeExecutable:process.execPath,persistSessions:true,getSubscriptions:async()=>[],getGptConnections:async()=>[],timeoutMs:5000});clean.push(async()=>service.dispose());
 const runtime=createNodeAgentTaskRuntime({directory:join(directory,'tasks'),getProject:db.get,saveProject:db.save,isAgentBusy:()=>service.isBusyForTask(),runAgent:(i,e)=>service.ask(i,e),cancelAsk:id=>service.cancel(id)});
 runtime.register(createCreativeTaskAdapter({production:{start:vi.fn(),get:vi.fn(),cancel:vi.fn()} as never,previous:async(id,projectId,nodeId)=>await runtime.get({projectId,nodeId,taskId:id}) as CreativeTask}));
 const first=await runtime.start('creative',{projectId:'p',nodeId:'n',baseRevision:'r',engine:'pi',model:{provider:'offline',id:'mock'},request:'free floating',authorizedModel:true,parallelRoles:true,approvedPreview:false,policy:{maxToolCalls:24,maxRepairs:2,maxDurationMs:60000}});
 await vi.waitFor(()=>expect(runtime.isBusy()).toBe(false),{timeout:8000});
 const task=await runtime.get({projectId:'p',nodeId:'n',taskId:first.id}) as CreativeTask;
 console.log('NATIVE HANDOFF',task.status,task.error,task.message,JSON.stringify(task.dossier.roleSessions));
 expect(task.dossier.branches).toHaveLength(2);expect(task.modelCalls).toBe(3);expect(task.dossier.assemblyEditKey).toMatch(/^[a-f0-9]{64}$/);
 const events=(await readFile(join(directory,'events.jsonl'),'utf8')).trim().split('\n').map(x=>JSON.parse(x));
 const starts=events.filter(x=>x.kind==='start'),end=events.find(x=>x.kind==='end'&&x.role==='character');
 expect(new Set(starts.map(x=>x.pid)).size).toBe(3);
 expect(events.findIndex(x=>x.role==='environment'&&x.kind==='start')).toBeLessThan(events.indexOf(end));
 await expect(service.ask({requestId:'forbidden',project:p,request:'invalid tool',engine:'pi',model:{provider:'offline',id:'mock'}},
  {timeoutMs:1000,maxToolCalls:1,tools:[{name:'studio_creative_shell',label:'invalid',policy:'read',availability:'ready',parameters:{type:'object',properties:{data:{type:'string'}}}}],execute:async()=>({})})).rejects.toMatchObject({code:'PI_REPLY_INVALID'});
 console.log('ACTUAL NATIVE PROCESS EVENTS / SIMULATED MODEL OUTPUT',JSON.stringify(events));
});
