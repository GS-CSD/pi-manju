import {removeTestDatabase} from "./removeTestDatabase";
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, symlink, unlink, mkdir, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptyVideoProject, sceneReviewContextKey, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { createProjectDatabase } from '../projectDatabase';
import { createFullSceneAutomation } from '../canvas/scene/fullSceneAutomation';
import { createFullSceneService } from '../canvas/scene/fullSceneService';
import { createPiStudioAgentService } from '../agent/pi/agentService';
import type { FullSceneAutomationOptions, FullSceneAutomationStart, FullSceneScopedExecution } from '../canvas/scene/fullSceneAutomationTypes';
import type { FullSceneJob, FullSceneMovieJob } from '../canvas/scene/fullSceneTypes';
const cleanup: (()=>Promise<unknown>)[]=[];
afterEach(async()=>{ vi.useRealTimers(); for(const fn of cleanup.splice(0).reverse()) await fn(); });
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const reply = { text:'done',configured:true as const,model:'model',provider:'provider',engine:'pi' as const,toolCalls:0 };
const signal = () => new AbortController().signal;
async function fixture(driver:(execution:FullSceneScopedExecution)=>Promise<void> = async()=>{}) {
  const directory=await realpath(await mkdtemp(join(tmpdir(),'scene-automation-'))); cleanup.push(()=>removeTestDatabase(directory));
  const db=createProjectDatabase(join(directory,'projects.sqlite')); cleanup.push(()=>db.close());
  const project=createEmptyVideoProject({id:'p',title:'scene',prompt:'original brief',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
  const plan={version:2,kind:'blender-program',title:'scene',script:'import bpy\nBROKEN',durationSeconds:1,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
  project.graph.nodes.push({id:'n',title:'scene',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{keep:'unchanged',modelingPlan:plan},status:'draft',approval:'required',outputAssetIds:[]});
  await db.save({project,expectedVersion:null});
  let job:FullSceneJob|undefined, movie:FullSceneMovieJob|undefined;
  const scenes:FullSceneAutomationOptions['scenes']={
    start:vi.fn(async input=>{
      const p=(await db.get('p'))!.project;
      job={id:randomUUID(),projectId:'p',nodeId:'n',baseRevision:p.headRevision,planHash:input.planHash,contextKey:sceneReviewContextKey(p,'n'),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),status:'running'}; return structuredClone(job);
    }),
    get:vi.fn(async()=>{
      if(!job)return undefined;
      const p=(await db.get('p'))!.project; const script=(p.graph.nodes[0].params.modelingPlan as {script:string}).script;
      if(script.includes('BROKEN')) job={...job,status:'failed',error:'FULL_SCENE_PROCESS_FAILED',diagnostic:{stage:'build',exception:'NameError',line:2}};
      else job={...job,status:'succeeded',renderSettings:{inputBlendHash:sha('fixture original blend'),original:{'render.engine':'CYCLES'},engine:'CYCLES',device:'CPU',samples:64,frames:[0,11,23],width:1280,height:720,fps:24,fpsBase:1,frameStart:0,frameEnd:23}};
      return structuredClone(job);
    }),
    capture:vi.fn(async()=>({job:structuredClone(job!),imageDataUrls:Array(3).fill('data:image/jpeg;base64,YWJj')})),
    cancel:vi.fn(async()=>{}),cancelMovie:vi.fn(async()=>{}),
    startMovie:vi.fn(async()=>{movie={status:'running',runId:job!.id,projectId:'p',nodeId:'n',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};return movie;}),
    getMovie:vi.fn(async():Promise<FullSceneMovieJob|undefined>=>movie&&({...movie,status:'succeeded',video:'/api/jarvis/studio-media/p/movie.mp4'}))
  };
  const options:FullSceneAutomationOptions={directory:join(directory,'outputs'),getProject:id=>db.get(id),saveProject:input=>db.save(input),scenes,isAgentBusy:()=>false,cancelAsk:vi.fn(),runAgent:vi.fn(async(input,e)=>{expect(input.imageDataUrls).toBeUndefined();await reserveRound(e,1);await driver(e);return reply;})};
  const input:FullSceneAutomationStart={projectId:'p',nodeId:'n',baseRevision:'r',planHash:sha(sceneReviewPlanKey(plan)),engine:'pi',model:{provider:'provider',id:'model'},confirmedExecution:true,confirmedImageInput:true,confirmedAutoApply:true,renderConstraints:{engine:'CYCLES',samples:64,device:'CPU'},policy:{maxToolCalls:64,maxRepairs:6,maxDurationMs:60_000}};
  const service=createFullSceneAutomation(options);
  cleanup.push(async()=>{const task=await service.get({projectId:'p'}).catch(()=>undefined);if(task?.status==='running')await service.cancel({projectId:'p',nodeId:'n',taskId:task.id});});
  return {directory,db,project,options,scenes,input,service};
}
async function settled(f:Awaited<ReturnType<typeof fixture>>,id:string){for(let i=0;i<400;i++){const t=await f.service.get({projectId:'p',taskId:id});if(t?.status!=='running'&&!f.service.isBusy())return t!;await new Promise(r=>setTimeout(r,5));}throw Error('not settled');}
// Each awaited call models a separate provider request/response round by default.
// Batch tests explicitly share a trusted round rather than forging it in tool args.
const rounds=new WeakMap<FullSceneScopedExecution,number>(), reservedRounds=new WeakMap<FullSceneScopedExecution,Set<number>>();
async function reserveRound(e:FullSceneScopedExecution,round:number){const reserved=reservedRounds.get(e)??new Set<number>();for(let next=reserved.size+1;next<=round;next++){await e.beforeModelRequest(next,signal());reserved.add(next);reservedRounds.set(e,reserved);}}
const call=async(e:FullSceneScopedExecution,name:string,args:Record<string,string>={},round?:number)=>{const modelRound=round??(rounds.get(e)??0)+1;rounds.set(e,modelRound);await reserveRound(e,modelRound);return e.execute(name,args,signal(),{modelRound}) as Promise<any>;};
async function edit(e:FullSceneScopedExecution,oldText:string,newText:string){const s=await call(e,'studio_scene_inspect');return call(e,'studio_scene_edit_source',{planHash:s.planHash,editsJson:JSON.stringify([{oldText,newText}])});}
async function render(e:FullSceneScopedExecution){await call(e,'studio_scene_execute');return call(e,'studio_scene_wait');}
async function ready(e:FullSceneScopedExecution){await edit(e,'BROKEN','FIXED');await render(e);await call(e,'studio_scene_capture');await call(e,'studio_scene_accept',{note:'三帧无待修视觉问题，非全片验收'});}

describe('full scene single-session automation (real SQLite, fake Blender/Agent seams)',()=>{
  it('lets the same Agent inspect and configure actual-source constraints before rendering, without a user default or extra repairs',async()=>{
    const f=await fixture(async e=>{
      const inspected=await call(e,'studio_scene_inspect');
      expect(inspected).toMatchObject({settingsMode:'agent',settingsDecision:{canConfigure:true,cyclesRequiresDevice:true}});
      expect(inspected.renderConstraints).toBeUndefined();expect(inspected.node.params.modelingPlan.script).toContain('BROKEN');
      expect(await call(e,'studio_scene_execute')).toMatchObject({error:'FULL_SCENE_AUTOMATION_SETTINGS_REQUIRED'});expect(f.scenes.start).not.toHaveBeenCalled();
      for(const samples of [37,48])expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'CYCLES',device:'CPU',samples})})).toMatchObject({renderConstraints:{samples}});
      const selected=(await f.service.get({projectId:'p'}))!;
      expect(selected).toMatchObject({settingsMode:'agent',renderConstraints:{engine:'CYCLES',device:'CPU',samples:48},repairs:0,policy:f.input.policy});
      const journal=JSON.parse(await readFile(join(f.directory,'outputs','p','.automation',`${selected.id}.json`),'utf8'));expect(journal.renderConstraints.samples).toBe(48);expect(journal.settingsMode).toBe('agent');
      await ready(e);
      expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'CYCLES',device:'CPU',samples:32})})).toMatchObject({error:'FULL_SCENE_AUTOMATION_SETTINGS_LOCKED'});
      await call(e,'studio_scene_export');await call(e,'studio_scene_wait');await call(e,'studio_scene_complete');
    });
    const {renderConstraints:_constraints,...input}=f.input;
    const task=await f.service.start({...input,settingsMode:'agent'}),done=await settled(f,task.id);
    expect(done).toMatchObject({status:'completed',settingsMode:'agent',renderConstraints:{samples:48},repairs:1});
    expect(await createFullSceneAutomation(f.options).get({projectId:'p',taskId:task.id})).toMatchObject({status:'completed',settingsMode:'agent',renderConstraints:{samples:48}});
    expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('strictly validates Agent selections and cannot change permissions, budgets or explicit-mode constraints',async()=>{
    const f=await fixture(async e=>{
      expect(await call(e,'studio_scene_configure',{renderConstraintsJson:'{}'})).toMatchObject({error:'FULL_SCENE_AUTOMATION_SETTINGS_FIXED'});
      expect((await call(e,'studio_scene_inspect')).renderConstraints).toEqual(f.input.renderConstraints);
    });
    const task=await f.service.start(f.input);expect((await settled(f,task.id)).error).toBe('FULL_SCENE_AUTOMATION_INCOMPLETE');
    const g=await fixture(async e=>{
      expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'CYCLES',samples:23,device:'CPU'})})).toMatchObject({error:'FULL_SCENE_AUTOMATION_INSPECT_REQUIRED'});
      await call(e,'studio_scene_inspect');
      for(const value of [{engine:'CYCLES',samples:23},{engine:'CYCLES',samples:23,device:'CPU',policy:{maxRepairs:6}}])expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify(value)})).toMatchObject({error:'FULL_SCENE_AUTOMATION_INVALID_ARGUMENTS'});
      expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'CYCLES',samples:23,device:'CPU'})})).toMatchObject({renderConstraints:{samples:23}});
      expect((await g.service.get({projectId:'p'}))!).toMatchObject({repairs:0,policy:g.input.policy});expect(g.scenes.start).not.toHaveBeenCalled();
    });
    const {renderConstraints:_constraints,...input}=g.input;const agentTask=await g.service.start({...input,settingsMode:'agent'});expect((await settled(g,agentTask.id)).error).toBe('FULL_SCENE_AUTOMATION_INCOMPLETE');
  });
  it.each([{engine:'CYCLES',device:'CPU',samples:127},{engine:'CYCLES',device:'GPU',samples:128},{engine:'BLENDER_EEVEE',samples:128}])('does not let Agent selection %j lower or replace the trusted baseline',async selected=>{
    const f=await fixture(async e=>{
      expect((await call(e,'studio_scene_inspect')).baseline).toMatchObject({engine:'CYCLES',device:'CPU',samples:128});
      expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify(selected)})).toMatchObject({error:'FULL_SCENE_AUTOMATION_SETTINGS_BASELINE_REQUIRED'});
      expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'CYCLES',device:'CPU',samples:128})})).toMatchObject({renderConstraints:{samples:128}});
    });
    f.scenes.get=vi.fn(async():Promise<FullSceneJob>=>({id:randomUUID(),projectId:'p',nodeId:'n',baseRevision:'r',planHash:f.input.planHash,contextKey:sceneReviewContextKey(f.project,'n'),status:'succeeded',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),renderSettings:{inputBlendHash:sha('fixture original blend'),original:{'render.engine':'CYCLES'},engine:'CYCLES',device:'CPU',samples:128,frames:[0,11,23],width:1280,height:720,fps:24,fpsBase:1,frameStart:0,frameEnd:23}}));
    const {renderConstraints:_constraints,...input}=f.input;const task=await f.service.start({...input,settingsMode:'agent'});expect((await settled(f,task.id)).error).toBe('FULL_SCENE_AUTOMATION_INCOMPLETE');expect(f.scenes.start).not.toHaveBeenCalled();
  });
  it('does not present old host-forced preview settings as an author baseline',async()=>{
    const f=await fixture(async e=>{expect((await call(e,'studio_scene_inspect')).baseline).toBeUndefined();expect(await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'BLENDER_EEVEE',samples:37})})).toMatchObject({renderConstraints:{engine:'BLENDER_EEVEE',samples:37}});});
    f.scenes.get=vi.fn(async():Promise<FullSceneJob>=>({id:randomUUID(),projectId:'p',nodeId:'n',baseRevision:'r',planHash:f.input.planHash,contextKey:sceneReviewContextKey(f.project,'n'),status:'succeeded',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),renderSettings:{engine:'CYCLES',device:'CPU',samples:16,frames:[0,11,23],width:1280,height:720}}));
    const {renderConstraints:_constraints,...input}=f.input;const task=await f.service.start({...input,settingsMode:'agent'});expect((await settled(f,task.id)).renderConstraints).toMatchObject({engine:'BLENDER_EEVEE',samples:37});expect(f.scenes.start).not.toHaveBeenCalled();
  });
  it('still rejects actual source renders below Agent-selected constraints',async()=>{
    const f=await fixture(async e=>{await call(e,'studio_scene_inspect');await call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'CYCLES',device:'CPU',samples:128})});await edit(e,'BROKEN','FIXED');await render(e);});
    const {renderConstraints:_constraints,...input}=f.input;const task=await f.service.start({...input,settingsMode:'agent'});
    expect(await settled(f,task.id)).toMatchObject({status:'needs_attention',error:'FULL_SCENE_AUTOMATION_RENDER_SETTINGS_CHANGED'});
  });
  it('feeds error → exact source repair → visual repair → accepted keyframes → real movie completion in ONE agent run',async()=>{
    const f=await fixture(async e=>{
      const failure=await render(e);expect(failure.diagnostic).toEqual({stage:'build',exception:'NameError',line:2});
      const inspected=await call(e,'studio_scene_inspect');expect(inspected.node.params.modelingPlan.script).toContain('BROKEN');
      await edit(e,'BROKEN','FIXED'); await render(e);
      const images=await call(e,'studio_scene_capture');expect(images.imageDataUrls).toHaveLength(3);
      await edit(e,'FIXED','VISUALLY_FIXED');await render(e);await call(e,'studio_scene_capture');
      await call(e,'studio_scene_accept',{note:'三帧无待修视觉问题'});await call(e,'studio_scene_export');await call(e,'studio_scene_wait');await call(e,'studio_scene_complete');
    });
    const started=await f.service.start(f.input),task=await settled(f,started.id);
    expect(task.status).toBe('completed');expect(task.repairs).toBe(2);expect(task.toolCalls).toBeGreaterThan(15);
    expect(f.options.runAgent).toHaveBeenCalledTimes(1);expect(f.scenes.start).toHaveBeenCalledTimes(3);expect(f.scenes.startMovie).toHaveBeenCalledTimes(1);
    const stored=(await f.db.get('p'))!;expect(stored.version).toBe(3);expect(stored.project.headRevision).toBe(task.currentRevision);
    expect(stored.project.brief).toEqual(f.project.brief);expect(stored.project.graph.nodes[0].params.keep).toBe('unchanged');
    expect((await f.db.listModelingVersions({projectId:'p',nodeId:'n'})).length).toBeGreaterThanOrEqual(3);
    expect(task.message).toContain('不等于全片');expect(task.lastRun?.movie?.video).toBeTruthy();
    const journal=JSON.parse(await readFile(join(f.directory,'outputs','p','.automation',`${task.id}.json`),'utf8'));expect(journal.toolCalls).toBe(task.toolCalls);expect(journal.repairs).toBe(2);
  });
  it('waits for terminal scene diagnostics to settle before deciding whether a real source failure is repairable',async()=>{
    const f=await fixture(async e=>{const failure=await render(e);expect(failure.diagnostic.exception).toBe('NameError');await edit(e,'BROKEN','FIXED');expect((await render(e)).status).toBe('succeeded');});
    const get=f.scenes.get;let failedReads=0,busy=false;f.scenes.isBusy=()=>busy;
    f.scenes.get=async input=>{const job=await get(input);if(job?.status==='failed'&&++failedReads<3){busy=true;const {diagnostic:_late,...incomplete}=job;return incomplete;}busy=false;return job;};
    const task=await f.service.start(f.input),done=await settled(f,task.id);expect(done.error).toBe('FULL_SCENE_AUTOMATION_INCOMPLETE');expect(done.repairs).toBe(1);expect(f.scenes.start).toHaveBeenCalledTimes(2);expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('passes the actual PiStudioAgentService preflight and scoped IPC in one worker, with no initial image field',async()=>{
    const f=await fixture();const workerPath=join(f.directory,'scoped-worker.mjs');
    await writeFile(workerPath,`let data='';for await(const chunk of process.stdin)data+=chunk;const input=JSON.parse(data);
      if(input.imageDataUrls!==undefined || !input.scopedTask)throw Error('bad task input');
      let sequence=0;const pending=new Map();process.on('message',message=>{if(['system_tool_result','scoped_model_request_result'].includes(message.type)){const resolve=pending.get(message.id);pending.delete(message.id);resolve(message.result);}});
      const call=async(name,args={})=>{const round=++sequence;await new Promise(resolve=>{const id='model-'+round;pending.set(id,resolve);process.send({type:'scoped_model_request',id,modelRound:round});});return new Promise(resolve=>{const id='tool-'+round;pending.set(id,resolve);process.send({type:'system_tool',id,name,input:args,modelRound:round});});};
      const source=await call('studio_scene_inspect');
      await call('studio_scene_edit_source',{planHash:source.planHash,editsJson:JSON.stringify([{oldText:'BROKEN',newText:'FIXED'}])});
      await call('studio_scene_execute');await call('studio_scene_wait');const captured=await call('studio_scene_capture');
      if(captured.imageDataUrls?.length!==3)throw Error('missing actual image results');
      await call('studio_scene_accept',{note:'三图已收到，无待修问题'});await call('studio_scene_export');await call('studio_scene_wait');await call('studio_scene_complete');
      process.stdout.write(JSON.stringify({type:'result',engine:input.engine,model:input.model,text:'done',toolCalls:sequence})+'\\n');process.disconnect();`);
    const pi=createPiStudioAgentService({directory:join(f.directory,'agent'),workerPath,sdkPath:'fake-sdk',nodeExecutable:process.execPath,timeoutMs:5000});cleanup.push(async()=>pi.dispose());
    f.options.runAgent=(input,execution)=>pi.ask(input,execution);f.options.cancelAsk=id=>pi.cancel(id);
    const t=await f.service.start(f.input);const task=await settled(f,t.id);expect(task.status).toBe('completed');expect(task.repairs).toBe(1);expect((await f.db.get('p'))!.version).toBe(2);
  });
  it('uses the original FullSceneService diagnostic, filesystem evidence and verified capture with real SQLite repairs',async()=>{
    let captures=0;
    const f=await fixture(async e=>{const failure=await render(e);expect(failure.diagnostic.exception).toBe('NameError');await edit(e,'BROKEN','FIXED');await render(e);const images=await call(e,'studio_scene_capture');expect(images.imageDataUrls).toHaveLength(3);captures++;});
    const service=createFullSceneService({directory:join(f.directory,'outputs'),getProject:async id=>(await f.db.get(id))?.project,execute:async p=>{
      if(p.script.endsWith('build.py')){
        const source=await readFile(join(p.readDirectories[0],'approved.py'),'utf8');
        if(source.includes('BROKEN')){await writeFile(join(p.writeDirectory,'diagnostic.json'),JSON.stringify({exception:'NameError',line:2}));throw Error('FULL_SCENE_PROCESS_FAILED');}
        await writeFile(join(p.writeDirectory,'scene.blend'),'BLENDER-v300-test');return;
      }
      const png=Buffer.alloc(33);Buffer.from('89504e470d0a1a0a','hex').copy(png);png.write('IHDR',12);png.writeUInt32BE(1280,16);png.writeUInt32BE(720,20);
      const jpeg=Buffer.from([255,216,255,192,0,17,8,1,104,5,0,3,1,17,0,2,17,0,3,17,0,255,217]);
      await writeFile(join(p.writeDirectory,'render-settings.json'),JSON.stringify({engine:'CYCLES',device:'CPU',samples:64,frames:[0,11,23],frameStart:0,frameEnd:23,fps:24,fpsBase:1,width:1280,height:720,pairedCameraEvidence:true,inputBlendHash:sha('BLENDER-v300-test')}));
      for(const name of ['start','middle','end']){await writeFile(join(p.writeDirectory,`${name}.png`),png);await writeFile(join(p.writeDirectory,`camera-${name}.png`),png);await writeFile(join(p.writeDirectory,`${name}.jpg`),jpeg);}
      await writeFile(join(p.writeDirectory,'statistics.json'),JSON.stringify({objects:3,meshes:1,lights:1,materials:1,cameras:1}));
    }});
    f.options.scenes=service;const t=await f.service.start(f.input);const done=await settled(f,t.id);
    expect(captures).toBe(1);expect(done.repairs).toBe(1);expect(done.lastRun?.status).toBe('succeeded');expect(JSON.stringify(done)).not.toContain('MUST NOT SEND');expect((await f.db.get('p'))!.version).toBe(2);
  });
  it('requires an explicitly authorized Cycles device before any agent or rendering starts',async()=>{
    const f=await fixture();const {device:_device,...withoutDevice}=f.input.renderConstraints;
    await expect(f.service.start({...f.input,renderConstraints:withoutDevice})).rejects.toThrow('explicitly authorized device');
    expect(f.options.runAgent).not.toHaveBeenCalled();expect(f.scenes.start).not.toHaveBeenCalled();expect(f.service.isBusy()).toBe(false);
  });
  it('does not treat final text as completion, and supports project-wide reconnect',async()=>{
    const f=await fixture();const t=await f.service.start(f.input);expect((await settled(f,t.id)).status).toBe('needs_attention');
    expect((await f.service.get({projectId:'p'}))?.id).toBe(t.id);expect(f.scenes.startMovie).not.toHaveBeenCalled();
  });
  it('reserves the project before its first await',async()=>{
    let release!:()=>void;const gate=new Promise<void>(r=>release=r);const f=await fixture(()=>gate);
    const first=f.service.start(f.input);expect(f.service.isBusy('p')).toBe(true);
    await expect(f.service.start(f.input)).rejects.toThrow('BUSY');const t=await first;
    await f.service.cancel({projectId:'p',nodeId:'n',taskId:t.id});release();expect((await settled(f,t.id)).status).toBe('cancelled');
  });
  it('persists tool reservations before invocation and enforces tool/repair budgets',async()=>{
    const f=await fixture(async e=>{await call(e,'studio_scene_inspect');await call(e,'studio_scene_execute');});f.input.policy.maxToolCalls=1;
    const t=await f.service.start(f.input);const done=await settled(f,t.id);expect(done.error).toContain('TOOL_BUDGET');expect(done.toolCalls).toBe(1);expect(f.scenes.start).not.toHaveBeenCalled();
    const g=await fixture(async e=>{await edit(e,'BROKEN','FIXED');});g.input.policy.maxRepairs=0;
    const u=await g.service.start(g.input);expect((await settled(g,u.id)).error).toContain('REPAIR_BUDGET');expect((await g.db.get('p'))!.version).toBe(1);
  });
  it('rejects unchanged edits, duplicate execution and arbitrary draft changes without applying',async()=>{
    const f=await fixture(async e=>{
      expect((await edit(e,'BROKEN','BROKEN')).error).toContain('NO_CHANGE');
      await render(e);expect((await call(e,'studio_scene_execute')).error).toContain('DUPLICATE');
      const s=await call(e,'studio_scene_inspect');const proposal={baseRevision:s.baseRevision,operations:[{type:'setBrief',sourceRequest:s.sourceRequest,brief:{...s.brief,prompt:'wrong'}},{type:'setNodeParams',nodeId:'other',params:{}}]};
      expect((await call(e,'studio_scene_apply_draft',{proposalJson:JSON.stringify(proposal)})).error).toBeTruthy();
    });const t=await f.service.start(f.input);await settled(f,t.id);expect((await f.db.get('p'))!.version).toBe(1);expect(f.scenes.start).toHaveBeenCalledTimes(1);
  });
  it('stops repeated identical validation errors after three, without more model sessions',async()=>{
    const f=await fixture(async e=>{for(let i=0;i<4;i++)await call(e,'studio_scene_edit_source',{planHash:f.input.planHash,editsJson:JSON.stringify([{oldText:'MISSING',newText:'x'}])});});
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('REPEATED_ERROR');expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('cancellation actively cancels agent/scene/movie and fences late source edits',async()=>{
    let entered!:()=>void,release!:()=>void;const gate=new Promise<void>(r=>release=r),inside=new Promise<void>(r=>entered=r);
    let late:unknown;
    const f=await fixture(async e=>{await render(e);entered();await gate;late=await edit(e,'BROKEN','LATE');});
    const t=await f.service.start(f.input);await inside;
    await f.service.cancel({projectId:'p',nodeId:'n',taskId:t.id});release();await settled(f,t.id);await new Promise(r=>setTimeout(r,20));
    expect(f.options.cancelAsk).toHaveBeenCalledWith(t.id);expect(f.scenes.cancel).toHaveBeenCalled();expect(f.scenes.cancelMovie).toHaveBeenCalled();expect((await f.db.get('p'))!.version).toBe(1);expect(late).toBeUndefined();
  });
  it('detects external DB writes even when headRevision was not changed',async()=>{
    const f=await fixture(async e=>{
      await call(e,'studio_scene_inspect');const stored=(await f.db.get('p'))!;stored.project.title='external';await f.db.save({project:stored.project,expectedVersion:stored.version});await call(e,'studio_scene_execute');
    });const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('STALE');expect(f.scenes.start).not.toHaveBeenCalled();
  });
  it('fences external races at original SQLite CAS without overwriting concurrent edits',async()=>{
    const f=await fixture(async e=>{await edit(e,'BROKEN','FIXED');});
    f.options.saveProject=async input=>{const stored=(await f.db.get('p'))!;stored.project.title='external';await f.db.save({project:stored.project,expectedVersion:stored.version});return f.db.save(input);};
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).status).toBe('needs_attention');const stored=(await f.db.get('p'))!;expect(stored.project.title).toBe('external');expect((stored.project.graph.nodes[0].params.modelingPlan as {script:string}).script).toContain('BROKEN');
  });
  it('rejects capture+accept from one model batch, accepts only a later trusted round, and rejects missing context',async()=>{
    const f=await fixture(async e=>{
      await edit(e,'BROKEN','FIXED');await render(e);
      await call(e,'studio_scene_capture',{},5);
      expect((await call(e,'studio_scene_accept',{note:'same batch cannot have seen image'},5)).error).toContain('REVIEW_ROUND_REQUIRED');
      const unknown=await e.execute('studio_scene_accept',{note:'no context'},signal(),undefined as unknown as {modelRound:number}) as {error:string};expect(unknown.error).toContain('MODEL_ROUND_REQUIRED');
      expect((await call(e,'studio_scene_accept',{note:'next provider response has seen the image'},6)).accepted).toBe(true);
      await call(e,'studio_scene_export');await call(e,'studio_scene_wait');await call(e,'studio_scene_complete');
    });const t=await f.service.start(f.input);expect((await settled(f,t.id)).status).toBe('completed');
  });
  it.each([['AGENT_ENGINE_UNSUPPORTED','ENGINE_UNSUPPORTED'],['PI_MODEL_UNAVAILABLE','MODEL_UNAVAILABLE'],['PI_TIMEOUT','MODEL_TIMEOUT'],['UNKNOWN','FAILED']])('maps safe Agent error %s without exposing a raw message or changing routes',async(agentCode,suffix)=>{
    const f=await fixture();f.options.runAgent=vi.fn(async()=>{throw Object.assign(Error('private endpoint Authorization secret'),{code:agentCode});});
    const t=await f.service.start(f.input),done=await settled(f,t.id);expect(done.error).toBe(`FULL_SCENE_AUTOMATION_${suffix}`);expect(JSON.stringify(done)).not.toContain('private endpoint');expect(f.options.runAgent).toHaveBeenCalledTimes(1);expect(f.scenes.start).not.toHaveBeenCalled();
  });
  it('invalidates visual acceptance if the adapter detects a route substitution at completion',async()=>{
    const f=await fixture(async e=>{await ready(e);await call(e,'studio_scene_export');await call(e,'studio_scene_wait');await call(e,'studio_scene_complete');});const original=f.options.runAgent;
    f.options.runAgent=async(input,execution)=>({...await original(input,execution),model:'substituted'});
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('MODEL_CHANGED');
  });
  it('retains an already committed SQLite CAS when cancellation wins against its gated receipt',async()=>{
    let release!:()=>void,committed!:()=>void;const gate=new Promise<void>(r=>release=r),commit=new Promise<void>(r=>committed=r);
    const f=await fixture(async e=>{await edit(e,'BROKEN','FIXED');await render(e);});const save=f.options.saveProject;
    f.options.saveProject=async input=>{const saved=await save(input);committed();await gate;return saved;};
    const t=await f.service.start(f.input);expect(t.settling).toBe(true);await commit;
    const db=(await f.db.get('p'))!;expect(db.project.headRevision).not.toBe(t.currentRevision);
    const cancelled=await f.service.cancel({projectId:'p',nodeId:'n',taskId:t.id});expect(cancelled?.status).toBe('cancelled');expect(cancelled?.settling).toBe(true);expect(f.service.isBusy('p')).toBe(true);
    release();const done=await settled(f,t.id);expect(done.status).toBe('cancelled');expect(done.settling).toBe(false);expect(done.currentRevision).toBe(db.project.headRevision);expect(done.lastRun).toBeUndefined();expect(f.scenes.start).not.toHaveBeenCalled();expect(done.modelCalls).toBe(2);
    const journal=JSON.parse(await readFile(join(f.directory,'outputs','p','.automation',`${t.id}.json`),'utf8'));expect(journal.currentRevision).toBe(db.project.headRevision);expect(journal.settling).toBe(false);expect(journal.status).toBe('cancelled');
  });
  it('keeps a completed task settling until the single Agent and serialized effects fully finish',async()=>{
    let release!:()=>void,completed!:()=>void;const gate=new Promise<void>(r=>release=r),completion=new Promise<void>(r=>completed=r);
    const f=await fixture(async e=>{await ready(e);await call(e,'studio_scene_export');await call(e,'studio_scene_wait');await call(e,'studio_scene_complete');completed();await gate;});
    const t=await f.service.start(f.input);await completion;const pending=await f.service.get({projectId:'p',taskId:t.id});expect(pending?.status).toBe('completed');expect(pending?.settling).toBe(true);expect(f.service.isBusy('p')).toBe(true);
    release();expect((await settled(f,t.id)).settling).toBe(false);expect(f.service.isBusy('p')).toBe(false);
  });
  it('requires newly captured images after every edit and blocks exporting before acceptance',async()=>{
    const f=await fixture(async e=>{
      await edit(e,'BROKEN','FIXED');await render(e);expect((await call(e,'studio_scene_export')).error).toContain('NOT_ACCEPTED');
      await call(e,'studio_scene_capture');await edit(e,'FIXED','FIXED_AGAIN');await render(e);expect((await call(e,'studio_scene_accept',{note:'pass'})).error).toContain('NOT_REVIEWED');
    });const t=await f.service.start(f.input);await settled(f,t.id);expect(f.scenes.startMovie).not.toHaveBeenCalled();
  });
  it.each(['FULL_SCENE_TIMEOUT','FULL_SCENE_BUDGET','FULL_SCENE_SANDBOX_UNAVAILABLE'])('does not repair %s even with a stale otherwise repairable diagnostic',async error=>{
    const f=await fixture(async e=>{await render(e);});const original=f.scenes.get;
    f.scenes.get=async input=>({...((await original(input))!),status:'failed',error,diagnostic:{stage:'build',exception:'TypeError',line:2}});
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('EXECUTION_STOPPED');expect((await f.db.get('p'))!.version).toBe(1);
  });
  it('stops on infrastructure errors without proposing repair or exposing stderr',async()=>{
    const f=await fixture(async e=>{await render(e);});const original=f.scenes.get;f.scenes.get=vi.fn(async(input):Promise<FullSceneJob>=>({...(await original(input))!,status:'failed',error:'FULL_SCENE_SANDBOX_UNAVAILABLE',diagnostic:{stage:'build',exception:'PermissionError'}}));
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('EXECUTION_STOPPED');expect((await f.db.get('p'))!.version).toBe(1);
  });
  it('rejects a first-success sample downgrade even when the Agent edits before any render',async()=>{
    const f=await fixture(async e=>{await edit(e,'samples=128','samples=1');await render(e);await call(e,'studio_scene_export');});
    const stored=(await f.db.get('p'))!;const plan={...(stored.project.graph.nodes[0].params.modelingPlan as Record<string,unknown>),script:'import bpy\nsamples=128'};stored.project.graph.nodes[0].params.modelingPlan=plan;await f.db.save({project:stored.project,expectedVersion:stored.version});f.input.planHash=sha(sceneReviewPlanKey(plan));f.input.renderConstraints.samples=128;
    const original=f.scenes.get;f.scenes.get=async input=>{const job=await original(input);if(job?.renderSettings)job.renderSettings.samples=1;return job;};
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('RENDER_SETTINGS_CHANGED');expect(f.scenes.start).toHaveBeenCalledTimes(1);expect(f.scenes.startMovie).not.toHaveBeenCalled();
  });
  it.each(['engine','samples','device'] as const)('requires authorized measured %s on every success, before a baseline exists',async field=>{
    const f=await fixture(async e=>{await edit(e,'BROKEN','FIXED');await render(e);});const original=f.scenes.get;
    f.scenes.get=async input=>{const job=await original(input);if(job?.renderSettings){if(field==='engine')job.renderSettings.engine='BLENDER_EEVEE';if(field==='samples')delete job.renderSettings.samples;if(field==='device')job.renderSettings.device='GPU';}return job;};
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('RENDER_SETTINGS_CHANGED');expect(f.scenes.startMovie).not.toHaveBeenCalled();
  });
  it('normalizes the two measured Eevee aliases without changing author settings',async()=>{
    const f=await fixture(async e=>{await edit(e,'BROKEN','FIXED');await render(e);});f.input.renderConstraints={engine:'BLENDER_EEVEE',samples:64};const original=f.scenes.get;
    f.scenes.get=async input=>{const job=await original(input);if(job?.renderSettings){job.renderSettings.engine='BLENDER_EEVEE_NEXT';delete job.renderSettings.device;}return job;};
    const t=await f.service.start(f.input);const done=await settled(f,t.id);expect(done.error).toContain('INCOMPLETE');expect(done.lastRun?.renderSettings?.engine).toBe('BLENDER_EEVEE_NEXT');
  });
  it('uses an already successful current original render as a stronger sampling baseline',async()=>{
    const f=await fixture(async e=>{await edit(e,'samples=128','samples=64');await render(e);});const stored=(await f.db.get('p'))!,plan={...(stored.project.graph.nodes[0].params.modelingPlan as Record<string,unknown>),script:'import bpy\nsamples=128'};stored.project.graph.nodes[0].params.modelingPlan=plan;await f.db.save({project:stored.project,expectedVersion:stored.version});f.input.planHash=sha(sceneReviewPlanKey(plan));
    const original=f.scenes.get;let baseline=true;f.scenes.get=async input=>{const job=await original(input);if(job?.renderSettings)job.renderSettings.samples=baseline?128:64;return job;};
    await f.scenes.start({projectId:'p',nodeId:'n',baseRevision:'r',planHash:f.input.planHash,confirmedExecution:true});
    const run=f.options.runAgent;f.options.runAgent=async(input,e)=>{baseline=false;return run(input,e);};
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('RENDER_SETTINGS_CHANGED');expect(f.scenes.startMovie).not.toHaveBeenCalled();
  });
  it('rejects engine fallback or sample downgrade after the first successful render',async()=>{
    const f=await fixture(async e=>{await edit(e,'BROKEN','FIXED');await render(e);await edit(e,'FIXED','DIFFERENT');await render(e);});
    const original=f.scenes.get;let gets=0;f.scenes.get=async input=>{const job=await original(input);if(job?.renderSettings&&++gets===2)job.renderSettings.samples=1;return job;};
    const t=await f.service.start(f.input);expect((await settled(f,t.id)).error).toContain('RENDER_SETTINGS_CHANGED');expect(f.scenes.startMovie).not.toHaveBeenCalled();
  });
  it('recovers a running journal as paused needs_attention without replaying paid calls',async()=>{
    const f=await fixture();const t=await f.service.start(f.input);await settled(f,t.id);
    const path=join(f.directory,'outputs','p','.automation',`${t.id}.json`);const journal=JSON.parse(await readFile(path,'utf8'));journal.status='running';journal.settling=true;journal.phase='repairing';journal.toolCalls=7;journal.repairs=2;delete journal.modelCalls;delete journal.renderConstraints;await writeFile(path,JSON.stringify(journal));
    const restarted=createFullSceneAutomation(f.options);const recovered=await restarted.get({projectId:'p'});expect(recovered?.status).toBe('needs_attention');expect(recovered?.error).toContain('INTERRUPTED');expect(recovered?.toolCalls).toBe(7);expect(recovered?.modelCalls).toBe(0);expect(recovered?.settling).toBe(false);expect(recovered?.message).toContain('未自动重放');expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('reserves every real model round durably and blocks excess requests without a tool-error continuation',async()=>{
    let permits=1;const f=await fixture(async e=>{await e.beforeModelRequest(2,signal());permits++;const task=(await f.service.get({projectId:'p'}))!;const journal=JSON.parse(await readFile(join(f.directory,'outputs','p','.automation',`${task.id}.json`),'utf8'));expect(journal.modelCalls).toBe(2);await e.beforeModelRequest(3,signal());permits++;});f.input.policy.maxToolCalls=1;f.input.policy.maxModelCalls=2;
    const t=await f.service.start(f.input),done=await settled(f,t.id);expect(done.error).toContain('MODEL_BUDGET');expect(done.modelCalls).toBe(2);expect(done.toolCalls).toBe(0);expect(permits).toBe(2);expect(f.options.cancelAsk).toHaveBeenCalledWith(t.id);
  });
  it('serializes concurrent model reservations and never allows a duplicate round to replay',async()=>{
    let permits=1;const f=await fixture(async e=>{const results=await Promise.allSettled([e.beforeModelRequest(2,signal()).then(()=>permits++),e.beforeModelRequest(2,signal()).then(()=>permits++)]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);});
    const t=await f.service.start(f.input),done=await settled(f,t.id);expect(done.error).toContain('MODEL_ROUND_REPLAY');expect(done.modelCalls).toBe(2);expect(permits).toBe(2);
  });
  it('checks cancellation again after model reservation persistence and never releases a late outbound request',async()=>{
    let permits=1,intercepted=false;const f=await fixture(async e=>{await e.beforeModelRequest(2,signal());permits++;});const original=f.options.getProject;
    f.options.getProject=async id=>{const task=await f.service.get({projectId:'p'});if(!intercepted&&task?.modelCalls===2){intercepted=true;await f.service.cancel({projectId:'p',nodeId:'n',taskId:task.id});}return original(id);};
    const t=await f.service.start(f.input),done=await settled(f,t.id);expect(done.status).toBe('cancelled');expect(done.modelCalls).toBe(2);expect(permits).toBe(1);
  });
  it('does not release an outbound model request when its journal reservation cannot be persisted',async()=>{
    let permits=1,blocked=false,restored!:()=>void,failed!:(error:unknown)=>void;
    const restoration=new Promise<void>((resolve,reject)=>{restored=resolve;failed=reject;});
    const f=await fixture(async e=>{
      try {
        const folder=join(f.directory,'outputs','p','.automation'),backup=folder+'-backup';
        await rename(folder,backup);
        await symlink(f.directory,folder,process.platform==='win32'?'junction':'dir');
        try { await e.beforeModelRequest(2,signal());permits++; }
        catch { blocked=true; }
        finally {
          // The runtime waits for this driver to return before it can finish.
          // Restore after the reservation settles, then check settlement outside the driver.
          await unlink(folder);
          await rename(backup,folder);
          restored();
        }
      } catch(error){failed(error);throw error;}
    });const t=await f.service.start(f.input);await restoration;await settled(f,t.id);expect(blocked).toBe(true);expect(permits).toBe(1);expect(f.options.cancelAsk).toHaveBeenCalledWith(t.id);
  });
  it('requires bounded explicit render authorization on every new start',async()=>{
    const f=await fixture(),{renderConstraints:_constraints,...legacy}=f.input;
    await expect(Reflect.apply(f.service.start,f.service,[legacy])).rejects.toThrow();
    await expect(f.service.start({...f.input,renderConstraints:{engine:'CYCLES',samples:4097}})).rejects.toThrow();
    await expect(f.service.start({...f.input,renderConstraints:{engine:'CYCLES',samples:0}})).rejects.toThrow();expect(f.options.runAgent).not.toHaveBeenCalled();
  });
  it('actively cancels the single agent on total deadline and never replays a late response',async()=>{
    let entered!:()=>void,release!:()=>void;const inside=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r);
    const f=await fixture(async e=>{entered();await gate;await call(e,'studio_scene_execute');});
    vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date']});
    const t=await f.service.start(f.input);await inside;
    await vi.advanceTimersByTimeAsync(60_001);vi.useRealTimers();release();
    const done=await settled(f,t.id);expect(done.status).toBe('needs_attention');expect(f.options.cancelAsk).toHaveBeenCalledWith(t.id);expect(f.scenes.start).not.toHaveBeenCalled();
  });
  it('never completes on a movie failure or exposes private backend exception text',async()=>{
    const f=await fixture(async e=>{await ready(e);await call(e,'studio_scene_export');await call(e,'studio_scene_wait');await call(e,'studio_scene_complete');});
    const original=f.scenes.getMovie;f.scenes.getMovie=async input=>{const m=await original(input);return m&&{...m,status:'failed',error:'private stderr secret-token'};};
    const t=await f.service.start(f.input);const done=await settled(f,t.id);expect(done.status).toBe('needs_attention');expect(done.error).toContain('MOVIE_FAILED');expect(JSON.stringify(done)).not.toContain('secret-token');
  });
  it('writes call and repair reservations to disk before source save and execution',async()=>{
    const f=await fixture(async e=>{await edit(e,'BROKEN','FIXED');await render(e);});let observed=false;
    const save=f.options.saveProject;f.options.saveProject=async input=>{const task=(await f.service.get({projectId:'p'}))!;const journal=JSON.parse(await readFile(join(f.directory,'outputs','p','.automation',`${task.id}.json`),'utf8'));expect(journal.repairs).toBe(1);expect(journal.toolCalls).toBe(2);observed=true;return save(input);};
    const t=await f.service.start(f.input);await settled(f,t.id);expect(observed).toBe(true);
  });
  it('restores completed evidence through original scene/movie reads, not persisted caller URLs',async()=>{
    const f=await fixture(async e=>{await ready(e);await call(e,'studio_scene_export');await call(e,'studio_scene_wait');await call(e,'studio_scene_complete');});
    const t=await f.service.start(f.input);await settled(f,t.id);
    const path=join(f.directory,'outputs','p','.automation',`${t.id}.json`);const journal=JSON.parse(await readFile(path,'utf8'));journal.lastRun.movie.video='https://evil.invalid/private';journal.settling=true;await writeFile(path,JSON.stringify(journal));
    const restarted=createFullSceneAutomation(f.options);const recovered=await restarted.get({projectId:'p'});expect(recovered?.status).toBe('completed');expect(recovered?.settling).toBe(false);expect(recovered?.message).toContain('未自动重放');expect(recovered?.lastRun?.movie?.video).toBe('/api/jarvis/studio-media/p/movie.mp4');expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it.each(['TypeError','KeyError','AttributeError','SyntaxError'])('repairs a real PROCESS_FAILED with safe %s diagnostic in the same session',async exception=>{
    const f=await fixture(async e=>{const failed=await render(e);expect(failed.diagnostic.exception).toBe(exception);await edit(e,'BROKEN','FIXED');await render(e);});const original=f.scenes.get;
    f.scenes.get=async input=>{const job=await original(input);return job?.status==='failed'?{...job,diagnostic:{stage:'build',exception,line:2}}:job;};
    const t=await f.service.start(f.input);const done=await settled(f,t.id);expect(done.repairs).toBe(1);expect((await f.db.get('p'))!.version).toBe(2);expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('rejects symlink journals and invalid policies/identity',async()=>{
    const f=await fixture();await expect(f.service.start({...f.input,policy:{...f.input.policy,maxToolCalls:65}})).rejects.toThrow();
    const folder=join(f.directory,'outputs','p','.automation');await mkdir(folder,{recursive:true});const target=join(f.directory,'private.json');await writeFile(target,'{}');await symlink(target,join(folder,`${randomUUID()}.json`));
    await expect(f.service.get({projectId:'p'})).rejects.toThrow('UNSAFE_PATH');expect(f.options.runAgent).not.toHaveBeenCalled();
  });
});

it('offers bounded repair for removed compositor nodes on the exact failing source line',async()=>{
  let diagnostic:any, hint:string|undefined;
  const f=await fixture(async e=>{
    await edit(e,'BROKEN',"mix=N('CompositorNodeMixRGB')");
    hint=(await call(e,'studio_scene_inspect')).compatibility;
    diagnostic=(await render(e)).diagnostic;
    await edit(e,"mix=N('CompositorNodeMixRGB')",'FIXED');
    await render(e);
  });
  const get=f.scenes.get;
  let first=true;
  f.scenes.get=async input=>{
    const job=await get(input);
    if(first&&job){
      first=false;
      return {...job,status:'failed',error:'FULL_SCENE_PROCESS_FAILED',diagnostic:{stage:'build',exception:'RuntimeError',line:2}};
    }
    return job;
  };
  const task=await settled(f,(await f.service.start(f.input)).id);
  expect(hint).toContain('ShaderNodeMix');
  expect(diagnostic).toMatchObject({stage:'build',line:2,exception:'RuntimeError'});
  expect(f.scenes.start).toHaveBeenCalledTimes(2);
  expect(task.repairs).toBe(2);
});
