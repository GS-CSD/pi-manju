import {BlenderProductionNotEnqueuedError} from '../canvas/scene/blenderProductionService';
import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createNodeAgentTaskRuntime} from '../canvas/execution/nodeAgentTaskRuntime';
import {createCreativeTaskAdapter,composeCreativeBranches,recordCreativeReview,type CreativeTask,type CreativeStart} from '../canvas/execution/creativeTaskAdapter';
import {createProjectDatabase} from '../projectDatabase';
import {removeTestDatabase} from './removeTestDatabase';
import type {NodeAgentScopedExecution} from '../canvas/execution/nodeAgentTaskTypes';

const cleanup:Array<()=>Promise<unknown>>=[];
afterEach(async()=>{for(const fn of cleanup.splice(0).reverse())await fn()});
const brief='雨夜末班车。成年女邮差穿芥末黄雨衣，抬头看向光源。只在明确要求时贴地。';
const direction={intent:brief,style:'原创风格化',coordinateSystem:'z-up-meters',camera:'全景推进中景',lightDirection:'左前侧',qualityGoals:['脸与衣服可辨认'],roles:['character','environment']};
const part=(role:string,name:string)=>({role,rationale:'离线测试数据，不是美术成果',source:'model',plan:{version:1,objects:[{name,shape:'sphere',location:[0,0,3]}]}});
async function fixture(driver:(e:NodeAgentScopedExecution)=>Promise<void>=async()=>{}){
 const dir=await realpath(await mkdtemp(join(tmpdir(),'creative-task-')));
 cleanup.push(()=>removeTestDatabase(dir));
 const db=createProjectDatabase(join(dir,'projects.sqlite'));cleanup.push(()=>db.close());
 const project=createEmptyVideoProject({id:'p',title:'隔离创作',prompt:brief,createdAt:new Date().toISOString(),initialRevisionId:'r'});
 project.graph.nodes.push({id:'n',title:'创作',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},params:{prompt:brief},inputs:{},approval:'approved',status:'draft',outputAssetIds:[]});
 await db.save({project,expectedVersion:null});
 const production={start:vi.fn(async()=>({id:'preview',projectId:'p',status:'succeeded',artifacts:{png:'/api/jarvis/blender-production/p/preview/preview.png'}})),get:vi.fn(),cancel:vi.fn()};
 const runAgent=vi.fn(async(_i:unknown,e:NodeAgentScopedExecution)=>{await driver(e);return {text:'待人工审阅',configured:true as const,engine:'pi' as const,provider:'offline',model:'mock',toolCalls:0}});
 const options={directory:join(dir,'outputs'),getProject:db.get,saveProject:db.save,isAgentBusy:()=>false,cancelAsk:vi.fn(),runAgent};
 const runtime=createNodeAgentTaskRuntime(options);
 runtime.register(createCreativeTaskAdapter({production:production as never,previous:async(id,projectId,nodeId)=>
  await runtime.get({projectId,nodeId,taskId:id}) as CreativeTask|undefined}));
 const input:CreativeStart={projectId:'p',nodeId:'n',baseRevision:'r',request:brief,engine:'pi',model:{provider:'offline',id:'mock'},parallelRoles:false,authorizedModel:false,approvedPreview:false,policy:{maxToolCalls:24,maxRepairs:2,maxDurationMs:60000}};
 return {db,dir,input,runtime,production,runAgent,options};
}
let round=0;
async function call(e:NodeAgentScopedExecution,name:string,data:unknown={}){
 const signal=new AbortController().signal;
 await e.beforeModelRequest(++round,signal);
 return e.execute('studio_creative_'+name,{data:JSON.stringify(data)},signal,{modelRound:round});
}
async function settled(f:Awaited<ReturnType<typeof fixture>>,id:string){
 await vi.waitFor(()=>expect(f.runtime.isBusy()).toBe(false),{timeout:5000});
 return await f.runtime.get({projectId:'p',nodeId:'n',taskId:id}) as CreativeTask;
}
it('rejects an oversized branch before mutating its journal and releases the task without a partial project save',async()=>{
 round=0;
 const f=await fixture(async e=>{
  await call(e,'direct',{...direction,roles:['character']});
  const objects=Array.from({length:3},(_,part)=>({name:'large-'+part,shape:'sphere',mesh:{
   vertices:Array.from({length:12000},(_,i)=>[Math.sin(i+.1),Math.cos(i+.2),Math.sin(i+.3)]),faces:[[0,1,2]]
  }}));
  await call(e,'branch',{role:'character',source:'model',rationale:'Size-boundary fixture, not an artwork',plan:{version:1,objects}});
 });
 const task=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true})).id);
 expect(task.error).toBe('NODE_AGENT_TASK_LOCAL_MODEL_SIZE_BUDGET');expect(task.settling).toBe(false);
 expect(task.dossier.branches).toEqual([]);expect(f.production.start).not.toHaveBeenCalled();
 expect((await f.db.get('p'))?.project.headRevision).toBe('r');
});
it.each([brief,'失重花园中的透明鲸鱼绕着倒置钟楼飞行，不需要地面'])('preserves an unfamiliar request without model authorization: %s',async request=>{
 const f=await fixture();
 const task=await f.runtime.start('creative',{...f.input,request});
 expect(task.status).toBe('needs_attention');
 expect((task as CreativeTask).dossier.request).toBe(request);
 expect(f.runAgent).not.toHaveBeenCalled();expect(f.production.start).not.toHaveBeenCalled();
});
it('uses the shared lifecycle, saves assembly to SQLite and hands off a simulated preview without approving quality',async()=>{
 round=0;
 const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'branch',part('environment','station'));await call(e,'assemble');await call(e,'preview');
 });
 const start=await f.runtime.start('creative',{...f.input,authorizedModel:true,approvedPreview:true});
 const task=await settled(f,start.id);
 expect(task.dossier.review).toBe('awaiting_human');expect(task.status).toBe('needs_attention');
 expect(task.dossier.branches).toHaveLength(2);expect(f.production.start).toHaveBeenCalledTimes(1);
 expect((await f.db.get('p'))?.project.graph.nodes[0].params.modelingPlan).toMatchObject({objects:[{name:'coat',location:[0,0,3]},{name:'station',location:[0,0,3]}]});
 await expect(f.runtime.get({projectId:'other',nodeId:'n',taskId:task.id})).rejects.toThrow();
});
it('rejects incomplete dependencies and unapproved preview, and never invokes Blender',async()=>{
 round=0;
 const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'assemble');await call(e,'preview');
 });
 const task=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true})).id);
 expect(task.status).toBe('needs_attention');expect(f.production.start).not.toHaveBeenCalled();
 expect((await f.db.get('p'))?.project.headRevision).toBe('r');
});
it('retains the parent version and rejects changes to another branch on rework',async()=>{
 round=0;
 let rework=false;
 const f=await fixture(async e=>{
  if(rework){await call(e,'branch',part('environment','new-station'));return;}
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'branch',part('environment','station'));await call(e,'assemble');
 });
 const parent=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true})).id);
 rework=true;round=0;
 const revision=(await f.db.get('p'))!.project.headRevision;
 const child=await settled(f,(await f.runtime.start('creative',{...f.input,baseRevision:revision,authorizedModel:true,previousTaskId:parent.id,
  feedback:{role:'character',note:'仅把雨衣改为暗红色',objectNames:['coat'],frames:[],mode:'color'}})).id);
 expect(child.dossier.parent).toBe(parent.id);expect(child.dossier.branches).toEqual(parent.dossier.branches);
 expect((await f.runtime.get({projectId:'p',taskId:parent.id}) as CreativeTask).dossier).toEqual(parent.dossier);
});

