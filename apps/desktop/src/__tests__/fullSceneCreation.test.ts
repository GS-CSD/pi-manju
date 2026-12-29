import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, expect, it, vi } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptyVideoProject, sceneReviewContextKey, sceneReviewPlanKey, type JsonValue } from '@jarvis/runtime/videoStudio/browser';
import { createProjectDatabase } from '../projectDatabase';
import { createFullSceneAutomation } from '../canvas/scene/fullSceneAutomation';
import type { FullSceneAutomationOptions, FullSceneAutomationStart, FullSceneScopedExecution } from '../canvas/scene/fullSceneAutomationTypes';
import type { FullSceneJob, FullSceneMovieJob } from '../canvas/scene/fullSceneTypes';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { vi.useRealTimers(); for (const close of cleanup.splice(0).reverse()) await close(); });
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const program = { version: 2, kind: 'blender-program', title: 'Agent-created truck', script: 'import bpy\nTRUCK_SMALL', durationSeconds: 1, fps: 24, output: { aspectRatio: '16:9', resolution: '720p' } };
async function fixture(driver: (execution: FullSceneScopedExecution) => Promise<void>) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'blank-scene-')));
  cleanup.push(() => removeTestDatabase(directory));
  const db = createProjectDatabase(join(directory, 'projects.sqlite')); cleanup.push(() => db.close());
  const project = createEmptyVideoProject({ id: 'p', title: 'Original', prompt: 'A truck driving from the frozen surface to space', initialRevisionId: 'r', createdAt: '2026-01-01T00:00:00Z' });
  project.brief.durationSeconds = 1; project.renderSettings = { width: 1280, height: 720, fps: 24, format: 'mp4' };
  project.graph.nodes.push({ id: 'n', title: 'Driving scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { sourceRequest: project.brief.prompt, keep: 'unchanged' }, status: 'draft', approval: 'required', outputAssetIds: [] });
  await db.save({ project, expectedVersion: null });
  let job: FullSceneJob | undefined, movie: FullSceneMovieJob | undefined;
  const scenes: FullSceneAutomationOptions['scenes'] = {
    start: vi.fn(async input => {
      const p = (await db.get('p'))!.project;
      job = { id: randomUUID(), projectId: 'p', nodeId: 'n', baseRevision: p.headRevision, planHash: input.planHash, contextKey: sceneReviewContextKey(p, 'n'), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), status: 'running' };
      return structuredClone(job);
    }),
    get: vi.fn(async () => {
      if (!job) return undefined;
      job = { ...job, status: 'succeeded', renderSettings: { engine: 'BLENDER_EEVEE', samples: 64, frames: [1, 12, 24], width: 1280, height: 720, fps: 24, fpsBase: 1, frameStart: 1, frameEnd: 24 } };
      return structuredClone(job);
    }),
    capture: vi.fn(async () => ({ job: structuredClone(job!), imageDataUrls: Array(3).fill('data:image/jpeg;base64,YWJj') })),
    cancel: vi.fn(async () => {}), cancelMovie: vi.fn(async () => {}),
    startMovie: vi.fn(async () => { movie = { status: 'running', runId: job!.id, projectId: 'p', nodeId: 'n', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; return structuredClone(movie); }),
    getMovie: vi.fn(async () => movie && ({ ...movie, status: 'succeeded' as const, video: '/api/jarvis/studio-media/p/movie.mp4' }))
  };
  let round = 0;
  const call = async (e: FullSceneScopedExecution, name: string, args: Record<string, string> = {}) => {
    const signal = new AbortController().signal; await e.beforeModelRequest(++round, signal);
    return e.execute(name, args, signal, { modelRound: round }) as Promise<any>;
  };
  const options: FullSceneAutomationOptions = { directory: join(directory, 'outputs'), getProject: id => db.get(id), saveProject: input => db.save(input), scenes, isAgentBusy: () => false, cancelAsk: vi.fn(), runAgent: vi.fn(async (_input, execution) => { await driver(execution); return { text: 'done', configured: true as const, model: 'model', provider: 'provider', engine: 'pi' as const, toolCalls: round }; }) };
  const service = createFullSceneAutomation(options);
  cleanup.push(async () => { const task = await service.get({ projectId: 'p' }); if (task?.status === 'running' || task?.settling) await service.cancel({ projectId: 'p', nodeId: 'n', taskId: task.id }); });
  const input: FullSceneAutomationStart = { creationMode: 'blank', settingsMode: 'agent', projectId: 'p', nodeId: 'n', baseRevision: 'r', engine: 'pi', model: { provider: 'provider', id: 'model' }, confirmedExecution: true, confirmedImageInput: true, confirmedAutoApply: true, policy: { maxToolCalls: 32, maxRepairs: 3, maxDurationMs: 60_000 } };
  async function settled(id: string) {
    for (let i = 0; i < 400; i++) { const task = await service.get({ projectId: 'p', taskId: id }); if (task?.status !== 'running' && !service.isBusy()) return task!; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw Error('not settled');
  }
  return { db, project, scenes, options, service, input, call, settled };
}

it('creates the first full program from a truly blank node, then reviews and revises it in the SAME Agent session', async () => {
  const f = await fixture(async e => {
    const initial = await f.call(e, 'studio_scene_inspect');
    expect(initial).toMatchObject({ creationMode: 'blank', programCreated: false, goal: f.project.brief.prompt, creationContract: { fps: 24, durationSeconds: 1, output: { aspectRatio: '16:9', resolution: '720p' } } });
    expect(initial.planHash).toBeUndefined(); expect(initial.node.params.modelingPlan).toBeUndefined();
    expect(f.scenes.get).not.toHaveBeenCalled();
    const created = await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) });
    expect(created.planHash).toBe(sha(sceneReviewPlanKey(program)));
    expect((await f.service.get({ projectId: 'p' }))?.repairs).toBe(0);
    await f.call(e, 'studio_scene_configure', { renderConstraintsJson: JSON.stringify({ engine: 'BLENDER_EEVEE', samples: 64 }) });
    await f.call(e, 'studio_scene_execute'); await f.call(e, 'studio_scene_wait'); await f.call(e, 'studio_scene_capture');
    const revised = await f.call(e, 'studio_scene_edit_source', { planHash: created.planHash, editsJson: JSON.stringify([{ oldText: 'TRUCK_SMALL', newText: 'TRUCK_LARGE' }]) });
    expect(revised.planHash).not.toBe(created.planHash);
    await f.call(e, 'studio_scene_execute'); await f.call(e, 'studio_scene_wait'); await f.call(e, 'studio_scene_capture');
    await f.call(e, 'studio_scene_accept', { note: 'Three images reviewed after changing the vehicle proportions; not full-motion review.' });
    await f.call(e, 'studio_scene_export'); await f.call(e, 'studio_scene_wait'); await f.call(e, 'studio_scene_complete');
  });
  const started = await f.service.start(f.input); expect(started.phase).toBe('creating');
  const done = await f.settled(started.id);
  expect(done).toMatchObject({ status: 'completed', creationMode: 'blank', programCreated: true, repairs: 1 });
  expect(f.options.runAgent).toHaveBeenCalledTimes(1); expect(f.scenes.start).toHaveBeenCalledTimes(2);
  const stored = (await f.db.get('p'))!; expect(stored.version).toBe(3);
  expect(stored.project.brief).toEqual(f.project.brief); expect(stored.project.graph.nodes[0].params.keep).toBe('unchanged');
  expect((stored.project.graph.nodes[0].params.modelingPlan as { script: string }).script).toBe('import bpy\nTRUCK_LARGE');
  expect((await f.db.listModelingVersions({ projectId: 'p', nodeId: 'n' })).length).toBeGreaterThanOrEqual(2);
});

