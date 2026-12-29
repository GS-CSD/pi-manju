import {afterEach,expect,it,vi}from'vitest';
import {mkdtemp,realpath}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';
import {createEmptyVideoProject}from'@jarvis/runtime/videoStudio/browser';
import {createNodeAgentTaskRuntime}from'../canvas/execution/nodeAgentTaskRuntime';
import {createCreativeTaskAdapter,type CreativeTask}from'../canvas/execution/creativeTaskAdapter';
import {createProjectDatabase}from'../projectDatabase';import{removeTestDatabase}from'./removeTestDatabase';
const cleanups:Array<()=>Promise<unknown>>=[];afterEach(async()=>{for(const f of cleanups.splice(0).reverse())await f();});
it.each(['success','missing-review','changed-png','range','wrong-frame'])('mock asset lifecycle: camera-only rework scope and repair budget: %s',async mode=>{
 const rejected=mode!=='missing-review';
 const dir=await realpath(await mkdtemp(join(tmpdir(),'asset-camera-rework-')));cleanups.push(()=>removeTestDatabase(dir));const db=createProjectDatabase(join(dir,'projects.sqlite'));cleanups.push(()=>db.close());
 const project=createEmptyVideoProject({id:'p',title:'unit',prompt:'original unit asset request',createdAt:new Date().toISOString(),initialRevisionId:'r'});project.graph.nodes.push({id:'n',title:'scene',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},params:{},inputs:{},approval:'approved',status:'draft',outputAssetIds:[]});await db.save({project,expectedVersion:null});
 const material={color:[1,1,1,1],metallic:0,roughness:1,normalScale:1};
 const models={search:vi.fn(async()=>({words:['unit'],candidates:[{id:'unit',name:'Unit',sourceUrl:'https://polyhaven.com/a/unit'}]})),acquire:vi.fn(async()=>({record:{key:'phm_unit_2k',name:'Unit',authors:['Fixture']},cacheHit:true,decoded:{bounds:{min:[0,0,0],max:[1,1,1]},vertices:3,faces:1,primitives:[{name:'unit',vertices:[[0,0,0],[1,0,0],[0,1,1]],faces:[[0,1,2]],material}]}}))};
 const production={start:vi.fn(),get:vi.fn(),cancel:vi.fn(),verifyPreview:vi.fn(async()=>({ownerTaskId:previous!.id,pngDigest:'0'.repeat(64),planKey:'2'.repeat(64),frame:49}))},runAgent=vi.fn();let previous:CreativeTask|undefined;
 const runtime=createNodeAgentTaskRuntime({directory:join(dir,'outputs'),getProject:db.get,saveProject:db.save,isAgentBusy:()=>false,cancelAsk:()=>{},runAgent});runtime.register(createCreativeTaskAdapter({production:production as never,models:models as never,previous:async()=>previous}));
 const common={projectId:'p',nodeId:'n',request:project.brief.prompt,engine:'pi',model:{provider:'disabled',id:'disabled'},offlineModels:true,authorizedModel:false,approvedPreview:false,assetPolicy:{enabled:true,online:false,resolution:'2k'},policy:{maxToolCalls:12,maxRepairs:1,maxDurationMs:60000}};
 const first=await runtime.start('creative',{...common,baseRevision:'r'});await vi.waitFor(()=>expect(runtime.isBusy()).toBe(false));previous=await runtime.get({projectId:'p',taskId:first.id})as CreativeTask;expect(previous.error).toBeUndefined();
 // Synthetic sample identity is only a unit-test precondition. No real image or
 // render is claimed; real frame evidence is verified independently by Studio.
 const sample={id:'fixture-preview',status:'succeeded',frames:[{frame:49,png:'/api/jarvis/blender-production/p/fixture-preview/preview-0049.png',pngDigest:'0'.repeat(64),cameraKey:'1'.repeat(64)}]};previous.dossier.sample=sample;
 let current=(await db.get('p'))!;const before=structuredClone(current.project.graph.nodes[0].params.modelingPlan)as any;
 if(rejected){const p=structuredClone(current.project);p.graph.nodes[0].params.creativeReview={source:'human',accepted:false,taskId:first.id,sampleId:sample.id,imageDigest:'0'.repeat(64),planKey:'2'.repeat(64),frames:[49]};await db.save({project:p,expectedVersion:current.version});current=(await db.get('p'))!;}
 const note=mode==='range'?'镜头拉近31%':'镜头拉近20%';if(mode==='changed-png')production.verifyPreview.mockRejectedValueOnce(Error('Production preview changed'));if(mode==='wrong-frame'){const p=structuredClone(current.project);p.graph.nodes[0].params.creativeReview={...(p.graph.nodes[0].params.creativeReview as object),frames:[96]};await db.save({project:p,expectedVersion:current.version});current=(await db.get('p'))!;}
 const second=await runtime.start('creative',{...common,baseRevision:current.project.headRevision,previousTaskId:first.id,feedback:{role:'props',mode:'branch',note,frames:[49],objectNames:[]}});await vi.waitFor(()=>expect(runtime.isBusy()).toBe(false));const ended=await runtime.get({projectId:'p',taskId:second.id})as CreativeTask;
 if(mode==='success'){expect(ended.error).toBeUndefined();expect(ended.dossier.reworkRound).toBe(1);const after=(await db.get('p'))!.project.graph.nodes[0].params.modelingPlan as any;expect(after.objects).toEqual(before.objects);expect(after.blender).toEqual(before.blender);expect(after.camera.target).toEqual(before.camera.target);expect(after.camera.position).not.toEqual(before.camera.position);
  previous=ended;previous.dossier.sample=sample;current=(await db.get('p'))!;await expect(runtime.start('creative',{...common,baseRevision:current.project.headRevision,previousTaskId:ended.id,feedback:{role:'props',mode:'branch',note:'镜头拉近20%',frames:[49],objectNames:[]}})).rejects.toThrow('REPAIR_BUDGET');
 }else{expect(ended.error).toBe(mode==='changed-png'?'NODE_AGENT_TASK_PREVIEW_EVIDENCE_CHANGED':mode==='range'?'NODE_AGENT_TASK_MODEL_CAMERA_REWORK_RANGE':'NODE_AGENT_TASK_MODEL_CAMERA_REWORK_REVIEW_REQUIRED');expect((await db.get('p'))!.project.graph).toEqual(current.project.graph);}
 expect(models.search).toHaveBeenCalledTimes(1);expect(models.acquire).toHaveBeenCalledTimes(1);expect(production.start).not.toHaveBeenCalled();expect(runAgent).not.toHaveBeenCalled();
});