it('persists human rejection against the exact sample and never approves a render',async()=>{
 round=0;
 const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'branch',part('environment','station'));await call(e,'assemble');await call(e,'preview');
 });
 const task=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true,approvedPreview:true})).id);
 const review={projectId:'p',nodeId:'n',taskId:task.id,baseRevision:task.currentRevision,seenImage:true as const,imageDigest:'a'.repeat(64),
  accepted:false,note:'脸部细节不足，不认可画面',objectNames:['coat'],frames:[1]};
 const options={getTask:f.runtime.get,getProject:f.db.get,saveProject:f.db.save,
  verifyPreview:async(ref:{projectId:string;id:string},plan:unknown)=>({projectId:ref.projectId,nodeId:'n',id:ref.id,
   planKey:(await import('node:crypto')).createHash('sha256').update(JSON.stringify(plan)).digest('hex'),ownerTaskId:task.id,pngDigest:'a'.repeat(64)})};
 await expect(recordCreativeReview({...review,baseRevision:'stale'},options)).rejects.toThrow();
 const saved=await recordCreativeReview(review,options);
 expect(saved.review).toMatchObject({source:'human',accepted:false,sampleId:'preview'});
 expect((await f.db.get('p'))?.project.graph.nodes[0].params.creativeReview).toMatchObject({accepted:false});
 expect(f.production.start).toHaveBeenCalledTimes(1);
 expect((f.production.start.mock.calls as unknown[][])[0][0]).toMatchObject({action:'preview'});
});
it('drains a late accepted preview on cancel without resubmission',async()=>{
 round=0;
 const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'branch',part('environment','station'));await call(e,'assemble');await call(e,'preview');
 });
 let release!:(value:any)=>void;
 f.production.start.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}));
 const initial=await f.runtime.start('creative',{...f.input,authorizedModel:true,approvedPreview:true});
 await vi.waitFor(()=>expect(f.production.start).toHaveBeenCalledTimes(1));
 const cancelled=f.runtime.cancel({projectId:'p',nodeId:'n',taskId:initial.id});
 release({id:'late',projectId:'p',status:'running'});
 await cancelled;
 const task=await settled(f,initial.id);
 expect(task.status).toBe('cancelled');
 expect(f.production.cancel).toHaveBeenCalledWith({projectId:'p',id:'late'});
 expect(f.production.start).toHaveBeenCalledTimes(1);
});

