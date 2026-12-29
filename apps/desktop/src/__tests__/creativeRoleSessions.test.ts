import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createProjectDatabase} from '../projectDatabase';
import {createNodeAgentTaskRuntime} from '../canvas/execution/nodeAgentTaskRuntime';
import {createCreativeTaskAdapter,type CreativeTask} from '../canvas/execution/creativeTaskAdapter';
import type {NodeAgentScopedExecution} from '../canvas/execution/nodeAgentTaskTypes';
import {removeTestDatabase} from './removeTestDatabase';
const close:Array<()=>Promise<unknown>>=[];
afterEach(async()=>{for(const fn of close.splice(0).reverse())await fn()});
const direction={intent:'任意创意，允许悬浮',style:'自定义',coordinateSystem:'z-up-meters',camera:'中景',lightDirection:'左',
 qualityGoals:['可辨认'],roles:['character','environment','lighting'],dependencies:{lighting:['environment']}};
const branch=(role:string)=>({role,rationale:'模拟角色会话输出，未作艺术验收',source:'model',plan:{version:1,objects:[{name:role,shape:'sphere',location:[0,0,3]}]}});
async function fixture(driver:(input:any,e:NodeAgentScopedExecution)=>Promise<void>){
 const directory=await realpath(await mkdtemp(join(tmpdir(),'creative-sessions-')));close.push(()=>removeTestDatabase(directory));
 const db=createProjectDatabase(join(directory,'project.sqlite'));close.push(()=>db.close());
 const p=createEmptyVideoProject({id:'p',title:'隔离',prompt:'角色与环境保持悬浮',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 p.graph.nodes=[{id:'n',title:'创作',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{prompt:'角色与环境保持悬浮'},status:'draft',approval:'approved',outputAssetIds:[]}];
 await db.save({project:p,expectedVersion:null});
 const production={start:vi.fn(),get:vi.fn(),cancel:vi.fn()},cancelAsk=vi.fn();
 const runAgent=vi.fn(async(i:any,e:NodeAgentScopedExecution)=>{
  await driver(i,e);return {text:'角色会话模拟完成',engine:'pi' as const,provider:'offline',model:'mock',configured:true as const,toolCalls:0};
 });
 const runtime=createNodeAgentTaskRuntime({directory:join(directory,'tasks'),getProject:db.get,saveProject:db.save,isAgentBusy:()=>false,runAgent,cancelAsk});
 runtime.register(createCreativeTaskAdapter({production:production as never,previous:async(id,projectId,nodeId)=>await runtime.get({projectId,nodeId,taskId:id}) as CreativeTask}));
 const input={projectId:'p',nodeId:'n',baseRevision:'r',engine:'pi',model:{provider:'offline',id:'mock'},request:'角色与环境保持悬浮',
  parallelRoles:true,authorizedModel:true,approvedPreview:false,policy:{maxToolCalls:24,maxRepairs:2,maxDurationMs:60000}};
 return {directory,db,production,runAgent,runtime,input,cancelAsk};
}
const role=(i:any)=>i.project.graph.nodes[0].params.creativeContext.role;
async function emit(i:any,e:NodeAgentScopedExecution,output:unknown){
 const signal=new AbortController().signal;
 await e.beforeModelRequest(1,signal);
 await e.execute('studio_creative_role_emit',{data:JSON.stringify(output)},signal,{modelRound:1});
}
async function settle(f:Awaited<ReturnType<typeof fixture>>,id:string){
 await vi.waitFor(()=>expect(f.runtime.isBusy()).toBe(false),{timeout:5000});
 return await f.runtime.get({projectId:'p',taskId:id}) as CreativeTask;
}
it('runs independent model sessions concurrently, isolates context, and joins dependency roles',async()=>{
 const events:Array<{role:string;event:string;at:number;id:string}>=[];let active=0,peak=0,entered=0;
 let together!:()=>void;const both=new Promise<void>(resolve=>{together=resolve});
 const f=await fixture(async(i,e)=>{
  const r=role(i);events.push({role:r,event:'start',at:Date.now(),id:i.requestId});
  if(r!=='director'){
   peak=Math.max(peak,++active);
   const context=i.project.graph.nodes[0].params.creativeContext;
   expect(i.project.graph.nodes).toHaveLength(1);expect(i.project.assetIndex).toEqual({});
   if(r==='character'||r==='environment'){expect(context.dependencies).toEqual([]);if(++entered===2)together();await both;}
   if(r==='lighting')expect(context.dependencies.map((b:any)=>b.role)).toEqual(['environment']);
  }
  await emit(i,e,r==='director'?direction:branch(r));
  if(r!=='director')active--;
  events.push({role:r,event:'end',at:Date.now(),id:i.requestId});
 });
 const task=await settle(f,(await f.runtime.start('creative',f.input)).id);
 expect(task.status).toBe('needs_attention');expect(task.dossier.branches).toHaveLength(3);
 expect(peak).toBe(2);expect(new Set(events.map(e=>e.id)).size).toBe(4);
 expect(events.findIndex(e=>e.role==='lighting'&&e.event==='start')).toBeGreaterThan(events.findIndex(e=>e.role==='environment'&&e.event==='end'));
 expect(task.modelCalls).toBe(4);expect(task.toolCalls).toBe(5);
 expect((await f.db.get('p'))?.project.graph.nodes[0].params.modelingPlan).toMatchObject({objects:[{name:'character'},{name:'environment'},{name:'lighting'}]});
 console.log('SIMULATED MODEL SESSION EVENTS',JSON.stringify(events),'peak',peak);
});
it('keeps unauthorized starts at zero sessions, including the parallel route',async()=>{
 const f=await fixture(async()=>{throw Error('forbidden')});
 const task=await f.runtime.start('creative',{...f.input,authorizedModel:false});
 expect(task.status).toBe('needs_attention');expect(f.runAgent).not.toHaveBeenCalled();
});
it('retains a successful sibling and blocks failed dependencies without auto retry',async()=>{
 const f=await fixture(async(i,e)=>{
  if(role(i)==='environment')throw Error('simulated model failure');
  await emit(i,e,role(i)==='director'?direction:branch(role(i)));
 });
 const task=await settle(f,(await f.runtime.start('creative',f.input)).id);
 expect(task.dossier.branches.map(b=>b.role)).toEqual(['character']);
 expect(task.dossier.roleSessions).toContainEqual(expect.objectContaining({role:'lighting',status:'blocked'}));
 expect(f.runAgent).toHaveBeenCalledTimes(3);expect(f.production.start).not.toHaveBeenCalled();
 expect((await f.db.get('p'))?.project.headRevision).toBe('r');
});
it('cancels all live child request IDs and waits for their actual return',async()=>{
 const exits=new Map<string,()=>void>();let entered=0;
 const f=await fixture(async(i,e)=>{
  if(role(i)==='director'){await emit(i,e,direction);return;}
  entered++;
  await new Promise<void>(resolve=>exits.set(i.requestId,resolve));
 });
 f.cancelAsk.mockImplementation(id=>exits.get(id)?.());
 const task=await f.runtime.start('creative',f.input);
 await vi.waitFor(()=>expect(entered).toBe(2));
 await f.runtime.cancel({projectId:'p',nodeId:'n',taskId:task.id});
 const cancelled=await settle(f,task.id);expect(cancelled.status).toBe('cancelled');
 expect(cancelled.dossier.roleSessions.filter(s=>s.status==='cancelled').length).toBe(2);
 for(const id of exits.keys())expect(f.cancelAsk).toHaveBeenCalledWith(id);
 expect(f.production.start).not.toHaveBeenCalled();
});

it('retries only the failed branch and its missing dependents in a new version',async()=>{
 let failed=true;const called:string[]=[];
 const f=await fixture(async(i,e)=>{
  const r=role(i);called.push(r);
  if(r==='environment'&&failed)throw Error('simulated failure');
  await emit(i,e,r==='director'?direction:branch(r));
 });
 const first=await settle(f,(await f.runtime.start('creative',f.input)).id);
 const original=first.dossier.branches.find(b=>b.role==='character');
 failed=false;called.splice(0);
 const next=await settle(f,(await f.runtime.start('creative',{...f.input,previousTaskId:first.id,
  feedback:{role:'environment',note:'修复失败环境分支',mode:'branch',objectNames:[],frames:[]}})).id);
 expect(called).toEqual(['environment','lighting']);
 expect(next.dossier.branches.find(b=>b.role==='character')).toEqual(original);
 expect(next.dossier.parent).toBe(first.id);
 expect(next.dossier.branches).toHaveLength(3);
});

it('shares model and tool counters across child sessions instead of multiplying the budget per role',async()=>{
 const f=await fixture(async(i,e)=>{await emit(i,e,role(i)==='director'?direction:branch(role(i)))});
 const task=await settle(f,(await f.runtime.start('creative',{...f.input,policy:{...f.input.policy,maxToolCalls:2}})).id);
 expect(task.status).toBe('needs_attention');
 expect(task.modelCalls).toBeLessThanOrEqual(3);expect(task.toolCalls).toBeLessThanOrEqual(2);
 expect(f.runAgent.mock.calls.some(([i])=>role(i)==='lighting')).toBe(false);
 expect(f.production.start).not.toHaveBeenCalled();
 expect((await f.db.get('p'))?.project.headRevision).toBe('r');
});

it('routes model-role curve requests through real geometry workers and retains the editable joint contract',async()=>{
 const f=await fixture(async(i,e)=>{
  const r=role(i);
  if(r==='director'){await emit(i,e,{...direction,roles:['character','environment'],dependencies:{}});return;}
  const data=branch(r);
  if(r==='environment'){await emit(i,e,data);return;}
  await emit(i,e,{...data,geometry:[{objectName:'character',kind:'lathe',points:[[.2,0,0],[.5,0,.6],[.3,0,1]],segments:12}],
   rig:{joints:[{id:'root',pivot:[0,0,3],keys:[{at:0,rotation:[0,0,0]},{at:1,rotation:[0,0,.4]}]}],bindings:[{objectName:'character',jointId:'root'}]}});
 });
 const task=await settle(f,(await f.runtime.start('creative',f.input)).id);
 const character=task.dossier.branches.find(b=>b.role==='character')!;
 expect(character.geometrySource).toBe('procedural');expect(character.rig?.joints[0].id).toBe('root');
 expect(character.plan.objects[0].mesh!.vertices.length).toBeGreaterThan(24);
 expect(character.plan.objectMotions).toHaveLength(1);
 expect(task.dossier.branchEvents).toContainEqual(expect.objectContaining({role:'character',phase:'finished',threadId:expect.any(Number)}));
 expect(task.dossier.workUnits).toBe(1);expect(task.modelCalls).toBe(3);
 expect((await f.db.get('p'))!.project.graph.nodes[0].params.creativeRigSpecs).toEqual([{role:'character',rig:character.rig}]);
 expect(f.production.start).not.toHaveBeenCalled();
});

it.each(['worker','application'])('blocks dependencies after a real geometry %s failure and retries only unresolved roles',async failure=>{
 let bad=true;const called:string[]=[];
 const f=await fixture(async(i,e)=>{
  const r=role(i);called.push(r);
  if(r==='director'){await emit(i,e,{...direction,dependencies:{lighting:['character','environment']}});return;}
  const data=branch(r);
  await emit(i,e,r==='character'?{...data,geometry:[{objectName:bad&&failure==='application'?'missing':'character',kind:'tube',segments:12,
    points:bad&&failure==='worker'?[[0,0,0],[0,0,0]]:[[0,0,0],[0,0,1]],radius:.1}]}:data);
 });
 const first=await settle(f,(await f.runtime.start('creative',f.input)).id);
 expect(called).not.toContain('lighting');expect(first.dossier.failedRoles).toEqual(expect.arrayContaining(['character','lighting']));
 expect(first.dossier.roleSessions).toContainEqual(expect.objectContaining({role:'character',status:'failed'}));
 expect((await f.db.get('p'))!.version).toBe(1);expect(first.message).not.toContain('已保存');
 bad=false;called.splice(0);
 const second=await settle(f,(await f.runtime.start('creative',{...f.input,previousTaskId:first.id,
 feedback:{role:'character',note:'retry real geometry',mode:'branch',objectNames:[],frames:[]}})).id);
 expect(called).toEqual(['character','lighting']);expect(second.dossier.failedRoles).toEqual([]);
 expect((await f.db.get('p'))!.version).toBe(2);expect(second.dossier.branches.find(b=>b.role==='environment')).toEqual(first.dossier.branches.find(b=>b.role==='environment'));
});
it('does not save an inherited old branch after a failed geometry rework',async()=>{
 let bad=false;const f=await fixture(async(i,e)=>{
  const r=role(i);if(r==='director'){await emit(i,e,direction);return;}
  await emit(i,e,r==='character'?{...branch(r),geometry:[{objectName:'character',kind:'tube',points:bad?[[0,0,0],[0,0,0]]:[[0,0,0],[0,0,1]],segments:12}]}:branch(r));
 });
 const parent=await settle(f,(await f.runtime.start('creative',f.input)).id),before=await f.db.get('p');
 bad=true;
 const next=await settle(f,(await f.runtime.start('creative',{...f.input,baseRevision:parent.currentRevision,previousTaskId:parent.id,
 feedback:{role:'character',note:'redo',mode:'branch',objectNames:[],frames:[]}})).id);
 expect(await f.db.get('p')).toEqual(before);expect(next.dossier.failedRoles).toContain('character');expect(next.message).not.toContain('已保存');
 expect(next.dossier.branches).toEqual(parent.dossier.branches);
});
it.each([5,6])('reserves assembly within the shared %i tool budget before counting it',async maxToolCalls=>{
 const f=await fixture(async(i,e)=>{const r=role(i);await emit(i,e,r==='director'?{...direction,roles:['character','environment','props','lighting'],dependencies:{}}:branch(r))});
 const task=await settle(f,(await f.runtime.start('creative',{...f.input,policy:{...f.input.policy,maxToolCalls}})).id);
 expect(task.toolCalls).toBe(maxToolCalls);expect((await f.db.get('p'))!.version).toBe(maxToolCalls===5?1:2);
});

it.each([6,7,8])('checks tools plus real geometry units before reservation at limit %i',async maxToolCalls=>{
 const f=await fixture(async(i,e)=>{
  const r=role(i);if(r==='director'){await emit(i,e,{...direction,roles:['character','environment','props','lighting'],dependencies:{lighting:['character','environment']}});return;}
  const data=branch(r);await emit(i,e,['character','environment'].includes(r)?{...data,geometry:[{objectName:r,kind:'lathe',points:[[.2,0,0],[.4,0,1]],segments:12}]}:data);
 });
 const task=await settle(f,(await f.runtime.start('creative',{...f.input,policy:{...f.input.policy,maxToolCalls}})).id);
 expect(task.toolCalls+task.dossier.workUnits).toBeLessThanOrEqual(maxToolCalls);
 expect((await f.db.get('p'))!.version).toBe(maxToolCalls===8?2:1);
 if(maxToolCalls===7){expect(task.toolCalls).toBe(5);expect(task.dossier.workUnits).toBe(2)}
});
it('does not count a denied preview after spending the mixed budget on assembly',async()=>{
 const f=await fixture(async(i,e)=>{
  const r=role(i);if(r==='director'){await emit(i,e,{...direction,roles:['character','environment','props','lighting'],dependencies:{lighting:['character','environment']}});return;}
  await emit(i,e,['character','environment'].includes(r)?{...branch(r),geometry:[{objectName:r,kind:'lathe',points:[[.2,0,0],[.4,0,1]],segments:12}]}:branch(r));
 });
 const task=await settle(f,(await f.runtime.start('creative',{...f.input,approvedPreview:true,policy:{...f.input.policy,maxToolCalls:8}})).id);
 expect(task.toolCalls).toBe(6);expect(task.dossier.workUnits).toBe(2);expect(f.production.start).not.toHaveBeenCalled();expect((await f.db.get('p'))!.version).toBe(2);
});
