import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile, readFile, symlink, lstat, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptyVideoProject, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { createFullSceneService } from '../canvas/scene/fullSceneService';
import type { FullSceneProcess } from '../canvas/scene/fullSceneSandbox';
const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });
async function fixture(execute?: (p: FullSceneProcess) => Promise<void>) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'full-scene-'))); dirs.push(directory);
  const project = createEmptyVideoProject({ id: 'p', title: 'p', prompt: 'goal', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' });
  const plan = { version: 2, kind: 'blender-program', title: 'scene', script: 'import bpy', durationSeconds: 1, fps: 24, output: { aspectRatio: '16:9', resolution: '720p' } };
  project.graph.nodes.push({ id: 'n', title: 'scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: plan }, status: 'draft', approval: 'required', outputAssetIds: [] });
  const cancelReview = vi.fn();
  const service = createFullSceneService({ directory, getProject: async id => id === project.id ? project : undefined, execute, cancelReview });
  const input = { projectId: 'p', nodeId: 'n', baseRevision: 'r', planHash: createHash('sha256').update(sceneReviewPlanKey(plan)).digest('hex'), confirmedExecution: true as const };
  return { directory, project, plan, service, input, cancelReview };
}
async function settled(service: ReturnType<typeof createFullSceneService>, runId: string) {
  for (let i = 0; i < 200; i++) { const j = await service.get({ projectId: 'p', nodeId: 'n', runId }); if (j.status !== 'running' && !service.isBusy()) return j; await new Promise(r => setTimeout(r, 5)); }
  throw Error('did not settle');
}
function png(w: number, h: number) { const b = Buffer.alloc(33); Buffer.from('89504e470d0a1a0a', 'hex').copy(b); b.write('IHDR', 12); b.writeUInt32BE(w,16); b.writeUInt32BE(h,20); return b; }
function jpg() { return Buffer.from([255,216,255,192,0,17,8,1,104,5,0,3,1,17,0,2,17,0,3,17,0,255,217]); }
async function fakeExecute(p: FullSceneProcess) {
  if (p.script.endsWith('build.py')) await writeFile(join(p.writeDirectory,'scene.blend'), 'BLENDER-v300-test');
  else { await writeFile(join(p.writeDirectory,'render-settings.json'),JSON.stringify({engine:'CYCLES',device:'CPU',samples:64,denoise:false,frames:[1,12,24],frameStart:1,frameEnd:24,fps:24,fpsBase:1,width:1280,height:720,pairedCameraEvidence:true,inputBlendHash:createHash('sha256').update('BLENDER-v300-test').digest('hex')})); for (const n of ['start','middle','end']) { await writeFile(join(p.writeDirectory,n+'.png'),png(1280,720)); await writeFile(join(p.writeDirectory,'camera-'+n+'.png'),png(1280,720)); await writeFile(join(p.writeDirectory,n+'.jpg'),jpg()); } await writeFile(join(p.writeDirectory,'statistics.json'), JSON.stringify({ objects:3, meshes:1, lights:1, materials:1, cameras:1 })); }
}
const reviewInput = (runId: string) => ({ projectId:'p', nodeId:'n', runId, requestId:'review-1', engine:'pi' as const, model:{ provider:'p', id:'m' }, confirmedImageInput:true as const });
describe('full scene host lifecycle', () => {
  it('persists only allowlisted review error codes, never private exception text', async () => {
    const f=await fixture(fakeExecute), j=await settled(f.service,(await f.service.start(f.input)).id);
    for(const code of ['PI_REPLY_INVALID','CODEX_PROVIDER_ERROR']) {
      await expect(f.service.review({...reviewInput(j.id),requestId:code},async()=>{throw Object.assign(new Error('SECRET stderr'),{code});})).rejects.toThrow(code);
      const result=await f.service.get({projectId:'p',nodeId:'n',runId:j.id});
      expect(result.review?.errorCode).toBe(code); expect(JSON.stringify(result)).not.toContain('SECRET');
    }
  });
  it('rejects settings/plan mismatches rather than rewriting width, fps or duration', async () => {
    for(const change of [{width:640},{fps:30},{frameEnd:25}]) {
      const f=await fixture(async p=>{
        await fakeExecute(p);
        if(p.script.endsWith('render.py')) {
          const file=join(p.writeDirectory,'render-settings.json');
          await writeFile(file,JSON.stringify({...JSON.parse(await readFile(file,'utf8')),...change}));
        }
      });
      const result=await settled(f.service,(await f.service.start(f.input)).id);
      expect(result.status).toBe('failed'); expect(result.error).toBe('FULL_SCENE_SETTINGS_MISMATCH'); expect(result.files).toBeUndefined();
      expect(result.renderSettings).toMatchObject(change);
    }
  });
  it('drops unapproved error codes and reads legacy CPU-preview manifests', async () => {
    const f=await fixture(fakeExecute),j=await settled(f.service,(await f.service.start(f.input)).id);
    await expect(f.service.review(reviewInput(j.id),async()=>{throw Object.assign(new Error('SECRET'),{code:'CODEX_SECRET_arbitrary'});})).rejects.toThrow('FULL_SCENE_FAILED');
    const manifest=join(f.directory,'p',j.id,'manifest.json'),record=JSON.parse(await readFile(manifest,'utf8'));
    expect(record.job.review.errorCode).toBe('FULL_SCENE_FAILED'); expect(JSON.stringify(record)).not.toContain('SECRET');
    const legacy={engine:'CYCLES',device:'CPU',samples:16,denoise:true,frames:[0,11,23],width:1280,height:720,pairedCameraEvidence:true};
    record.hostRender=legacy;record.job.renderSettings=legacy;delete record.job.review.errorCode;await writeFile(manifest,JSON.stringify(record));
    const restored=await createFullSceneService({directory:f.directory,getProject:()=>f.project}).get({projectId:'p',nodeId:'n',runId:j.id});
    expect(restored.renderSettings).toEqual(legacy);expect(restored.review?.errorCode).toBeUndefined();
  });
  it('never upgrades legacy CPU-preview evidence into an original-settings claim in the model request',async()=>{
    const f=await fixture(fakeExecute),j=await settled(f.service,(await f.service.start(f.input)).id);
    const file=join(f.directory,'p',j.id,'manifest.json'),record=JSON.parse(await readFile(file,'utf8'));
    const legacy={engine:'CYCLES',device:'CPU',samples:16,denoise:true,frames:[0,11,23],width:1280,height:720,pairedCameraEvidence:true};
    record.hostRender=legacy;record.job.renderSettings=legacy;await writeFile(file,JSON.stringify(record));
    const restored=createFullSceneService({directory:f.directory,getProject:()=>f.project});let request='';
    await restored.review({...reviewInput(j.id),requestId:'legacy-evidence-review'},async input=>{request=input.request;return{text:'只查看旧版帧，未确认原始设置'};});
    expect(request).toContain('旧版预演');expect(request).toContain('不可用于同条件对比');
    expect(request).not.toContain('按作者工程原始渲染设置生成');
  });
  it('keeps full render settings on disk without forcing the model to echo every inactive setting',async()=>{
    const original:Record<string,string|number>={'render.engine':'CYCLES','view.exposure':0.15};
    for(let i=0;i<200;i++)original[`cycles.unused_setting_${i}`]='value'.repeat(20);
    const f=await fixture(async p=>{await fakeExecute(p);if(p.script.endsWith('render.py')){const file=join(p.writeDirectory,'render-settings.json');await writeFile(file,JSON.stringify({...JSON.parse(await readFile(file,'utf8')),original}));}});
    const j=await settled(f.service,(await f.service.start(f.input)).id);let request='';
    await f.service.review(reviewInput(j.id),async input=>{request=input.request;return{text:'三帧复核'};});
    expect(request.length).toBeLessThan(4000);expect(request).toContain('按作者工程原始渲染设置生成');expect(request).toContain('view.exposure');expect(request).not.toContain('cycles.unused_setting');
    expect(j.renderSettings?.original).toEqual(original);
  });
  it('uses a separate review deadline and preserves cancellation when a late reply arrives',async()=>{
    const f=await fixture(fakeExecute);
    const service=createFullSceneService({directory:f.directory,getProject:()=>f.project,execute:fakeExecute,timeoutMs:1000,reviewTimeoutMs:10,cancelReview:f.cancelReview});
    const j=await settled(service,(await service.start(f.input)).id);
    await expect(service.review(reviewInput(j.id),async()=>{await new Promise(r=>setTimeout(r,60));return{text:'late'};})).rejects.toThrow('FULL_SCENE_REVIEW_TIMEOUT');
    expect(f.cancelReview).toHaveBeenCalledWith('review-1');await new Promise(r=>setTimeout(r,70));
    expect((await service.get({projectId:'p',nodeId:'n',runId:j.id})).review).toMatchObject({status:'cancelled',errorCode:'FULL_SCENE_REVIEW_TIMEOUT'});
  });
  it('requires explicit approval, exact version/hash, and reserves before awaiting', async () => {
    const {service,input} = await fixture(async () => { throw Error('do not leak SECRET'); });
    await expect(service.start({...input, confirmedExecution:false as true})).rejects.toThrow('CONFIRMATION');
    await expect(service.start({...input,planHash:'wrong'})).rejects.toThrow('STALE');
    const job = await service.start(input); await expect(service.start(input)).rejects.toThrow('BUSY');
    expect((await settled(service,job.id)).error).toBe('FULL_SCENE_FAILED');
  });
  it('reserves start before an asynchronous project fetch and reads live project truth at stage boundaries', async () => {
    const f=await fixture(fakeExecute); let release!:()=>void;
    const gate=new Promise<void>(r=>{release=r;});
    const getProject=vi.fn(async()=>{await gate;return structuredClone(f.project);});
    const execute=vi.fn(async()=>{f.project.headRevision='r2';});
    const service=createFullSceneService({directory:f.directory,getProject,execute});
    const pending=service.start(f.input); expect(service.isBusy()).toBe(true);
    await expect(service.start(f.input)).rejects.toThrow('BUSY'); release();
    const job=await pending, result=await settled(service,job.id);
    expect(result.error).toBe('FULL_SCENE_STALE_CONTEXT'); expect(execute).toHaveBeenCalledTimes(1); expect(getProject.mock.calls.length).toBeGreaterThan(2);
  });
  it('executes independent source/render stages and reviews verified actual frame files', async () => {
    const execute = vi.fn(fakeExecute), {service,input,directory} = await fixture(execute);
    const j = await settled(service,(await service.start(input)).id);
    expect(j.status).toBe('succeeded'); expect(execute).toHaveBeenCalledTimes(2);
    const [build,render] = execute.mock.calls.map(c=>c[0]);
    expect(render.readDirectories).not.toContain(build.writeDirectory);
    expect(render.readDirectories).not.toContain(build.readDirectories[0]);
    const renderScript = await readFile(render.script,'utf8'); expect(renderScript).not.toContain('exec('); expect(renderScript).toContain("use_scripts=False"); expect(renderScript).not.toContain("s.render.engine='CYCLES'"); expect(renderScript).not.toContain('s.cycles.samples='); expect(renderScript).not.toContain('s.render.resolution_percentage=100'); expect(renderScript).not.toContain('s.render.film_transparent=False');
    expect(j.files?.start).toBe(`/api/jarvis/studio-media/p/${j.id}/start.png`);
    const ask=vi.fn(async () => ({text:'reviewed'})); await service.review(reviewInput(j.id),ask);
    expect(ask.mock.calls[0]).toBeDefined(); expect((ask.mock.calls as unknown as Array<[ {imageDataUrls:string[]} ]>)[0][0].imageDataUrls).toHaveLength(3);
    await expect(service.review(reviewInput(j.id),ask)).rejects.toThrow();
    expect(JSON.parse(await readFile(join(directory,'p',j.id,'manifest.json'),'utf8')).job.review.status).toBe('completed');
  });
  it('rejects changed context, frame tampering, symlinks and cross-project access', async () => {
    const {service,input,project,directory} = await fixture(fakeExecute), j=await settled(service,(await service.start(input)).id), ask=vi.fn();
    project.brief.prompt='changed'; await expect(service.review(reviewInput(j.id),ask)).rejects.toThrow('STALE'); project.brief.prompt='goal';
    await writeFile(join(directory,'p',j.id,'start.jpg'),'not frame');
    await expect(service.review({...reviewInput(j.id),requestId:'review-2'},ask)).rejects.toThrow('EVIDENCE'); expect(ask).not.toHaveBeenCalled();
    await expect(service.get({projectId:'../p',nodeId:'n',runId:j.id})).rejects.toThrow();
    await expect(service.get({projectId:'p',nodeId:'other',runId:j.id})).rejects.toThrow();
    const f=await fixture(fakeExecute); await symlink(directory,join(f.directory,'p'));
    expect((await settled(f.service,(await f.service.start(f.input)).id)).error).toBe('FULL_SCENE_UNSAFE_PATH');
  });
  it('cancels review, includes it in deletion busy guard, and suppresses late replies', async () => {
    const {service,input,cancelReview} = await fixture(fakeExecute), j=await settled(service,(await service.start(input)).id);
    let resolve!: (x:{text:string})=>void; const ask=vi.fn(()=>new Promise<{text:string}>(r=>{resolve=r;}));
    const pending=service.review(reviewInput(j.id),ask); const rejected=expect(pending).rejects.toThrow('CANCELLED');
    while(!ask.mock.calls.length) await new Promise(r=>setTimeout(r,5));
    expect(service.isBusy()).toBe(true); await service.cancel({projectId:'p',nodeId:'n',runId:j.id});
    expect(cancelReview).toHaveBeenCalledWith('review-1'); resolve({text:'late'}); await rejected;
    const result=await service.get({projectId:'p',nodeId:'n',runId:j.id}); expect(result.review?.status).toBe('cancelled'); expect(result.review?.text).toBeUndefined();
  });
  it('cancels execution and cannot publish late success', async () => {
    let release!:()=>void; const f=await fixture(async p=>{await new Promise<void>(r=>{release=r;}); await fakeExecute(p);});
    const j=await f.service.start(f.input); while(!release) await new Promise(r=>setTimeout(r,5));
    await f.service.cancel({projectId:'p',nodeId:'n',runId:j.id}); release();
    expect((await settled(f.service,j.id)).status).toBe('cancelled');
  });
  it('keeps review sourceRequest short with a complete long program and accepts 256k replies', async () => {
    const f=await fixture(fakeExecute); f.plan.script='# LONG_PROGRAM_MARKER\\n'+'# modeling detail\\n'.repeat(4000);
    f.input.planHash=createHash('sha256').update(sceneReviewPlanKey(f.plan)).digest('hex');
    const j=await settled(f.service,(await f.service.start(f.input)).id);
    const result=await f.service.review(reviewInput(j.id),async input=>{
      expect(input.request.length).toBeLessThan(6000); expect(input.request).not.toContain('LONG_PROGRAM_MARKER');
      expect(JSON.stringify(input.project.graph.nodes[0].params)).toContain('LONG_PROGRAM_MARKER');
      expect(input.imageDataUrls.every(url=>url.length<=420000)).toBe(true); return {text:'x'.repeat(256000)};
    });
    expect(result.reply.text).toHaveLength(256000);
  });
  it('permits direct-side scene object counts; budgets, not a 2000-object DSL cap', async () => {
    const f=await fixture(async p=>{await fakeExecute(p); if(p.script.endsWith('render.py')) await writeFile(join(p.writeDirectory,'statistics.json'),JSON.stringify({objects:2863,meshes:2851,lights:6,materials:25,cameras:1}));});
    const j=await settled(f.service,(await f.service.start(f.input)).id); expect(j.status).toBe('succeeded'); expect(j.statistics?.objects).toBe(2863);
  });
  it('looks up the latest current-context job from memory and persisted manifests with render settings', async () => {
    const f=await fixture(fakeExecute);
    const first=await settled(f.service,(await f.service.start(f.input)).id);
    const second=await f.service.start(f.input);
    expect((await f.service.get({projectId:'p',nodeId:'n'}))?.id).toBe(second.id);
    await settled(f.service,second.id);
    const restarted=createFullSceneService({directory:f.directory,getProject:async()=>structuredClone(f.project)});
    const result=await restarted.get({projectId:'p',nodeId:'n'});
    expect(result?.id).toBe(second.id); expect(result?.id).not.toBe(first.id);
    expect(result?.renderSettings).toMatchObject({engine:'CYCLES',device:'CPU',samples:64,denoise:false,frames:[1,12,24],width:1280,height:720,pairedCameraEvidence:true});
    const manifestPath=join(f.directory,'p',second.id,'manifest.json');
    const record=JSON.parse(await readFile(manifestPath,'utf8')); record.job.status='running'; delete record.job.renderSettings; await writeFile(manifestPath,JSON.stringify(record));
    const recovered=await createFullSceneService({directory:f.directory,getProject:async()=>f.project}).get({projectId:'p',nodeId:'n'});
    expect(recovered?.status).toBe('failed'); expect(recovered?.error).toBe('FULL_SCENE_INTERRUPTED'); expect(recovered?.renderSettings?.samples).toBe(64);
  });
  it('excludes stale versions and other nodes, ignores invalid/symlink candidates, and creates no missing lookup paths', async () => {
    const f=await fixture(fakeExecute);
    expect(await f.service.get({projectId:'p',nodeId:'n'})).toBeUndefined();
    await expect(lstat(join(f.directory,'p'))).rejects.toMatchObject({code:'ENOENT'});
    const j=await settled(f.service,(await f.service.start(f.input)).id);
    f.project.graph.nodes.push({...structuredClone(f.project.graph.nodes[0]),id:'other'});
    expect(await f.service.get({projectId:'p',nodeId:'other'})).toBeUndefined();
    f.project.headRevision='r2'; expect(await f.service.get({projectId:'p',nodeId:'n'})).toBeUndefined(); f.project.headRevision='r';
    f.project.brief.prompt='changed without revision'; expect(await f.service.get({projectId:'p',nodeId:'n'})).toBeUndefined(); f.project.brief.prompt='goal';
    const unsafe='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', invalid='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    await symlink(join(f.directory,'p',j.id),join(f.directory,'p',unsafe));
    await mkdir(join(f.directory,'p',invalid)); await writeFile(join(f.directory,'p',invalid,'manifest.json'),'invalid');
    const restarted=createFullSceneService({directory:f.directory,getProject:async()=>f.project});
    expect((await restarted.get({projectId:'p',nodeId:'n'}))?.id).toBe(j.id);
    expect(await restarted.get({projectId:'p',nodeId:'other'})).toBeUndefined();
  });
  it('hashes all six PNGs plus paired JPEGs and refuses camera evidence tampering', async () => {
    const f=await fixture(fakeExecute), j=await settled(f.service,(await f.service.start(f.input)).id);
    const path=join(f.directory,'p',j.id);
    const record=JSON.parse(await readFile(join(path,'manifest.json'),'utf8'));
    expect(Object.keys(record.hashes)).toHaveLength(10); expect(record.pairedCameraEvidence).toBe(true);
    expect(j.files?.cameraStart).toBe(`/api/jarvis/studio-media/p/${j.id}/camera-start.png`);
    await writeFile(join(path,'camera-start.png'),png(720,1280));
    const ask=vi.fn(); await expect(f.service.review(reviewInput(j.id),ask)).rejects.toThrow('EVIDENCE_CHANGED'); expect(ask).not.toHaveBeenCalled();
  });
  it('accepts only bounded whitelisted diagnostic class/approved line, never exception messages', async () => {
    for(const valid of [true,false]) {
      const f=await fixture(async p=>{await writeFile(join(p.writeDirectory,'diagnostic.json'),JSON.stringify(valid?{exception:'AttributeError',line:12}:{exception:'SECRET_MESSAGE',line:12,message:'SECRET_MESSAGE'}));throw Error('SECRET_MESSAGE');});
      const j=await settled(f.service,(await f.service.start(f.input)).id);
      expect(j.error).toBe('FULL_SCENE_FAILED'); expect(j.diagnostic).toEqual(valid?{stage:'build',exception:'AttributeError',line:12}:undefined);
      expect(JSON.stringify(j)).not.toContain('SECRET_MESSAGE');
    }
  });
  it('recovers interrupted jobs as failure, never success', async () => {
    const f=await fixture(async()=>{throw Error('failure');}), j=await settled(f.service,(await f.service.start(f.input)).id);
    const path=join(f.directory,'p',j.id,'manifest.json'), record=JSON.parse(await readFile(path,'utf8')); record.job.status='running'; await writeFile(path,JSON.stringify(record));
    const restarted=createFullSceneService({directory:f.directory,getProject:()=>f.project});
    const recovered=await restarted.get({projectId:'p',nodeId:'n',runId:j.id}); expect(recovered.status).toBe('failed'); expect(recovered.error).toBe('FULL_SCENE_INTERRUPTED');
  });
});