it('shares the local tool and branch work budget and never enters model execution',async()=>{
 const f=await fixture();
 const branches=['character','environment','props'].map((role,index)=>({...part(role,'object'+index),role,source:'manual',geometry:[]}));
 const task=await settled(f,(await f.runtime.start('creative',{...f.input,policy:{...f.input.policy,maxToolCalls:5},
  localPlan:{direction:{...direction,roles:['character','environment','props']},branches}})).id);
 expect(task.error).toBe('NODE_AGENT_TASK_TOOL_BUDGET');
 expect(f.runAgent).not.toHaveBeenCalled();expect(f.production.start).not.toHaveBeenCalled();
 expect((await f.db.get('p'))?.project.headRevision).toBe('r');
 expect(task.dossier.branches).toHaveLength(3);
});

it.each(['same-head-edit','second-assembly'])('rejects a stale rework parent before writes: %s',async mode=>{
 round=0;let version='A';
 const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','body'));
  const env=part('environment','arch');
  await call(e,'branch',{...env,plan:{...env.plan,camera:{position:version==='A'?[4,-7,3.4]:[5,-6,4],target:[0,0,0]},
   objects:env.plan.objects.map(o=>({...o,color:version==='A'?'#266778':'#abcdef'}))}});
  await call(e,'assemble');
 });
 const a=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true})).id);
 if(mode==='same-head-edit'){
  const stored=(await f.db.get('p'))!,plan=stored.project.graph.nodes[0].params.modelingPlan as any;
  plan.camera.position=[5,-6,4];plan.objects.find((o:any)=>o.name==='arch').color='#abcdef';
  await f.db.save({project:stored.project,expectedVersion:stored.version});
 }else{
  version='B';round=0;
  await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true,baseRevision:a.currentRevision})).id);
 }
 const before=(await f.db.get('p'))!;
 await expect(f.runtime.start('creative',{...f.input,authorizedModel:true,baseRevision:before.project.headRevision,previousTaskId:a.id,
  feedback:{role:'character',note:'only body',objectNames:['body'],frames:[],mode:'color'}})).rejects.toThrow('BASE_PLAN_CHANGED');
 expect(await f.db.get('p')).toEqual(before);
});