it('writes a first program with zero repair allowance, but cannot use creation to bypass later repair limits', async () => {
  const f = await fixture(async e => {
    expect(await f.call(e, 'studio_scene_configure', { renderConstraintsJson: JSON.stringify({ engine: 'BLENDER_EEVEE', samples: 64 }) })).toMatchObject({ error: 'FULL_SCENE_AUTOMATION_PROGRAM_REQUIRED' });
    expect(await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) })).toMatchObject({ error: 'FULL_SCENE_AUTOMATION_INSPECT_REQUIRED' });
    await f.call(e, 'studio_scene_inspect');
    const created = await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) });
    expect(created.planHash).toBeTruthy();
    expect(await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify({ ...program, script: 'NEW_SOURCE' }) })).toMatchObject({ error: 'FULL_SCENE_AUTOMATION_PROGRAM_ALREADY_CREATED' });
    await f.call(e, 'studio_scene_edit_source', { planHash: created.planHash, editsJson: JSON.stringify([{ oldText: 'TRUCK_SMALL', newText: 'TRUCK_LARGE' }]) });
  });
  f.input.policy.maxRepairs = 0;
  const done = await f.settled((await f.service.start(f.input)).id);
  expect(done).toMatchObject({ error: 'FULL_SCENE_AUTOMATION_REPAIR_BUDGET', repairs: 0, programCreated: true });
  expect((await f.db.get('p'))!.version).toBe(2); expect(f.scenes.start).not.toHaveBeenCalled();
});

