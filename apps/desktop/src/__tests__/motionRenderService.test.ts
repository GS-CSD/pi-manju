import { removeTestDatabase } from "./removeTestDatabase";
import {afterEach,it,expect,vi} from 'vitest';
import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createProjectDatabase} from '../projectDatabase';
import {createMotionRenderService,type MotionWorkerInput} from '../canvas/motion/service';
const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const fn of cleanup.splice(0).reverse())await fn();});
async function setup(run?: (input:MotionWorkerInput)=>Promise<void>){
  const directory=await mkdtemp(path.join(tmpdir(),'motion-host-'));cleanup.push(()=>removeTestDatabase(directory));
  const db=createProjectDatabase(path.join(directory,'projects.sqlite'));cleanup.push(()=>db.close());
  const p=createEmptyVideoProject({id:'project',title:'Motion',prompt:'test',initialRevisionId:'r1',createdAt:'2026-12-11T00:00:00Z'});
  p.graph.nodes.push({id:'scene',title:'Shot',capabilityId:'code.video',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{motionProgram:{version:1,kind:'canvas-motion',title:'Shot',html:'<canvas></canvas><script>window.renderFrame=t=>{};</script>',durationSeconds:1},motionSequence:{id:'s',title:'Motion',count:1,index:0,startSeconds:0,durationSeconds:1}},status:'draft',approval:'required',outputAssetIds:[]});
  await db.save({project:p,expectedVersion:null});
  const options={directory:path.join(directory,'outputs'),script:'unused',getProject:db.get,saveProject:db.save,run:run??fakeWorker};
  return {db,p,options,service:createMotionRenderService(options),request:{projectId:p.id,nodeId:'scene',baseRevision:'r1',requestId:'request'}};
}
async function fakeWorker(input:MotionWorkerInput){
  const bytes=Buffer.from('000000186674797069736f6d0000000069736f6d','hex');
  const meta={frames:24,durationSeconds:1,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  await writeFile(path.join(input.directory,'shot-1.mp4'),bytes);await writeFile(path.join(input.directory,'final.mp4'),bytes);
  await writeFile(path.join(input.directory,'result.json'),JSON.stringify({shots:[{file:'shot-1.mp4',...meta}],final:{file:'final.mp4',...meta}}));
}
async function finished(service:ReturnType<typeof createMotionRenderService>,id:string){
  let task;await vi.waitFor(async()=>{task=await service.get({projectId:'project',taskId:id});expect(task?.status).not.toBe('running');expect(service.isBusy()).toBe(false);});return task! as NonNullable<Awaited<ReturnType<typeof service.get>>>;
}
it('finishes without a browser client, commits real files once and restores history',async()=>{
  const run=vi.fn(fakeWorker),s=await setup(run);const task=await s.service.start(s.request);
  const result=await finished(s.service,task.id);expect(result.status).toBe('succeeded');
  const stored=await s.db.get('project');expect(Object.keys(stored!.project.assetIndex)).toHaveLength(2);expect(stored!.project.timeline.clips).toHaveLength(0);
  const file=stored!.project.assetIndex[result.outputAssetId!];expect(file.uri).toContain('/api/jarvis/studio-media/project/motion_');expect(file.provenance.parentAssetIds).toHaveLength(1);
  const restarted=createMotionRenderService(s.options);expect((await restarted.get({projectId:'project'}))?.status).toBe('succeeded');
  await restarted.start(s.request);expect(run).toHaveBeenCalledTimes(1);expect((await s.db.get('project'))?.version).toBe(stored?.version);
});
it('rejects unsaved revisions, extra fields and a concurrent second task',async()=>{
  let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});const s=await setup(async input=>{await gate;await fakeWorker(input);});
  await expect(s.service.start({...s.request,baseRevision:'old'})).rejects.toThrow();
  await expect(s.service.start({...s.request,path:'/etc/passwd'} as any)).rejects.toThrow();
  const first=await s.service.start(s.request);await expect(s.service.start({...s.request,requestId:'other'})).rejects.toThrow('已有');release();await finished(s.service,first.id);
});
it('does not apply stale source output',async()=>{
  let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});const s=await setup(async input=>{await gate;await fakeWorker(input);});const task=await s.service.start(s.request);
  const current=(await s.db.get('project'))!;current.project.graph.nodes[0].params.motionProgram={...(current.project.graph.nodes[0].params.motionProgram as any),html:'<canvas></canvas><script>window.renderFrame=t=>{}</script>'};current.project.headRevision='changed';await s.db.save({project:current.project,expectedVersion:current.version});release();
  expect((await finished(s.service,task.id)).status).toBe('stale');expect(Object.keys((await s.db.get('project'))!.project.assetIndex)).toHaveLength(0);
});
it('explicit cancellation aborts the worker and persists no output assets',async()=>{
  const s=await setup(input=>new Promise((_resolve,reject)=>input.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true})));const task=await s.service.start(s.request);
  expect((await s.service.cancel({projectId:'project',taskId:task.id}))?.status).toBe('cancelled');expect(Object.keys((await s.db.get('project'))!.project.assetIndex)).toHaveLength(0);
});
it('rejects a corrupted worker result and never marks a missing video as success',async()=>{
  const s=await setup(async input=>{await fakeWorker(input);await writeFile(path.join(input.directory,'final.mp4'),'wrong');});const task=await s.service.start(s.request);
  expect((await finished(s.service,task.id)).status).toBe('failed');expect(Object.keys((await s.db.get('project'))!.project.assetIndex)).toHaveLength(0);
});
it('marks an abandoned persisted run interrupted without replay',async()=>{
  const s=await setup(async()=>{throw Error('interrupted');});const task=await s.service.start(s.request);await finished(s.service,task.id);
  const file=path.join(s.options.directory,'project',task.id,'task.json');const saved=JSON.parse(await readFile(file,'utf8'));saved.status='running';await writeFile(file,JSON.stringify(saved));
  expect((await createMotionRenderService(s.options).get({projectId:'project',taskId:task.id}))?.status).toBe('interrupted');
});