it('preserves a concurrent same-head edit that lands immediately before the final CAS',async()=>{
 round=0;let rework=false;
 const f=await fixture(async e=>{
  if(!rework){await call(e,'direct',direction);await call(e,'branch',part('character','body'));await call(e,'branch',part('environment','arch'));}
  else await call(e,'branch',{...part('character','body'),plan:{version:1,objects:[{name:'body',shape:'sphere',location:[0,0,3],color:'#992233'}]}});
  await call(e,'assemble');
 });
 const a=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true})).id);
 const originalSave=f.options.saveProject;let raced=false;
 f.options.saveProject=async input=>{
  if(!raced){
   raced=true;const stored=(await f.db.get('p'))!,plan=stored.project.graph.nodes[0].params.modelingPlan as any;
   plan.camera={position:[5,-6,4],target:[0,0,0]};plan.objects.find((o:any)=>o.name==='arch').color='#abcdef';
   await f.db.save({project:stored.project,expectedVersion:stored.version});
  }
  return originalSave(input);
 };
 rework=true;round=0;
 const next=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true,baseRevision:a.currentRevision,previousTaskId:a.id,
 feedback:{role:'character',note:'only body',objectNames:['body'],frames:[],mode:'color'}})).id);
 const plan=(await f.db.get('p'))!.project.graph.nodes[0].params.modelingPlan as any;
 expect(next.status).toBe('needs_attention');expect(raced).toBe(true);
 expect(plan.camera.position).toEqual([5,-6,4]);expect(plan.objects.find((o:any)=>o.name==='arch').color).toBe('#abcdef');
 expect(plan.objects.find((o:any)=>o.name==='body').color).not.toBe('#992233');
});


it.each(['brief','rig','reference'])('rejects a stale parent when only editable %s changes, including same-head writes',async field=>{
 const f=await fixture();
 const localPlan={direction:{...direction,roles:['character']},branches:[{...part('character','body'),source:'manual',geometry:[]}]};
 const parent=await settled(f,(await f.runtime.start('creative',{...f.input,localPlan})).id);
 const stored=(await f.db.get('p'))!,node=stored.project.graph.nodes[0];
 if(field==='brief')node.params.sourceRequest='newer creative intent';
 if(field==='rig')node.params.creativeRigSpecs=[{role:'character',rig:{joints:[{id:'pivotB'}]}}];
 if(field==='reference')node.inputs={referenceImage:[{kind:'literal',value:'new-reference'}]};
 await f.db.save({project:stored.project,expectedVersion:stored.version});
 const before=await f.db.get('p');
 await expect(f.runtime.start('creative',{...f.input,baseRevision:stored.project.headRevision,localPlan,previousTaskId:parent.id,
 feedback:{role:'character',note:'only color',objectNames:['body'],frames:[],mode:'color'}})).rejects.toThrow('BASE_PLAN_CHANGED');
 expect(await f.db.get('p')).toEqual(before);
});