const nonBlankPlans: JsonValue[] = [null, {}, { version: 1, objects: [] }, program];
it.each(nonBlankPlans)('does not treat existing or damaged source %j as a blank scene', async modelingPlan => {
  const f = await fixture(async () => { throw Error('must not call model'); });
  const stored = (await f.db.get('p'))!; stored.project.graph.nodes[0].params.modelingPlan = modelingPlan;
  await f.db.save({ project: stored.project, expectedVersion: stored.version });
  await expect(f.service.start(f.input)).rejects.toThrow('FULL_SCENE_AUTOMATION_BLANK_REQUIRED');
  expect(f.options.runAgent).not.toHaveBeenCalled(); expect(f.scenes.start).not.toHaveBeenCalled(); expect(f.service.isBusy()).toBe(false);
});

it('keeps declared output and duration fixed while letting the same Agent correct an invalid first submission', async () => {
  const f = await fixture(async e => {
    await f.call(e, 'studio_scene_inspect');
    for (const changed of [{ ...program, durationSeconds: 2 }, { ...program, output: { ...program.output, resolution: '1080p' } }]) {
      expect(await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(changed) })).toMatchObject({ error: 'FULL_SCENE_AUTOMATION_OUTPUT_CHANGED' });
      expect((await f.db.get('p'))!.version).toBe(1);
    }
    const result = await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) }); expect(result.planHash).toBeTruthy();
  });
  const done = await f.settled((await f.service.start(f.input)).id);
  expect(done).toMatchObject({ programCreated: true, repairs: 0 }); expect((await f.db.get('p'))!.version).toBe(2);
  expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  const restored = await createFullSceneAutomation(f.options).get({ projectId: 'p', taskId: done.id });
  expect(restored).toMatchObject({ creationMode: 'blank', programCreated: true, currentRevision: done.currentRevision });
  expect(f.options.runAgent).toHaveBeenCalledTimes(1);
});

it('requires a real user goal before starting a blank creation model session', async () => {
  const f = await fixture(async () => { throw Error('must not call model'); });
  const stored = (await f.db.get('p'))!; stored.project.graph.nodes[0].params.sourceRequest = '   ';
  await f.db.save({ project: stored.project, expectedVersion: stored.version });
  await expect(f.service.start(f.input)).rejects.toThrow('FULL_SCENE_AUTOMATION_GOAL_REQUIRED');
  expect(f.options.runAgent).not.toHaveBeenCalled(); expect(f.scenes.start).not.toHaveBeenCalled();
});

it('rejects unsupported project delivery settings before any model request or source write', async () => {
  const f = await fixture(async () => { throw Error('must not call model'); });
  const stored = (await f.db.get('p'))!; stored.project.renderSettings.fps = 60;
  await f.db.save({ project: stored.project, expectedVersion: stored.version });
  await expect(f.service.start(f.input)).rejects.toThrow('FULL_SCENE_AUTOMATION_OUTPUT_UNSUPPORTED');
  expect(f.options.runAgent).not.toHaveBeenCalled(); expect((await f.db.get('p'))!.project.graph.nodes[0].params.modelingPlan).toBeUndefined();
});

