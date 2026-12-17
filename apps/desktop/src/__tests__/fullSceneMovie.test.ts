import { afterEach, expect, it } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdtemp, realpath, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEmptyVideoProject, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { createFullSceneService } from '../canvas/scene/fullSceneService';
import { readMp4Metadata } from '../mp4Metadata';
import type { FullSceneProcess } from '../canvas/scene/fullSceneSandbox';
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
// Genuine H.264/MP4 captured by the opt-in sandbox smoke (gzip only saves source space).
const mp4 = () => gunzipSync(Buffer.from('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','base64'));
const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive:true, force:true }); });
const script = `import bpy
s=bpy.context.scene
s.render.engine='BLENDER_EEVEE' if bpy.app.version>=(5,0,0) else 'BLENDER_EEVEE_NEXT'
if hasattr(s,'eevee'): s.eevee.taa_render_samples=64
s.render.resolution_x=1280
s.render.resolution_y=720
s.render.resolution_percentage=100
s.render.fps=24
s.frame_start=1
s.frame_end=24
s.world=bpy.data.worlds.new('World')
s.world.color=(0.12,0.18,0.24)
c=bpy.data.cameras.new('Camera')
o=bpy.data.objects.new('Camera',c)
s.collection.objects.link(o)
s.camera=o
`;
async function fixture(execute?: (p: FullSceneProcess) => Promise<void>, movieTimeoutMs?: number) {
  const directory=await realpath(await mkdtemp(join(tmpdir(),'full-movie-'))); dirs.push(directory);
  const project=createEmptyVideoProject({id:'p',title:'movie',prompt:'movie',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
  const plan={version:2,kind:'blender-program',title:'movie',script,durationSeconds:1,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
  project.graph.nodes.push({id:'n',title:'movie',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{modelingPlan:plan},status:'draft',approval:'required',outputAssetIds:[]});
  const service=createFullSceneService({directory,getProject:()=>project,execute,movieTimeoutMs,timeoutMs:180_000});
  const started=await service.start({projectId:'p',nodeId:'n',baseRevision:'r',planHash:hash(sceneReviewPlanKey(plan)),confirmedExecution:true});
  const target={projectId:'p',nodeId:'n',runId:started.id};
  for(let i=0;i<3600 && service.isBusy();i++) await new Promise(r=>setTimeout(r,50));
  expect(await service.get(target)).toMatchObject({status:'succeeded'});
  return {directory,project,service,target};
}
async function movieDone(f: Awaited<ReturnType<typeof fixture>>) {
  for(let i=0;i<6000 && f.service.isBusy();i++) await new Promise(r=>setTimeout(r,10));
  return f.service.getMovie(f.target);
}
function png() { const b=Buffer.alloc(33); Buffer.from('89504e470d0a1a0a','hex').copy(b); b.write('IHDR',12); b.writeUInt32BE(1280,16); b.writeUInt32BE(720,20); return b; }
async function fake(p: FullSceneProcess) {
  if(p.script.endsWith('build.py')) return writeFile(join(p.writeDirectory,'scene.blend'),'BLENDER-v300-test');
  if(p.script.endsWith('movie.py')) return writeFile(join(p.writeDirectory,'scene.mp4'),mp4());
  await writeFile(join(p.writeDirectory,'render-settings.json'),JSON.stringify({engine:'CYCLES',device:'CPU',samples:64,frames:[1,12,24],frameStart:1,frameEnd:24,fps:24,fpsBase:1,width:1280,height:720,pairedCameraEvidence:true,inputBlendHash:hash('BLENDER-v300-test')}));
  for(const n of ['start','middle','end']) {
    await writeFile(join(p.writeDirectory,n+'.png'),png());
    await writeFile(join(p.writeDirectory,'camera-'+n+'.png'),png());
    await writeFile(join(p.writeDirectory,n+'.jpg'),Buffer.from([255,216,255,192,0,17,8,1,104,5,0,3,1,17,0,2,17,0,3,17,0,255,217]));
  }
  await writeFile(join(p.writeDirectory,'statistics.json'),JSON.stringify({objects:1,meshes:0,lights:0,materials:0,cameras:1}));
}
it('delivers real MP4 metadata, preserves blend, deduplicates and safely restores URLs',async()=>{
  let calls=0;
  const f=await fixture(async p=>{if(p.script.endsWith('movie.py'))calls++; await fake(p);});
  expect(await f.service.getMovie(f.target)).toBeUndefined();
  await f.service.startMovie({...f.target,confirmedExecution:true});
  await f.service.startMovie({...f.target,confirmedExecution:true});
  expect(await movieDone(f)).toMatchObject({status:'succeeded',evidence:{frames:24,fps:24,width:1280,height:720,sha256:hash(mp4())}});
  await f.service.startMovie({...f.target,confirmedExecution:true}); expect(calls).toBe(1);
  const path=join(f.directory,'p',f.target.runId), file=join(path,'manifest.json');
  const manifest=JSON.parse(await readFile(file,'utf8'));
  expect(manifest.movie.status).toBe('succeeded');
  manifest.job.movie.video='https://evil.invalid/movie'; manifest.movie.video=manifest.job.movie.video;
  await writeFile(file,JSON.stringify(manifest));
  const restored=createFullSceneService({directory:f.directory,getProject:()=>f.project});
  expect((await restored.getMovie(f.target))?.video).toBe(`/api/jarvis/studio-media/p/${f.target.runId}/scene.mp4`);
  expect(await readFile(join(path,'scene.blend'),'utf8')).toBe('BLENDER-v300-test');
  await writeFile(join(path,'scene.mp4'),Buffer.from('not mp4'));
  expect(await restored.getMovie(f.target)).toMatchObject({status:'failed'});
  expect((await restored.getMovie(f.target))?.video).toBeUndefined();
});
it('cancels with a late executor and does not deliver its output',async()=>{
  let release!:()=>void, entered!:()=>void;
  const gate=new Promise<void>(r=>release=r), ready=new Promise<void>(r=>entered=r);
  const f=await fixture(async p=>{if(p.script.endsWith('movie.py')){entered();await gate;}await fake(p);});
  await f.service.startMovie({...f.target,confirmedExecution:true}); await ready;
  expect(f.service.isBusy()).toBe(true);
  await expect(f.service.review({...f.target,requestId:'r',engine:'pi',model:{provider:'p',id:'m'},confirmedImageInput:true},async()=>({text:'unused'}))).rejects.toThrow('FULL_SCENE_BUSY');
  expect(await f.service.cancelMovie(f.target)).toMatchObject({status:'cancelled'});
  // Cancellation responds immediately, but deletion/execution must remain blocked until drain.
  await new Promise(r=>setTimeout(r,30));
  expect(await f.service.getMovie(f.target)).toMatchObject({status:'cancelled'});
  expect(f.service.isBusy()).toBe(true);
  release(); expect(await movieDone(f)).toMatchObject({status:'cancelled'});
  expect(f.service.isBusy()).toBe(false);
  expect((await f.service.getMovie(f.target))?.video).toBeUndefined();
});
it('rejects source context and blend hash changes during export',async()=>{
  for(const mode of ['context','blend']) {
    let release!:()=>void, entered!:()=>void;
    const gate=new Promise<void>(r=>release=r), ready=new Promise<void>(r=>entered=r);
    const f=await fixture(async p=>{if(p.script.endsWith('movie.py')){entered();await gate;}await fake(p);});
    await f.service.startMovie({...f.target,confirmedExecution:true});await ready;
    if(mode==='context')f.project.headRevision='changed';
    else await writeFile(join(f.directory,'p',f.target.runId,'scene.blend'),'BLENDER-mutated');
    release();expect(await movieDone(f)).toMatchObject({status:'failed',error:mode==='context'?'FULL_SCENE_STALE_CONTEXT':'FULL_SCENE_EVIDENCE_CHANGED'});
    expect((await f.service.getMovie(f.target))?.video).toBeUndefined();
  }
});
it('fails recovery of a running movie instead of replaying it',async()=>{
  const f=await fixture(fake);await f.service.startMovie({...f.target,confirmedExecution:true});await movieDone(f);
  const file=join(f.directory,'p',f.target.runId,'manifest.json'), manifest=JSON.parse(await readFile(file,'utf8'));
  manifest.job.movie.status='running';manifest.movie=manifest.job.movie;await writeFile(file,JSON.stringify(manifest));
  const restored=createFullSceneService({directory:f.directory,getProject:()=>f.project,execute:()=>{throw Error('must not replay');}});
  expect(await restored.getMovie(f.target)).toMatchObject({status:'failed',error:'FULL_SCENE_INTERRUPTED'});
  expect((await restored.startMovie({...f.target,confirmedExecution:true})).status).toBe('failed');
});
it('enforces a separate whole movie phase deadline and rejects fake JSON movies',async()=>{
  const f=await fixture(async p=>{if(p.script.endsWith('movie.py'))await new Promise(r=>setTimeout(r,80));await fake(p);},20);
  await f.service.startMovie({...f.target,confirmedExecution:true});expect(await movieDone(f)).toMatchObject({status:'failed',error:'FULL_SCENE_TIMEOUT'});
  await new Promise(r=>setTimeout(r,100));expect((await f.service.getMovie(f.target))?.status).toBe('failed');
  const g=await fixture(async p=>{await fake(p);if(p.script.endsWith('movie.py'))await writeFile(join(p.writeDirectory,'scene.mp4'),JSON.stringify({width:1280,height:720,frames:24}));});
  await g.service.startMovie({...g.target,confirmedExecution:true});expect(await movieDone(g)).toMatchObject({status:'failed',error:'FULL_SCENE_INVALID_MOVIE'});
});
it('captures only three verified paired JPEGs for the current successful run',async()=>{
  const f=await fixture(fake);
  const captured=await f.service.capture(f.target);
  expect(captured.job.status).toBe('succeeded');expect(captured.imageDataUrls).toHaveLength(3);
  expect(captured.imageDataUrls.every(url=>url.startsWith('data:image/jpeg;base64,'))).toBe(true);
  f.project.headRevision='changed';await expect(f.service.capture(f.target)).rejects.toThrow('FULL_SCENE_STALE_CONTEXT');
  f.project.headRevision='r';await writeFile(join(f.directory,'p',f.target.runId,'middle.jpg'),'mutated');
  await expect(f.service.capture(f.target)).rejects.toThrow('FULL_SCENE_EVIDENCE_CHANGED');
});
it('never overwrites existing delivery and rejects incorrect frame counts',async()=>{
  const f=await fixture(fake), path=join(f.directory,'p',f.target.runId,'scene.mp4');
  await writeFile(path,'existing delivery');await f.service.startMovie({...f.target,confirmedExecution:true});
  expect(await movieDone(f)).toMatchObject({status:'failed'});expect(await readFile(path,'utf8')).toBe('existing delivery');
  const g=await fixture(async p=>{await fake(p);if(p.script.endsWith('movie.py')){const b=mp4();b.writeUInt32BE(23,b.indexOf('stts')+12);await writeFile(join(p.writeDirectory,'scene.mp4'),b);}});
  await g.service.startMovie({...g.target,confirmedExecution:true});expect(await movieDone(g)).toMatchObject({status:'failed',error:'FULL_SCENE_SETTINGS_MISMATCH'});
});
it('adds the explicit automation PASS instruction only for literal true',async()=>{
  const f=await fixture(fake);
  let request='';await f.service.review({...f.target,requestId:'auto',engine:'pi',model:{provider:'p',id:'m'},confirmedImageInput:true,automationReview:true},async input=>{request=input.request;return{text:'clarification without pass'};});
  expect(request).toContain('<FULL_SCENE_REVIEW_PASS>');expect(request).toContain('没有 PASS 不是自动通过');
  await f.service.review({...f.target,requestId:'manual',engine:'pi',model:{provider:'p',id:'m'},confirmedImageInput:true},async input=>{expect(input.request).not.toContain('<FULL_SCENE_REVIEW_PASS>');return{text:'manual'};});
  await expect(f.service.review({...f.target,requestId:'invalid',engine:'pi',model:{provider:'p',id:'m'},confirmedImageInput:true,automationReview:false as true},async()=>({text:'unused'}))).rejects.toThrow('FULL_SCENE_INVALID_REVIEW');
});
it.skipIf(process.env.FULL_SCENE_MOVIE_SMOKE!=='1')('real OS-isolated author-preserving 24 frame MP4 smoke',async()=>{
  const f=await fixture();
  const blend=join(f.directory,'p',f.target.runId,'scene.blend');
  const before=hash(await readFile(blend));
  await f.service.startMovie({...f.target,confirmedExecution:true});
  const result=await movieDone(f);
  expect(result).toMatchObject({status:'succeeded',evidence:{width:1280,height:720,fps:24,frames:24,durationSeconds:1,inputBlendHash:before}});
  const video=await readFile(join(f.directory,'p',f.target.runId,'scene.mp4'));
  expect(readMp4Metadata(video)).toMatchObject({width:1280,height:720,frameCount:24,durationSeconds:1,codec:'avc1'});
  expect(result?.evidence?.sha256).toBe(hash(video));
  expect(hash(await readFile(blend))).toBe(before);
  const renderSettings=(await f.service.get(f.target)).renderSettings!;
  const movieSettings=JSON.parse(await readFile(join(f.directory,'p',f.target.runId,'movie-work','output','render-settings.json'),'utf8'));
  expect(movieSettings.original).toEqual(renderSettings.original);
  expect(movieSettings).toMatchObject({engine:renderSettings.engine,frames:[1,12,24],frameStart:1,frameEnd:24,fps:24,fpsBase:1,inputBlendHash:before});
  if(process.env.FULL_SCENE_MOVIE_FIXTURE) await writeFile(process.env.FULL_SCENE_MOVIE_FIXTURE,video);
},240_000);