it('retains an omitted editable rig and baked tracks across two color reworks and database reopen',async()=>{
 const f=await fixture();
 const localPlan={direction:{...direction,roles:['character']},branches:[{...part('character','body'),source:'manual',geometry:[],
 rig:{joints:[{id:'pivotA',pivot:[0,0,3],keys:[{at:0,rotation:[0,0,0]},{at:1,rotation:[0,0,.4]}]}],bindings:[{objectName:'body',jointId:'pivotA'}]}}]};
 let task=await settled(f,(await f.runtime.start('creative',{...f.input,localPlan})).id);
 for(const color of ['#992233','#223399']){
  const before=(await f.db.get('p'))!,original=task.dossier.branches[0],{rig,geometrySource,...b}=structuredClone(original);
  b.plan.objects[0].color=color;
  task=await settled(f,(await f.runtime.start('creative',{...f.input,baseRevision:before.project.headRevision,
   previousTaskId:task.id,localPlan:{direction:localPlan.direction,branches:[{...b,geometry:[]}]},
   feedback:{role:'character',note:'only color',objectNames:['body'],frames:[],mode:'color'}})).id);
  const expected=structuredClone(before.project.graph.nodes[0].params);(expected.modelingPlan as any).objects[0].color=color;
  expect((await f.db.get('p'))!.project.graph.nodes[0].params).toEqual(expected);
  expect(task.dossier.branches[0].rig).toEqual(rig);
  expect(JSON.stringify(task.dossier.branches[0].plan.objectMotions)).toBe(JSON.stringify(original.plan.objectMotions));
 }
 const stored=await f.db.get('p');await f.db.close();
 const reopened=createProjectDatabase(join(f.dir,'projects.sqlite'));cleanup.push(()=>reopened.close());
 expect(await reopened.get('p')).toEqual(stored);
});

it('rejects an editable metadata race before assembly even when the render plan is unchanged',async()=>{
 round=0;let rework=false;
 const f=await fixture(async e=>{
  if(!rework){await call(e,'direct',direction);await call(e,'branch',part('character','body'));await call(e,'branch',part('environment','arch'));}
  else{
   await call(e,'branch',{...part('character','body'),plan:{version:1,objects:[{name:'body',shape:'sphere',location:[0,0,3],color:'#992233'}]}});
   const stored=(await f.db.get('p'))!;stored.project.graph.nodes[0].params.sourceRequest='concurrent intent';
   await f.db.save({project:stored.project,expectedVersion:stored.version});
  }
  await call(e,'assemble');
 });
 const parent=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true})).id);
 rework=true;round=0;
 const task=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true,baseRevision:parent.currentRevision,previousTaskId:parent.id,
 feedback:{role:'character',note:'only color',objectNames:['body'],frames:[],mode:'color'}})).id);
 const final=(await f.db.get('p'))!;
 expect(task.status).toBe('needs_attention');expect(final.version).toBe(3);
 expect(final.project.graph.nodes[0].params.sourceRequest).toBe('concurrent intent');
 expect((final.project.graph.nodes[0].params.modelingPlan as any).objects[0].color).not.toBe('#992233');
});

it.each([5,6])('keeps manual tool and work-unit usage within %i including preview',async maxToolCalls=>{
 const f=await fixture();
 const localPlan={direction,branches:[{...part('character','body'),source:'manual',geometry:[]},{...part('environment','arch'),source:'manual',geometry:[]}]};
 const task=await settled(f,(await f.runtime.start('creative',{...f.input,approvedPreview:true,policy:{...f.input.policy,maxToolCalls},localPlan})).id);
 expect(task.dossier.workUnits).toBe(2);expect(task.toolCalls).toBe(maxToolCalls===5?3:4);
 expect(task.toolCalls+task.dossier.workUnits).toBeLessThanOrEqual(maxToolCalls);
 expect(f.production.start).toHaveBeenCalledTimes(maxToolCalls===5?0:1);
});

it('inherits explicit environment cameras without injecting missing motion fields',()=>{
 const camera={position:[3,-5,2],target:[0,0,1]},list=[{id:'other',name:'alternate',position:[1,-4,2],target:[0,0,1]}];
 const env={...part('environment','arch'),plan:{version:1,objects:[{name:'arch',shape:'sphere'}],camera}};
 const motion={...part('motion','body'),plan:{version:1,objects:[{name:'body',shape:'sphere'}],cameras:list}};
 const result=composeCreativeBranches([env,motion] as never);
 expect(result.camera).toMatchObject(camera);expect(result.cameras).toMatchObject(list);
 const neither=composeCreativeBranches([{...env,plan:{version:1,objects:[]}},{...motion,plan:{version:1,objects:[]}}] as never);
 expect(Object.hasOwn(neither,'camera')).toBe(false);expect(Object.hasOwn(neither,'cameras')).toBe(false);
});