it('recovers a committed output if the host stopped before the final task write',async()=>{
  const s=await setup();const task=await s.service.start(s.request);await finished(s.service,task.id);
  const file=path.join(s.options.directory,'project',task.id,'task.json');const saved=JSON.parse(await readFile(file,'utf8'));saved.status='running';await writeFile(file,JSON.stringify(saved));
  expect((await createMotionRenderService(s.options).get({projectId:'project',taskId:task.id}))?.status).toBe('succeeded');
});

async function threeSetup(run: typeof fakeWorker,testThree?:import('../canvas/scene/threeSmoke').ThreeSmoke) {
  const fixture=await setup(run);
  const stored=(await fixture.db.get('project'))!;
  const node=stored.project.graph.nodes[0];
  node.capabilityId='model.generate';
  node.params={modelingPlan:{version:3,kind:'three-program',title:'Polar',script:'return {scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera()}',durationSeconds:1,fps:24,output:{aspectRatio:'9:16',resolution:'720p'}}};
  stored.project.headRevision='three-r1';
  await fixture.db.save({project:stored.project,expectedVersion:stored.version});
  const root=path.dirname(fixture.options.directory);
  const runtime=path.join(root,'dist/renderer/runtime');
  await mkdir(runtime,{recursive:true});
  await writeFile(path.join(runtime,'three-sandbox.js'),'var THREE={};');
  const service=createMotionRenderService({...fixture.options,testThree,script:path.join(root,'scripts/motion-render-worker.mjs')});
  return {...fixture,service,request:{...fixture.request,baseRevision:'three-r1'}};
}
it('renders a saved Three.js node at its own aspect and publishes a single source-linked video',async()=>{
  const run=vi.fn(fakeWorker),s=await threeSetup(run);
  const task=await s.service.start(s.request);
  const result=await finished(s.service,task.id);
  expect(result.status).toBe('succeeded');
  const input=JSON.parse(await readFile(path.join(run.mock.calls[0][0].directory,'input.json'),'utf8'));
  expect(input).toMatchObject({fps:24,width:720,height:1280,shots:[{durationSeconds:1,startSeconds:0}]});
  expect(input.shots[0].html).toContain('window.renderFrame=draw');
  expect(input.shots[0].html).not.toContain('requestAnimationFrame');
  const project=(await s.db.get('project'))!.project;
  expect(Object.keys(project.assetIndex)).toHaveLength(1);
  expect(project.assetIndex[result.outputAssetId!].provenance.params).toMatchObject({sourceNodeId:'scene',renderEngine:'headless-threejs-ffmpeg',frames:24,sourceHash:task.sourceHash});
  expect(project.graph.nodes[0].params.modelingPlan).toEqual(project.assetIndex[result.outputAssetId!].provenance.params!.modelingPlan);
});
it('does not attach a Three.js export after a mid-render change to the scene goal',async()=>{
  let resume!:()=>void;
  const gate=new Promise<void>(resolve=>{resume=resolve;});
  const s=await threeSetup(async input=>{await gate;await fakeWorker(input);});
  const task=await s.service.start(s.request);
  const stored=(await s.db.get('project'))!;
  stored.project.brief.prompt='New brief';
  stored.project.headRevision='three-r2';
  await s.db.save({project:stored.project,expectedVersion:stored.version});
  resume();
  expect((await finished(s.service,task.id)).status).toBe('stale');
  expect((await s.db.get('project'))!.project.assetIndex).toEqual({});
});

it('blocks encoding before the first frame on a Three.js preflight failure',async()=>{
  const run=vi.fn(fakeWorker);
  const s=await threeSetup(run,async()=>({ok:false,reason:'Mesh 几何体无效',repairable:true}));
  const task=await s.service.start(s.request);
  const result=await finished(s.service,task.id);
  expect(result.status).toBe('failed');
  expect(result.message).toContain('Mesh 几何体无效');
  expect(run).not.toHaveBeenCalled();
  expect((await s.db.get('project'))!.project.assetIndex).toEqual({});
});