it('records a committed initial program when cancellation races its original SQLite CAS receipt', async () => {
  let committed!: () => void, release!: () => void;
  const accepted = new Promise<void>(resolve => committed = resolve), gate = new Promise<void>(resolve => release = resolve);
  const f = await fixture(async e => { await f.call(e, 'studio_scene_inspect'); await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) }); });
  f.options.saveProject = async input => { const saved = await f.db.save(input); committed(); await gate; return saved; };
  const task = await f.service.start(f.input); await accepted;
  await f.service.cancel({ projectId: 'p', nodeId: 'n', taskId: task.id }); release();
  const done = await f.settled(task.id), stored = (await f.db.get('p'))!;
  expect(done).toMatchObject({ status: 'cancelled', programCreated: true, repairs: 0, currentRevision: stored.project.headRevision });
  expect(stored.project.graph.nodes[0].params.modelingPlan).toEqual(program); expect(f.scenes.start).not.toHaveBeenCalled();
});

it('keeps a render wait inside one tool beyond 50 seconds instead of consuming another model round', async () => {
  // Advance only the clock, not timers: simulate a long first service read
  // without spending a real minute or replacing the task's cancellation timer.
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-08T00:00:00Z'));
  const began = Date.now(); let reads = 0;
  const f = await fixture(async e => {
    await f.call(e, 'studio_scene_inspect'); await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) });
    await f.call(e, 'studio_scene_configure', { renderConstraintsJson: JSON.stringify({ engine: 'BLENDER_EEVEE', samples: 64 }) });
    await f.call(e, 'studio_scene_execute');
    expect(await f.call(e, 'studio_scene_wait')).toMatchObject({ status: 'succeeded' });
  });
  const get = f.scenes.get;
  f.scenes.get = vi.fn(async (t): Promise<FullSceneJob | undefined> => {
    const job = await get(t); reads++;
    if (reads === 1) { vi.setSystemTime(began + 50_100); return { ...job!, status: 'running' }; }
    vi.setSystemTime(began + 55_000); return job;
  });
  const done = await f.settled((await f.service.start(f.input)).id);
  expect(done.modelCalls).toBe(5); expect(done.toolCalls).toBe(5);
  expect(f.options.runAgent).toHaveBeenCalledTimes(1); expect(reads).toBeGreaterThanOrEqual(2);
  expect(done.error).toBe('FULL_SCENE_AUTOMATION_INCOMPLETE');
});

it('refreshes the task movie fact after an incomplete Agent session cancels the actual export', async () => {
  const f = await fixture(async e => {
    await f.call(e, 'studio_scene_inspect'); await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) });
    await f.call(e, 'studio_scene_configure', { renderConstraintsJson: JSON.stringify({ engine: 'BLENDER_EEVEE', samples: 64 }) });
    await f.call(e, 'studio_scene_execute'); await f.call(e, 'studio_scene_wait'); await f.call(e, 'studio_scene_capture');
    await f.call(e, 'studio_scene_accept', { note: 'Actual images received in a previous model round' }); await f.call(e, 'studio_scene_export');
    // Final text while the movie is running is NOT completion.
  });
  let cancelled = false;
  f.scenes.cancelMovie = vi.fn(async () => { cancelled = true; });
  f.scenes.getMovie = vi.fn(async (t): Promise<FullSceneMovieJob> => ({ projectId: t.projectId, nodeId: t.nodeId, runId: t.runId, status: cancelled ? 'cancelled' : 'running', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
  const done = await f.settled((await f.service.start(f.input)).id);
  expect(done).toMatchObject({ status: 'needs_attention', error: 'FULL_SCENE_AUTOMATION_INCOMPLETE', lastRun: { movie: { status: 'cancelled' } } });
  expect(done.lastRun?.movie?.video).toBeUndefined();
  const restored = await createFullSceneAutomation(f.options).get({ projectId: 'p', taskId: done.id });
  expect(restored?.lastRun?.movie?.status).toBe('cancelled');
});

it('keeps cancellation settling until the original Blender process drains, not merely until its cancellation receipt', async () => {
  let entered!: () => void, releaseNative!: () => void, processBusy = false;
  const inside = new Promise<void>(resolve => entered = resolve), nativeGate = new Promise<void>(resolve => releaseNative = resolve);
  const f = await fixture(async e => {
    await f.call(e, 'studio_scene_inspect'); await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) });
    await f.call(e, 'studio_scene_configure', { renderConstraintsJson: JSON.stringify({ engine: 'BLENDER_EEVEE', samples: 64 }) });
    await f.call(e, 'studio_scene_execute'); entered(); await nativeGate;
  });
  const start = f.scenes.start; f.scenes.start = async input => { processBusy = true; return start(input); }; f.scenes.isBusy = () => processBusy;
  const task = await f.service.start(f.input); await inside;
  const cancelling = f.service.cancel({ projectId: 'p', nodeId: 'n', taskId: task.id });
  try {
    await vi.waitFor(async () => expect(await f.service.get({ projectId: 'p', taskId: task.id })).toMatchObject({ status: 'cancelled' }));
    releaseNative();
    await new Promise(resolve => setTimeout(resolve, 70));
    expect(await f.service.get({ projectId: 'p', taskId: task.id })).toMatchObject({ status: 'cancelled', settling: true });
    expect(f.service.isBusy()).toBe(true);
  } finally { processBusy = false; releaseNative(); await cancelling; }
  expect(await f.settled(task.id)).toMatchObject({ status: 'cancelled', settling: false });
});