it('records only an actually produced frame; rejects ghost frames, objects and wrong bytes without saving',async()=>{
 round=0;
 const f=await fixture(async e=>{await call(e,'direct',direction);await call(e,'branch',part('character','coat'));await call(e,'branch',part('environment','station'));await call(e,'assemble');await call(e,'preview')});
 f.production.start.mockResolvedValueOnce({id:'preview',projectId:'p',status:'succeeded',artifacts:{png:'/api/jarvis/blender-production/p/preview/preview.png',frames:[1,49,96].map(frame=>({frame,png:frame===1?'/api/jarvis/blender-production/p/preview/preview.png':`/api/jarvis/blender-production/p/preview/preview-${String(frame).padStart(4,'0')}.png`,pngDigest:'a'.repeat(64),cameraKey:'b'.repeat(64)}))}} as any);
 const task=await settled(f,(await f.runtime.start('creative',{...f.input,authorizedModel:true,approvedPreview:true})).id);expect({status:task.status,error:task.error,message:task.message,sample:task.dossier.sample}).toMatchObject({sample:{status:'succeeded'}});const before=await f.db.get('p');
 const review={projectId:'p',nodeId:'n',taskId:task.id,baseRevision:task.currentRevision,seenImage:true as const,imageDigest:'a'.repeat(64),accepted:false,note:'manual frame issue',objectNames:['coat'],frames:[49]};
 const options={getTask:f.runtime.get,getProject:f.db.get,saveProject:f.db.save,verifyPreview:async(ref:{projectId:string;id:string;frame?:number},plan:unknown)=>({projectId:ref.projectId,nodeId:'n',id:ref.id,frame:ref.frame,planKey:(await import('node:crypto')).createHash('sha256').update(JSON.stringify(plan)).digest('hex'),ownerTaskId:task.id,pngDigest:'a'.repeat(64)})};
 for(const patch of [{frames:[]},{frames:[2]},{frames:[49,96]},{imageDigest:'f'.repeat(64)},{objectNames:['ghost']}]){await expect(recordCreativeReview({...review,...patch},options)).rejects.toThrow();expect(await f.db.get('p')).toEqual(before)}
 const saved=await recordCreativeReview(review,options);expect(saved.review).toMatchObject({source:'human',accepted:false,frames:[49]});
 const rework={...f.input,baseRevision:saved.baseRevision,previousTaskId:task.id,feedback:{role:'character' as const,note:'frame rework',objectNames:['coat'],frames:[2],mode:'branch' as const}};
 await expect(f.runtime.start('creative',rework)).rejects.toThrow('INVALID_REVIEW_LOCATION');
 const valid=await f.runtime.start('creative',{...rework,feedback:{...rework.feedback,frames:[49]}});expect((valid as CreativeTask).dossier.feedback?.frames).toEqual([49]);expect(f.production.start).toHaveBeenCalledTimes(1);
});

it('keeps settling until cancellation drains and persists the terminal sample without a parallel-read race',async()=>{
 round=0;
 const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'branch',part('environment','station'));await call(e,'assemble');await call(e,'preview');
 });
 const job={id:'slow',projectId:'p',status:'running'};
 f.production.start.mockResolvedValue(job as never);f.production.get.mockImplementation(async()=>job);
 let release!:()=>void;const gate=new Promise<void>(r=>release=r);
 f.production.cancel.mockImplementation(async()=>{await gate;job.status='cancelled';return job;});
 const initial=await f.runtime.start('creative',{...f.input,authorizedModel:true,approvedPreview:true});
 await vi.waitFor(()=>expect(f.production.start).toHaveBeenCalledTimes(1));
 const cancelled=f.runtime.cancel({projectId:'p',nodeId:'n',taskId:initial.id});
 await vi.waitFor(()=>expect(f.production.cancel).toHaveBeenCalledTimes(1));
 for(let i=0;i<5;i++){
  const t=await f.runtime.get({projectId:'p',nodeId:'n',taskId:initial.id});
  expect(t).toMatchObject({status:'cancelled',settling:true});expect(f.runtime.isBusy()).toBe(true);
 }
 release();await cancelled;
 const t=await settled(f,initial.id);
 expect(t).toMatchObject({status:'cancelled',settling:false,dossier:{sample:{id:'slow',status:'cancelled'}}});
 const {readFile}=await import('node:fs/promises');
 const journal=JSON.parse(await readFile(join(f.dir,'outputs','p','.automation',initial.id+'.json'),'utf8'));
 expect(journal).toMatchObject({settling:false,dossier:{sample:{status:'cancelled'}}});
 expect(journal.dossier.sample.png).toBeUndefined();expect(f.production.cancel).toHaveBeenCalledTimes(1);
});