it('does not overwrite a concurrent project edit when the first program CAS loses', async () => {
  const f = await fixture(async e => { await f.call(e, 'studio_scene_inspect'); await f.call(e, 'studio_scene_create_program', { programJson: JSON.stringify(program) }); });
  f.options.saveProject = async input => { const stored = (await f.db.get('p'))!; stored.project.title = 'Concurrent title'; await f.db.save({ project: stored.project, expectedVersion: stored.version }); return f.db.save(input); };
  const done = await f.settled((await f.service.start(f.input)).id), stored = (await f.db.get('p'))!;
  expect(done).toMatchObject({ status: 'needs_attention', programCreated: false, repairs: 0 });
  expect(stored.project.title).toBe('Concurrent title'); expect(stored.project.graph.nodes[0].params.modelingPlan).toBeUndefined();
  expect(f.options.runAgent).toHaveBeenCalledTimes(1); expect(f.scenes.start).not.toHaveBeenCalled();
});

it.each(['slot','new','stale','changed-route','unverified'] as const)('authorizes one full render and binds only verified MP4 output: %s',async mode=>{
  const f=await fixture(async e=>{
    await f.call(e,'studio_scene_inspect');
    await f.call(e,'studio_scene_create_program',{programJson:JSON.stringify(program)});
    await f.call(e,'studio_scene_configure',{renderConstraintsJson:JSON.stringify({engine:'BLENDER_EEVEE',samples:64})});
    await f.call(e,'studio_scene_execute');await f.call(e,'studio_scene_wait');await f.call(e,'studio_scene_capture');
    await f.call(e,'studio_scene_accept',{note:'All three sample images reviewed.'});
    await f.call(e,'studio_scene_export');await f.call(e,'studio_scene_wait');await f.call(e,'studio_scene_complete');
    await e.beforeModelRequest(11,new AbortController().signal);
    if(mode==='stale'){
      const stored=(await f.db.get('p'))!;
      stored.project.headRevision='other';stored.project.title='other';
      await f.db.save({project:stored.project,expectedVersion:stored.version});
    }
    if(mode==='changed-route')throw Object.assign(Error('wrong route'),{code:'AGENT_ROUTE_MISMATCH'});
  });
  const slot={id:'film',title:'待回填 · Blender 实渲视频',capabilityId:'asset.import',capabilityVersion:'1',position:{x:600,y:20},inputs:{},params:{},status:'draft' as const,approval:'required' as const,outputAssetIds:[]};
  if(mode==='slot'){
    f.project.graph.nodes.push(slot,{...slot,id:'sound',title:'待导入 · 立体声混音'},{...slot,id:'edit',capabilityId:'timeline.compose',title:'剪辑'});
    f.project.graph.edges.push({id:'original',sourceNodeId:'film',sourcePortId:'asset',targetNodeId:'edit',targetPortId:'media'});
    await f.db.save({project:f.project,expectedVersion:1});
  }
  const get=f.scenes.get, getMovie=f.scenes.getMovie;
  f.scenes.get=async input=>{
    const job=await get(input);if(job?.renderSettings)job.renderSettings.inputBlendHash='a'.repeat(64);return job;
  };
  f.scenes.getMovie=async input=>{
    const m=await getMovie(input);
    if(m){
      m.video=`/api/jarvis/studio-media/p/${input.runId}/scene.mp4`;
      if(mode!=='unverified')m.evidence={inputBlendHash:'a'.repeat(64),width:1280,height:720,sha256:'b'.repeat(64),frames:24,fps:24,durationSeconds:1,bytes:1024};
    }
    return m;
  };
  const task=await f.service.start({...f.input,publishToCanvas:true});
  const done=await f.settled(task.id);
  const {project}= (await f.db.get('p'))!;
  expect(f.scenes.startMovie).toHaveBeenCalledOnce();
  if(mode!=='slot' && mode!=='new'){
    expect(done.status).toBe('needs_attention');
    expect(Object.keys(project.assetIndex)).toHaveLength(0);
    return;
  }
  expect(done,done.error).toMatchObject({status:'completed',currentRevision:project.headRevision});
  expect(project.assetIndex[done.outputAssetId!]).toMatchObject({kind:'video',durationSeconds:1,checksum:'b'.repeat(64)});
  expect(project.graph.nodes.find(n=>n.id===done.outputNodeId)?.outputAssetIds).toEqual([done.outputAssetId]);
  if(mode==='slot'){
    expect(done.outputNodeId).toBe('film');
    expect(project.graph.edges).toEqual(f.project.graph.edges);
    expect(project.graph.nodes.find(n=>n.id==='sound')?.outputAssetIds).toEqual([]);
  }
  expect(await createFullSceneAutomation(f.options).get({projectId:'p',taskId:task.id})).toMatchObject({status:'completed',outputAssetId:done.outputAssetId});
  expect(f.options.runAgent).toHaveBeenCalledOnce();
});