it.each(['before-cancel','during-cancel','unknown'])('distinguishes confirmed no-admission from uncertain startup without losing locks: %s',async mode=>{
 round=0;const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'branch',part('environment','station'));await call(e,'assemble');await call(e,'preview');
 });
 let reject!:(e:Error)=>void;f.production.start.mockImplementation(()=>new Promise((_r,j)=>reject=j));
 const initial=await f.runtime.start('creative',{...f.input,authorizedModel:true,approvedPreview:true});
 const ref={projectId:'p',nodeId:'n',taskId:initial.id};
 await vi.waitFor(()=>expect(f.production.start).toHaveBeenCalledTimes(1));
 const cancel=mode==='during-cancel'?f.runtime.cancel(ref):undefined;
 const cause=mode==='unknown'?Error('unknown admission outcome'):new BlenderProductionNotEnqueuedError(Error('Unsafe storage'));
 reject(cause);if(cancel)await cancel;
 if(mode==='unknown'){
  await vi.waitFor(async()=>expect((await f.runtime.get(ref))?.error).toBe('NODE_AGENT_TASK_DRAIN_FAILED'));
  expect((await f.runtime.get(ref))?.settling).toBe(true);expect(f.runtime.isBusy()).toBe(true);
 }else{
  const task=await settled(f,initial.id);expect(task.settling).toBe(false);expect(task.dossier.sample).toBeUndefined();
  expect(task.message).toContain('尚未开始渲染');expect(f.production.cancel).not.toHaveBeenCalled();
  const stored=(await f.db.get('p'))!;const saved=await f.db.save({project:{...stored.project,title:'same host recovered'},expectedVersion:stored.version});
  expect(saved.version).toBeGreaterThan(stored.version);
  const next=await f.runtime.start('creative',{...f.input,baseRevision:saved.project.headRevision});expect(next.status).toBe('needs_attention');
 }
});
it('cancels an accepted late startup once across concurrent stops and consumes its terminal receipt',async()=>{
 round=0;const f=await fixture(async e=>{
  await call(e,'direct',direction);await call(e,'branch',part('character','coat'));
  await call(e,'branch',part('environment','station'));await call(e,'assemble');await call(e,'preview');
 });
 let release!:(v:any)=>void;f.production.start.mockImplementation(()=>new Promise(r=>release=r));
 const job={id:'late-once',projectId:'p',status:'running'};
 f.production.cancel.mockImplementation(async()=>{job.status='cancelled';return job});f.production.get.mockImplementation(async()=>job);
 const initial=await f.runtime.start('creative',{...f.input,authorizedModel:true,approvedPreview:true});
 await vi.waitFor(()=>expect(f.production.start).toHaveBeenCalledTimes(1));
 const ref={projectId:'p',nodeId:'n',taskId:initial.id};const a=f.runtime.cancel(ref),b=f.runtime.cancel(ref);
 release(job);await Promise.all([a,b]);const t=await settled(f,initial.id);
 expect(t.dossier.sample).toEqual({id:job.id,status:'cancelled'});expect(t.settling).toBe(false);
 expect(f.production.cancel).toHaveBeenCalledTimes(1);
});