it('binds the actual board reference IDs before launch and forwards pixels separately from the scene journal',async()=>{
  let inspected=false;
  const f=await fixture(async e=>{
    const result=await f.call(e,'studio_scene_inspect');
    expect(result.storyboard).toContain('第 1 镜');
    expect(result.storyboard).toContain('驾驶室');inspected=true;
  });
  const {formatShotTable,modelFrameParams}=await import('@jarvis/runtime/videoStudio/browser');
  const row={duration:1,motion:'跟拍',description:'驾驶室',source:''};
  const board={...f.project.graph.nodes[0],id:'board',capabilityId:'storyboard.plan',params:{prompt:formatShotTable({shared:'',rows:[row]})}};
  f.project.graph.nodes.push(board);
  f.project.graph.edges.push({id:'wire',sourceNodeId:'board',sourcePortId:'storyboard',targetNodeId:'n',targetPortId:'storyboard'});
  f.project.assetIndex.frame={id:'frame',kind:'image',name:'ref',uri:'/api/jarvis/studio-image/p/reference_images/frame.jpg',createdAt:f.project.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
  await f.db.save({project:f.project,expectedVersion:1});
  await expect(f.service.start(f.input)).rejects.toThrow('FRAMES_REQUIRED');
  expect(f.options.runAgent).not.toHaveBeenCalled();
  Object.assign(board.params,modelFrameParams(board,row,1,'','frame'));
  await f.db.save({project:f.project,expectedVersion:2});
  await expect(f.service.start(f.input)).rejects.toThrow('REFERENCE_CHANGED');
  const images=['data:image/jpeg;base64,/9j/2Q=='];
  await expect(f.service.start({...f.input,storyboardImages:{images,assetIds:['other']}})).rejects.toThrow('REFERENCE_CHANGED');
  expect(f.options.runAgent).not.toHaveBeenCalled();
  const task=await f.service.start({...f.input,storyboardImages:{images,assetIds:['frame']}});
  await f.settled(task.id);
  expect(f.options.runAgent).toHaveBeenCalledWith(expect.objectContaining({imageDataUrls:images}),expect.anything());
  expect(inspected).toBe(true);
  const journal=await import('node:fs/promises').then(fs=>fs.readFile(join(f.options.directory,'p','.automation',task.id+'.json'),'utf8'));
  expect(journal).not.toContain('data:image');
});
