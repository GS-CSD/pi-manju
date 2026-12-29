import {AGENT_PNG_MAX_BYTES,PNG_DATA_URL_PREFIX} from '../../media/imageInputLimits';
import {previewPixelChecks}from './previewPixelChecks';
import {productionPng} from './productionPng';
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { createSceneGeometry } from '../../renderer/videoStudio/modeling/sceneGeometry';
import { blenderProductionCommandSchema, blenderProductionTaskSchema, webModelingPlanSchema, representativePreviewFrames, type BlenderProductionCommand, type BlenderProductionTask, type WebModelingPlan, sampleWebSceneCameraPath, sampleWebSceneObjectMotion } from '@jarvis/runtime/videoStudio/browser';
import { detectBlender, type BlenderCapability } from '../../blenderSceneRenderService';
import { blenderProbeEnvironment } from './blenderPortable';
import {createAssetAgentService}from './assetAgentService';
import {createHdriAssetService}from './hdriAssetService';
import {createModelAssetService}from './modelAssetService';
import {verifyModelMaterial}from './modelMaterialContract';
import { blenderProductionScript } from './blenderProductionScript';

export type BlenderProductionServiceOptions = {
  directory: string;
  assetDirectory?:string;
  detect?: () => Promise<BlenderCapability>;
  spawn?: typeof nodeSpawn;
  /** Host-only deadline for the entire job, not an input-controlled timeout. */
  timeoutMs?: number;
};
type Reference = { projectId: string; id: string };
/** Only the owning local service can attest that this invocation never entered its queue. */
export class BlenderProductionNotEnqueuedError extends Error {
  constructor(cause: unknown) { super(cause instanceof Error ? cause.message : 'Blender production admission failed', { cause }); }
}

type Job = { ownerTaskId?:string; task: BlenderProductionTask; directory: string; input?: BlenderProductionCommand; aborted?: boolean; timedOut?: boolean; stop?: () => void; done?: Promise<void> };
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const active = (task: BlenderProductionTask) => task.status === 'running' || task.status === 'queued';
const clone = <T>(value: T): T => structuredClone(value);
const now = () => new Date().toISOString();
const checkedId = (value: unknown): string => {
  if (typeof value !== 'string' || !idPattern.test(value) || value === '.' || value === '..') throw Error('Invalid Blender production ID');
  return value;
};
function reference(value: Reference): Reference {
  if (!value || Object.keys(value).some(key => key !== 'projectId' && key !== 'id')) throw Error('Invalid Blender task reference');
  return { projectId: checkedId(value.projectId), id: checkedId(value.id) };
}

// Reject links at every component, including pre-existing host storage parents.
async function safeDirectory(directory: string, create = true): Promise<string> {
  const absolute = path.resolve(directory), root = path.parse(absolute).root;
  let cursor = root;
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    if (create) await mkdir(cursor, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    const info = await lstat(cursor);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Unsafe Blender storage directory');
  }
  if (path.relative(absolute, await realpath(absolute))) throw Error('Unsafe Blender storage directory');
  return absolute;
}
async function atomicJSON(directory: string, name: string, value: unknown) {
  await safeDirectory(directory, false);
  const target = path.join(directory, name), temporary = path.join(directory, `.${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try { await file.writeFile(JSON.stringify(value)); await file.sync(); } finally { await file.close(); }
  await rename(temporary, target);
}
async function checkedFile(directory: string, name: string, minimum: number, maximum: number, header?: (bytes: Buffer) => boolean): Promise<string> {
  await safeDirectory(directory, false);
  const file = path.join(directory, name), info = await lstat(file);
  if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || info.size < minimum || info.size > maximum || path.relative(directory, await realpath(file)) !== name) throw Error('Invalid Blender output');
  if (header) {
    const handle = await open(file, 'r');
    try { const bytes = Buffer.alloc(32); const result = await handle.read(bytes, 0, bytes.length, 0); if (!header(bytes.subarray(0, result.bytesRead))) throw Error('Invalid Blender output header'); } finally { await handle.close(); }
  }
  return file;
}
async function jsonFile(directory: string, name: string): Promise<unknown> {
  const file = await checkedFile(directory, name, 2, 32 * 1024 * 1024);
  return JSON.parse(await readFile(file, 'utf8'));
}
function childEnvironment(directory: string): NodeJS.ProcessEnv {
  return { ...blenderProbeEnvironment(directory), HOME: directory, USERPROFILE: directory,
    BLENDER_USER_CONFIG: path.join(directory, 'config'), BLENDER_USER_SCRIPTS: path.join(directory, 'scripts'), BLENDER_USER_DATAFILES: path.join(directory, 'data') };
}

/** Approval-gated, single-worker host queue. Restored intentions are never replayed. */
export function createBlenderProductionService(options: BlenderProductionServiceOptions) {
  const spawn = options.spawn ?? nodeSpawn;
  const timeoutMs = options.timeoutMs ?? 20 * 60_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw Error('Invalid Blender deadline');
  const jobs = new Map<string, Job>();
  let closed = false, working = false;
  let mutation: Promise<unknown> = Promise.resolve();
  const serialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const result = mutation.then(fn); mutation = result.catch(() => {}); return result;
  };
  const save = async (job: Job) => { job.task.updatedAt = now(); await atomicJSON(job.directory, 'task.json', blenderProductionTaskSchema.parse(job.task)); };
  const ready = (async () => {
    const root = await safeDirectory(options.directory);
    for (const project of await readdir(root, { withFileTypes: true })) {
      if (!project.isDirectory() || project.isSymbolicLink() || !idPattern.test(project.name)) continue;
      const projectDirectory = await safeDirectory(path.join(root, project.name), false);
      for (const entry of await readdir(projectDirectory, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.isSymbolicLink() || !idPattern.test(entry.name)) continue;
        const directory = path.join(projectDirectory, entry.name);
        try {
          const task = blenderProductionTaskSchema.parse(await jsonFile(directory, 'task.json'));
          if (task.projectId !== project.name || task.id !== entry.name) continue;
          const job: Job = { task, directory };
          if (active(task)) { task.status = 'failed'; task.message = 'Blender production interrupted; explicit approval is required to retry'; task.error = 'interrupted'; delete task.artifacts; await save(job); }
          jobs.set(task.id, job);
        } catch { /* Corrupt or incomplete intentions cannot authorize execution. */ }
      }
    }
    return root;
  })();
  // Avoid an unhandled rejection if the caller closes before its first request.
  void ready.catch(() => {});

  function runProcess(job: Job, executable: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      if (job.aborted) { reject(Error('cancelled')); return; }
      let child: ChildProcess;
      try { child = spawn(executable, args, { cwd: job.directory, env: childEnvironment(job.directory), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch { reject(Error('Blender process could not start')); return; }
      let settled = false, killTimer: ReturnType<typeof setTimeout> | undefined;
      let buffer = '', samples = 0, lastSample = 0;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true; if (killTimer) clearTimeout(killTimer); job.stop = undefined;
        error ? reject(error) : resolve();
      };
      job.stop = () => {
        if (settled) return;
        // Only the PID returned by this service's own spawn is ever targeted.
        if (process.platform === 'win32' && child.pid && Number.isInteger(child.pid) && child.pid > 0) {
          const systemRoot = process.env.SystemRoot || 'C:\\Windows';
          const killer = nodeSpawn(path.join(systemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore', env: childEnvironment(job.directory) });
          killer.once('error', () => { child.kill('SIGKILL'); });
        } else {
          child.kill('SIGTERM');
          killTimer = setTimeout(() => { child.kill('SIGKILL'); }, 1_000);
        }
      };
      child.stdout?.on('data', (chunk: Buffer) => {
        // Never persist raw Blender output (or untrusted object names/errors).
        buffer = (buffer + String(chunk).slice(0, 8192)).slice(-16384);
        let newline: number;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim(); buffer = buffer.slice(newline + 1);
          if (!line.startsWith('JARVIS_PRODUCTION ') || samples >= 64 || Date.now() - lastSample < 1000) continue;
          try {
            const event = JSON.parse(line.slice('JARVIS_PRODUCTION '.length));
            if (typeof event.progress !== 'number' || !Number.isFinite(event.progress)) continue;
            // Progress writes are sampled and serialized; completion drains them.
            job.task.progress = Math.max(job.task.progress, Math.min(.95, Math.max(.01, event.progress)));
            lastSample = Date.now(); samples++;
            void serialized(async () => { if (job.task.status === 'running') await save(job); }).catch(() => { job.aborted = true; job.stop?.(); });
          } catch { /* Ignore malformed progress. */ }
        }
      });
      child.stderr?.on('data', () => { /* Drain without retaining potentially sensitive diagnostics. */ });
      child.once('error', () => { if (!child.pid) finish(Error('Blender process could not start')); });
      child.once('close', code => finish(code === 0 && !job.aborted ? undefined : Error(job.aborted ? 'cancelled' : 'Blender process failed')));
      if (job.aborted) job.stop();
    });
  }

  async function execute(job: Job) {
    const input = job.input!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await serialized(async () => { job.task.status = 'running'; job.task.message = 'Building approved Blender scene'; await save(job); });
      if (job.aborted) throw Error('cancelled');
      timer = setTimeout(() => { job.timedOut = true; job.aborted = true; job.stop?.(); }, timeoutMs);
      const capability = await Promise.race([
        Promise.resolve().then(options.detect ?? detectBlender),
        new Promise<never>((_resolve, reject) => { job.stop = () => reject(Error('cancelled')); }),
      ]);
      job.stop = undefined;
      if (job.aborted) throw Error('cancelled');
      if (!capability.available || !capability.executable || !/^Blender\s+(?:[3-9]|[1-9]\d)\./i.test(capability.version ?? '')) throw Error('A supported Blender version (3+) is required');
      if (process.platform === 'win32' && !/\.exe$/i.test(capability.executable)) throw Error('Windows requires a detected Blender executable');
      if (input.action !== 'build' && !capability.formats.includes(input.action === 'preview' ? 'png' : 'mp4')) throw Error('Detected Blender does not support the approved output format');
      // Fail closed until the detector can attest an actual usable GPU backend.
      if ((input.plan as WebModelingPlan & { blender?: { device?: string } }).blender?.device === 'gpu') throw Error('GPU production requires an explicitly detected supported GPU; select CPU');
      const assetRecords:any[]=[];
      const keys=[...new Set(input.plan.objects.flatMap(o=>o.surface?.pbr?[o.surface.pbr.key]:[]))];
      if(keys.length){const cache=createAssetAgentService(options.assetDirectory??path.join(path.dirname(path.dirname(options.directory)),'free-assets'));
        for(const key of keys){const resolved=await cache.resolve(key),dest=await safeDirectory(path.join(job.directory,'textures',key));
          for(const file of resolved.record.files){const bytes=await readFile(path.join(resolved.directory,file.filename));await writeFile(path.join(dest,file.filename),bytes,{flag:'wx'});}
          assetRecords.push(resolved.record);
        }
      }
      if(input.plan.blender?.hdri){const key=input.plan.blender.hdri.key;
         const cache=createHdriAssetService(path.join(path.dirname(options.assetDirectory??path.join(path.dirname(path.dirname(options.directory)),'free-assets')),'hdri-assets'));
         const resolved=await cache.resolve(key),bytes=await readFile(path.join(resolved.directory,'world.hdr'));
         if(createHash('sha256').update(bytes).digest('hex')!==resolved.record.sha256)throw Error('HDRI_CACHE_CHANGED');
         await writeFile(path.join(job.directory,'world.hdr'),bytes,{flag:'wx'});await atomicJSON(job.directory,'hdri-manifest.json',resolved.record);
       }
       const modelRecords=[];const modelTextures=new Map<string,string>();
       for(const key of [...new Set(input.plan.objects.flatMap(o=>o.surface?.modelMaterial?[o.surface.modelMaterial.key]:[]))]){
         const cache=createModelAssetService(path.join(path.dirname(options.assetDirectory??path.join(path.dirname(path.dirname(options.directory)),'free-assets')),'model-assets'));
         const resolved=await cache.resolve(key);await safeDirectory(path.join(job.directory,'m'));
         const files=[];
         for(const f of resolved.record.files){
          if(!f.filename.endsWith('.jpg')){files.push(f);continue;}
          const bytes=await readFile(path.join(resolved.directory,f.filename));if(createHash('sha256').update(bytes).digest('hex')!==f.sha256)throw Error('MODEL_CACHE_CHANGED');
          let productionFilename=modelTextures.get(f.sha256);
          if(!productionFilename){productionFilename=`m/${modelTextures.size}.jpg`;await writeFile(path.join(job.directory,productionFilename),bytes,{flag:'wx'});modelTextures.set(f.sha256,productionFilename);}
          files.push({...f,productionFilename});
         }
         modelRecords.push({...resolved.record,files,materials:resolved.decoded.primitives.map(p=>p.material)});
       }
       await atomicJSON(job.directory,'model-manifest.json',modelRecords);
       await atomicJSON(job.directory,'asset-manifest.json',assetRecords);
      const planPath = path.join(job.directory, 'plan.json'), blendPath = path.join(job.directory, 'project.blend');
      await atomicJSON(job.directory, 'plan.json', input.plan);
      const base = ['--background', '--factory-startup', '--disable-autoexec', '--python-use-system-env', '--python-exit-code', '1', '--threads', '4'];
      const commands: string[][] = [];
      let manifestSnapshot: string | undefined;
      for (const action of input.action === 'build' ? ['build'] as const : ['build', input.action] as const) {
        if (job.aborted) throw Error('cancelled');
        await safeDirectory(job.directory, false);
        const scriptPath = path.join(job.directory, `${action}.py`);
        await writeFile(scriptPath, blenderProductionScript(input.plan, action,input.sampleFrames), { mode: 0o600, flag: 'wx' });
        // Loading a scene happens AFTER factory startup and with autoexec disabled.
        const args = [...base, ...(action === 'build' ? [] : [blendPath]), '--python', scriptPath, '--', planPath, blendPath, job.directory];
        commands.push(args);
        await atomicJSON(job.directory, 'execution.json', { version: capability.version, executable: capability.executable, commands });
        await runProcess(job, capability.executable, args);
        await checkedFile(job.directory, 'project.blend', 12, 512 * 1024 * 1024, bytes => bytes.subarray(0, 7).toString() === 'BLENDER');
        const manifest = await verifyManifest(job.directory, input.plan);
        if (manifestSnapshot !== undefined && manifest !== manifestSnapshot) throw Error('Saved Blender manifest changed during render');
        manifestSnapshot = manifest;
      }
      const artifacts: NonNullable<BlenderProductionTask['artifacts']> = { blend: blendPath };
      if (input.action === 'preview') artifacts.png = await checkedFile(job.directory, 'preview.png', 32, 64 * 1024 * 1024, bytes => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && bytes.subarray(12, 16).toString() === 'IHDR');
      if (input.action === 'render') artifacts.video = await checkedFile(job.directory, 'scene.mp4', 32, 256 * 1024 * 1024, bytes => bytes.subarray(4, 8).toString() === 'ftyp');
      if(input.action==='preview'&&input.sampleFrames){
        const manifest=await jsonFile(job.directory,'manifest.json') as {cameraSamples:unknown[]};
        const frames=[];
        for(const [index,frame] of representativePreviewFrames(input.plan).entries()){
          const png=await checkedFile(job.directory,index===0?'preview.png':`preview-${String(frame).padStart(4,'0')}.png`,57,64*1024*1024);
          const proof=productionPng(await readFile(png));
          frames.push({frame,png,...proof,cameraKey:createHash('sha256').update(JSON.stringify({view:manifest.cameraSamples[frame-1],output:input.plan.output??null,size:[proof.width,proof.height]})).digest('hex')});
        }
        artifacts.frames=frames.map(({width,height,...value})=>value);
        await atomicJSON(job.directory,'preview-proof.json',{version:2,projectId:job.task.projectId,nodeId:job.task.nodeId,
          id:job.task.id,...(job.ownerTaskId?{ownerTaskId:job.ownerTaskId}:{}),planKey:job.task.planKey,frames});
      }
      if(input.action==='preview'&&!input.sampleFrames){const proof=productionPng(await readFile(artifacts.png!));await atomicJSON(job.directory,'preview-proof.json',{version:1,projectId:job.task.projectId,nodeId:job.task.nodeId,id:job.task.id,...(job.ownerTaskId?{ownerTaskId:job.ownerTaskId}:{}),planKey:job.task.planKey,...proof});}
      await serialized(async () => {
        if (job.aborted) throw Error('cancelled');
        job.task.status = 'succeeded'; job.task.progress = 1; job.task.message = 'Blender production completed'; job.task.artifacts = artifacts; await save(job);
      });
    } catch (error) {
      await serialized(async () => {
        job.task.status = job.aborted && !job.timedOut ? 'cancelled' : 'failed';
        const message = job.timedOut ? 'Blender production timed out' : job.aborted ? 'Blender production cancelled' : error instanceof Error && /^(GPU production|A supported Blender|Detected Blender|Windows requires)/.test(error.message) ? error.message : 'Blender production failed; no artifacts published';
        job.task.message = message; job.task.error = job.timedOut ? 'timeout' : job.aborted ? 'cancelled' : message; delete job.task.artifacts; await save(job);
      });
    } finally { if (timer) clearTimeout(timer); job.input = undefined; }
  }
  function pump() {
    if (working || closed) return;
    const job = [...jobs.values()].find(value => value.input && value.task.status === 'queued' && !value.aborted);
    if (!job) return;
    working = true;
    job.done = execute(job).catch(() => { /* A storage failure must not start another process for this intention. */ }).finally(() => { working = false; pump(); });
  }
  const service = {
    async start(raw: BlenderProductionCommand,ownerTaskId?:string): Promise<BlenderProductionTask> {
      let admitted = false;
      try {
      if(ownerTaskId!==undefined&&!/^[a-f0-9-]{36}$/i.test(ownerTaskId))throw Error('Invalid creative task owner');
      const input = blenderProductionCommandSchema.parse(raw);
      checkedId(input.projectId); checkedId(input.nodeId); checkedId(input.baseRevision);
      return await serialized(async () => {
        const root = await ready;
        if (closed) throw Error('Blender production service is closed');
        const planKey = productionPlanKey(input.plan);
        if ([...jobs.values()].some(({ task }) => active(task) && task.projectId === input.projectId && task.nodeId === input.nodeId && task.planKey === planKey && task.action === input.action)) throw Error('An identical Blender production task is already in flight');
        const projectDirectory = await safeDirectory(path.join(root, input.projectId));
        const id = `blender_${randomUUID()}`, directory = path.join(projectDirectory, id);
        await mkdir(directory, { mode: 0o700 }); await safeDirectory(directory, false);
        const timestamp = now();
        const task: BlenderProductionTask = { id, projectId: input.projectId, nodeId: input.nodeId, planKey, status: 'queued', action: input.action, progress: 0, message: 'Approved Blender production queued', createdAt: timestamp, updatedAt: timestamp };
        const job: Job = { ownerTaskId, task, directory, input: clone(input) };
        // Approval/intent is durable before the queue can spawn anything.
        await atomicJSON(directory, 'command.json', input); await save(job); jobs.set(id, job); admitted = true;
        const result = clone(task); queueMicrotask(pump); return result;
      });
      } catch (error) {
        if (!admitted) throw new BlenderProductionNotEnqueuedError(error);
        throw error;
      }
    },
    async verifyPreview(raw:Reference&{frame?:number},plan:WebModelingPlan){
      const ref=reference({projectId:raw.projectId,id:raw.id});await ready;await mutation;
      const job=jobs.get(ref.id);
      if(!job||job.task.projectId!==ref.projectId||job.task.status!=='succeeded'||job.task.action!=='preview'
        ||job.task.planKey!==productionPlanKey(webModelingPlanSchema.parse(plan)))throw Error('Unverified production preview');
      const saved=webModelingPlanSchema.parse(await jsonFile(job.directory,'plan.json'));
      if(productionPlanKey(saved)!==job.task.planKey)throw Error('Unverified production plan');
      const proof=await jsonFile(job.directory,'preview-proof.json').catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')throw Error('NODE_AGENT_TASK_PREVIEW_PROOF_REQUIRED');throw error}) as Record<string,any>;
      if(proof.projectId!==ref.projectId||proof.nodeId!==job.task.nodeId||proof.id!==ref.id||proof.planKey!==job.task.planKey)throw Error('Production preview changed');
      const frame=raw.frame??1;
      if(!Number.isInteger(frame))throw Error('Invalid preview frame');
      let evidence=proof,artifact=job.task.artifacts?.png;
      if(proof.version===2){
        const expected=representativePreviewFrames(saved);
        if(!Array.isArray(proof.frames)||JSON.stringify(proof.frames.map((f:any)=>f.frame))!==JSON.stringify(expected))throw Error('Preview frames changed');
        evidence=proof.frames.find((f:any)=>f.frame===frame);
        const actual=job.task.artifacts?.frames?.find(f=>f.frame===frame);artifact=actual?.png;
        if(!evidence||!actual||actual.pngDigest!==evidence.pngDigest||actual.cameraKey!==evidence.cameraKey)throw Error('Preview frame not produced');
      }else if(proof.version!==1||frame!==1)throw Error('Preview frame not produced');
      const name=frame===1?'preview.png':`preview-${String(frame).padStart(4,'0')}.png`;
      const file=await checkedFile(job.directory,name,57,64*1024*1024);
      if(path.resolve(artifact??'')!==file)throw Error('Unverified production artifact');
      const verified=productionPng(await readFile(file));
      if(evidence.pngDigest!==verified.pngDigest||evidence.width!==verified.width||evidence.height!==verified.height)throw Error('Production preview changed');
      return {...verified,frame,cameraKey:evidence.cameraKey as string|undefined,ownerTaskId:typeof proof.ownerTaskId==='string'?proof.ownerTaskId:undefined,projectId:ref.projectId,nodeId:job.task.nodeId,id:ref.id,planKey:job.task.planKey};
    },
    async readPreviewImage(raw:Reference&{frame?:number},plan:WebModelingPlan){
      const proof=await service.verifyPreview(raw,plan),job=jobs.get(raw.id)!;
      const file=await checkedFile(job.directory,proof.frame===1?'preview.png':`preview-${String(proof.frame).padStart(4,'0')}.png`,57,AGENT_PNG_MAX_BYTES);
      const bytes=await readFile(file);
      if(productionPng(bytes).pngDigest!==proof.pngDigest)throw Error('Production preview changed');
      return {proof,dataUrl:PNG_DATA_URL_PREFIX+bytes.toString('base64')};
    },
    async inspectPreviewPixels(raw:Reference&{frame?:number}){
      const ref=reference({projectId:raw.projectId,id:raw.id});await ready;await mutation;
      const job=jobs.get(ref.id);if(!job||job.task.projectId!==ref.projectId)throw Error('Unverified production preview');
      const plan=webModelingPlanSchema.parse(await jsonFile(job.directory,'plan.json'));
      const proof=await service.verifyPreview(raw,plan);
      const file=await checkedFile(job.directory,proof.frame===1?'preview.png':`preview-${String(proof.frame).padStart(4,'0')}.png`,57,64*1024*1024);
      const report=previewPixelChecks(await readFile(file));
      if(report.pngDigest!==proof.pngDigest)throw Error('Production preview changed');
      return{...report,frame:proof.frame,cameraKey:proof.cameraKey};
    },
    async get(raw: Reference): Promise<BlenderProductionTask | undefined> {
      const ref = reference(raw); await ready; await mutation;
      const job = jobs.get(ref.id); return job?.task.projectId === ref.projectId ? clone(job.task) : undefined;
    },
    async cancel(raw: Reference): Promise<BlenderProductionTask | undefined> {
      const ref = reference(raw); await ready;
      const job = await serialized(async () => {
        const found = jobs.get(ref.id);
        if (!found || found.task.projectId !== ref.projectId) return undefined;
        if (!active(found.task)) return found;
        found.aborted = true;
        if (found.task.status === 'queued' && !found.done) { found.task.status = 'cancelled'; found.task.message = 'Blender production cancelled'; found.task.error = 'cancelled'; found.input = undefined; await save(found); }
        found.stop?.(); return found;
      });
      await job?.done; return job ? clone(job.task) : undefined;
    },
    async close(): Promise<void> {
      closed = true; await ready;
      await Promise.all([...jobs.values()].filter(job => active(job.task)).map(job => service.cancel({ projectId: job.task.projectId, id: job.task.id })));
      await mutation;
    },
  };
  return service;
}

// Must match the trusted generator's hash of the parsed, normalized plan.
function productionPlanKey(plan: WebModelingPlan): string {
  return createHash('sha256').update(JSON.stringify(plan)).digest('hex');
}

// Match the trusted bmesh remove_doubles(.000001) result without depending on
// Blender's vertex/face ordering or which seam vertex is retained. Face winding,
// multiplicity and adjacency remain significant; coordinate-only counts do not.
function sameWeldedTopology(expectedVertices: number[][], expectedFaces: number[][], actualVertices: unknown, actualFaces: unknown): boolean {
  if (!Array.isArray(actualVertices) || !Array.isArray(actualFaces)) return false;
  const representatives: number[][] = [], buckets = new Map<string, number[]>(), mapping: number[] = [];
  const cell = (vertex: number[]) => vertex.map(value => Math.floor(value / .000001));
  for (const vertex of expectedVertices) {
    const key = cell(vertex); let found = -1;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      for (const index of buckets.get([key[0] + x, key[1] + y, key[2] + z].join(',')) ?? []) {
        if (representatives[index].reduce((sum, value, axis) => sum + (value - vertex[axis]) ** 2, 0) <= 1e-12) found = index;
      }
    }
    if (found < 0) { found = representatives.length; representatives.push(vertex); const bucketKey = key.join(','); buckets.set(bucketKey, [...(buckets.get(bucketKey) ?? []), found]); }
    mapping.push(found);
  }
  if (actualVertices.length !== representatives.length) return false;
  const actualMapping: number[] = [], used = new Set<number>();
  for (const vertex of actualVertices) {
    if (!Array.isArray(vertex) || vertex.length !== 3 || !vertex.every(value => typeof value === 'number' && Number.isFinite(value))) return false;
    // Manifest rounds Blender float32 positions to five decimal places.
    let found = -1, distance = Infinity;
    representatives.forEach((candidate, index) => {
      const delta = candidate.reduce((sum, value, axis) => sum + (value - vertex[axis]) ** 2, 0);
      if (delta < distance) { distance = delta; found = index; }
    });
    if (found < 0 || distance > 3 * .000006 ** 2 || used.has(found)) return false;
    used.add(found); actualMapping.push(found);
  }
  const faceKey = (face: number[]) => {
    // Cyclic polygon rotations are identical, but reversed winding is not.
    const offset = face.indexOf(Math.min(...face));
    return [...face.slice(offset), ...face.slice(0, offset)].join(',');
  };
  const expected = new Map<string, number>();
  for (const face of expectedFaces) {
    const welded = face.map(index => mapping[index]);
    if (new Set(welded).size < 3) continue; // bmesh removes collapsed seam faces.
    const key = faceKey(welded); expected.set(key, (expected.get(key) ?? 0) + 1);
  }
  for (const face of actualFaces) {
    if (!Array.isArray(face) || face.length < 3 || !face.every(index => Number.isInteger(index) && index >= 0 && index < actualMapping.length) || new Set(face).size !== face.length) return false;
    const key = faceKey(face.map(index => actualMapping[index])), count = expected.get(key) ?? 0;
    if (!count) return false;
    if (count === 1) expected.delete(key); else expected.set(key, count - 1);
  }
  return expected.size === 0;
}

async function verifyManifest(directory: string, plan: WebModelingPlan): Promise<string> {
  const manifest = await jsonFile(directory, 'manifest.json') as Record<string, any>;
  const fail = () => { throw Error('Invalid Blender scene manifest content'); };
  const equal = (a: unknown, b: unknown): boolean => {
    if (typeof a === 'number' && typeof b === 'number') return Number.isFinite(a) && Math.abs(a - b) < .00003;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => equal(item, b[index]));
    return a === b;
  };
  const scaleSocketEqual=(actual:unknown,expected:number)=>typeof actual==='number'&&Number.isFinite(actual)&&Math.abs(actual-Number(Math.fround(expected).toFixed(5)))<=.0000051;
  const rgb = (color: string) => [1, 3, 5].map(index => { const value = parseInt(color.slice(index, index + 2), 16) / 255; return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4; });
  const settings: NonNullable<WebModelingPlan['blender']> = plan.blender ?? { engine: 'eevee', quality: 'preview', device: 'cpu', worldStrength: 1, ground: true, lights: [{ name: 'Key', type: 'area', color: '#ffffff', energy: 1200, position: [4, -4, 8], target: [0, 0, 0], size: 6 }] };
  if (!manifest || manifest.version !== 1 || manifest.planKey !== productionPlanKey(plan) || !Array.isArray(manifest.objects) || !Array.isArray(manifest.materials) || !Array.isArray(manifest.lights)) fail();
  const contract = manifest.contract;
  if (!contract || JSON.stringify(contract.objects) !== JSON.stringify(manifest.objects) || JSON.stringify(contract.materials) !== JSON.stringify(manifest.materials) || contract.camera !== 'JarvisCamera' || !equal(contract.frames, [1, (plan.durationSeconds ?? 4) * 24, 24]) || !equal(contract.world, [[...rgb(plan.background ?? '#20232b'), 1], settings.worldStrength])) fail();
  if (settings.engine === 'cycles' ? contract.engine !== 'CYCLES' : !['BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'].includes(contract.engine)) fail();
  if(settings.hdri){
    const record=await jsonFile(directory,'hdri-manifest.json')as any;
    const name='CC0_HDRI_'+createHash('sha256').update(settings.hdri.key).digest('hex').slice(0,32);
    if(record.key!==settings.hdri.key||record.license!=='CC0-1.0'||!equal(contract.worldImage,[name,'Linear Rec.709',record.bytes,record.sha256,[1024,512]]))fail();
    const graph=contract.worldNodes;
    if(!Array.isArray(graph?.nodes)||graph.nodes.length!==3||graph.nodes.filter((n:any)=>n[0]==='ShaderNodeTexEnvironment').length!==1||graph.nodes.filter((n:any)=>n[0]==='ShaderNodeBackground').length!==1||graph.nodes.filter((n:any)=>n[0]==='ShaderNodeOutputWorld').length!==1||!equal(graph.links,[['Background','Background','World Output','Surface'],['CC0 Environment','Color','Background','Color']]))fail();
  }
  if (JSON.stringify(manifest.settings) !== JSON.stringify(settings)) fail();
  const awaitedAssetRecords=plan.objects.some(o=>o.surface?.pbr)?await jsonFile(directory,'asset-manifest.json'):[];
  const modelRecords=plan.objects.some(o=>o.surface?.modelMaterial)?await jsonFile(directory,'model-manifest.json')as any[]:[];
  const objects: any[] = manifest.objects, materials: any[] = manifest.materials;
  if (objects.length !== plan.objects.length + settings.lights.length + 1 + Number(settings.ground) || materials.length !== plan.objects.length + Number(settings.ground)) fail();
  const material = (name: string, color: string, roughness: number, metallic: number) => {
    const found = materials.filter(item => item?.name === name);
    if (found.length !== 1 || !equal(found[0].color, [...rgb(color), 1]) || !equal(found[0].roughness, roughness) || !equal(found[0].metallic, metallic)) fail();
  };
  plan.objects.forEach((item, index) => {
    const suffix = String(index).padStart(2, '0'), name = `Object${suffix}_${item.name}`;
    const matches = objects.filter(object => object?.name === name), object = matches[0];
    if (matches.length !== 1 || object.type !== 'MESH' || object.hidden !== (item.hidden ?? false) || !equal(object.materials, [`Material${suffix}`])) fail();
    material(`Material${suffix}`, item.color, item.roughness, item.surface?.metallic ?? 0);
    const surface=item.surface;
    if(surface?.modelMaterial)verifyModelMaterial(materials.find(m=>m.name===`Material${suffix}`),surface.modelMaterial,modelRecords,fail);
    if(surface?.pbr){
      const record=(awaitedAssetRecords as any[]).find(r=>r.key===surface.pbr!.key);if(!record||record.candidate.license!=='CC0-1.0')fail();
      const mat=materials.find(m=>m.name===`Material${suffix}`),images=mat?.pbrImages;
      if(!Array.isArray(images)||images.length!==3)fail();
      for(const f of record.files){const image=images.find((i:any)=>i[0]===`CC0_${record.key}_${f.channel}`);if(!image||image[1]!== (f.channel==='color'?'sRGB':'Non-Color')||image[2]!==f.bytes||image[3]!==f.sha256)fail();}
      const nodes=mat.nodes?.nodes;if(!Array.isArray(nodes)||nodes.length!==7||nodes.filter((n:any)=>n[0]==='ShaderNodeTexImage').length!==3||nodes.filter((n:any)=>n[0]==='ShaderNodeNormalMap').length!==1||nodes.filter((n:any)=>n[0]==='ShaderNodeUVMap').length!==1)fail();
      const expectedLinks=[['Principled BSDF','BSDF','Material Output','Surface'],['UV Map','UV','Image Texture','Vector'],['Image Texture','Color','Principled BSDF','Base Color'],['UV Map','UV','Image Texture.001','Vector'],['Image Texture.001','Color','Principled BSDF','Roughness'],['UV Map','UV','Image Texture.002','Vector'],['Image Texture.002','Color','Normal Map','Color'],['Normal Map','Normal','Principled BSDF','Normal']];
      if(!equal(mat.nodes.links,expectedLinks))fail();
    }
    if(!surface?.modelMaterial&&!surface?.pbr){
      const graph=materials.find(m=>m.name===`Material${suffix}`)?.nodes;
      const nodes=graph?.nodes as any[]|undefined;
      if(!nodes||!Array.isArray(graph.links)||!Array.isArray(graph.properties))fail();
      const byType=(type:string)=>{const found=nodes!.filter(n=>n[0]===type);if(found.length!==1)fail();return found[0]};
      const socket=(node:any,name:string)=>node[1].find((s:any)=>s[0]===name)?.[1];
      const shader=byType('ShaderNodeBsdfPrincipled');
      for(const [field,name] of [['coatWeight','Coat Weight'],['coatRoughness','Coat Roughness'],['anisotropy','Anisotropic'],['subsurface','Subsurface Weight']]as const)if(surface?.[field]!==undefined&&!equal(socket(shader,name),surface[field]))fail();
      byType('ShaderNodeOutputMaterial');
      if(surface?.microstructure){
        const m=surface.microstructure;
        if(nodes!.length!==6||graph.links.length!==6)fail();
        byType('ShaderNodeTexCoord');byType('ShaderNodeOutputMaterial');
        const noise=byType('ShaderNodeTexNoise'),math=byType('ShaderNodeMath'),bump=byType('ShaderNodeBump');
        if(!scaleSocketEqual(socket(noise,'Scale'),m.scale)||!equal(socket(noise,'Detail'),2)||!equal(math[1][1][1],2*m.roughnessVariation)||!equal(math[1][2][1],item.roughness-m.roughnessVariation)||!equal(socket(bump,'Distance'),m.height)||!equal(socket(bump,'Strength'),.35))fail();
        const expected=[['Principled BSDF','BSDF','Material Output','Surface'],['Texture Coordinate','Object','Noise Texture','Vector'],['Noise Texture','Fac','Math','Value'],['Math','Value','Principled BSDF','Roughness'],['Noise Texture','Fac','Bump','Height'],['Bump','Normal','Principled BSDF','Normal']];
        if(!equal(graph.links,expected)||!graph.properties.some((p:any)=>p[0]==='Math'&&p[1]==='MULTIPLY_ADD'&&p[2]===true))fail();
      }else if(nodes!.length!==2||!equal(graph.links,[['Principled BSDF','BSDF','Material Output','Surface']]))fail();
    }
    const position = new THREE.Vector3(...item.location);
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...item.rotation, 'XYZ'));
    const motion = plan.objectMotions?.find(candidate => candidate.bodyGroup === item.bodyGroup);
    if (motion) {
      const origin = plan.objects.find(candidate => candidate.bodyGroup === item.bodyGroup)!.location;
      const pose = sampleWebSceneObjectMotion(motion, 0, plan.durationSeconds ?? 4);
      const groupRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(pose.rotation ?? [0, 0, 0]), 'XYZ'));
      position.sub(new THREE.Vector3(...origin)).applyQuaternion(groupRotation).add(new THREE.Vector3(...pose.location));
      rotation.premultiply(groupRotation);
    }
    const matrix = new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(...item.scale)).elements;
    if (!equal(object.matrix, [0, 1, 2, 3].map(row => [0, 1, 2, 3].map(column => matrix[column * 4 + row])))) fail();
    if (item.mesh) {
      // Authored polygons are not welded or triangulated by the trusted program.
      if(item.mesh.uv){const expected=item.mesh.faces.flatMap(face=>face.map(i=>item.mesh!.uv![i]));if(object.uvLayers?.length!==1||!equal(object.uvLayers[0].uv,expected))fail();}
      if (!equal(object.vertices, item.mesh.vertices) || !equal(object.faces, item.mesh.faces)) fail();
    } else {
      const geometry = createSceneGeometry(THREE, item.shape);
      try {
        const positions = geometry.attributes.position;
        const vertices = Array.from({ length: positions.count }, (_, vertex) => [positions.getX(vertex), positions.getY(vertex), positions.getZ(vertex)]);
        const faces = Array.from({ length: (geometry.index?.count ?? positions.count) / 3 }, (_, face) => [0, 1, 2].map(axis => geometry.index?.getX(face * 3 + axis) ?? face * 3 + axis));
        if (!sameWeldedTopology(vertices, faces, object.vertices, object.faces)) fail();
      } finally { geometry.dispose(); }
    }
  });
  if (settings.ground) { if (!objects.some(item => item.name === 'JarvisGround' && item.type === 'MESH')) fail(); material('GroundMaterial', '#59636f', .8, 0); }
  const lights = objects.filter(object => object.type === 'LIGHT');
  if (lights.length !== settings.lights.length || JSON.stringify(lights) !== JSON.stringify(manifest.lights)) fail();
  const frameCount = (plan.durationSeconds ?? 4) * 24;
  const hasLightMotion = settings.lights.some(item => item.motion);
  if ((hasLightMotion || manifest.lightSamples !== undefined) && (!Array.isArray(manifest.lightSamples) || manifest.lightSamples.length !== (plan.blender?.lights.length ?? 0))) fail();
  settings.lights.forEach((item, index) => {
    const light = lights.find(object => object.name === `Light${String(index).padStart(2, '0')}_${item.name}`);
    const initial = item.motion?.keyframes[0] ?? item;
    if (!light || light.kind !== item.type.toUpperCase() || !equal(light.color, rgb(item.color)) || !equal(light.energy, initial.energy) || !equal(light.size, item.type === 'sun' ? item.size * Math.PI / 180 : item.size) || !equal(light.matrix?.map((row: number[]) => row[3]).slice(0, 3), initial.position)) fail();
    if (!item.motion) {
      if (manifest.lightSamples?.[index] != null) fail();
      return;
    }
    const samples = manifest.lightSamples[index];
    if (!Array.isArray(samples) || samples.length !== frameCount) fail();
    // Independently evaluate the approved path; never trust the generator's samples.
    const expected = Array.from({ length: frameCount }, (_, frame) => {
      const at = frame / (frameCount - 1), keys = item.motion!.keyframes;
      let right = 1;
      while (right < keys.length - 1 && keys[right].at < at) right++;
      const a = keys[right - 1], b = keys[right];
      const fraction = Math.max(0, Math.min(1, (at - a.at) / (b.at - a.at)));
      const u = item.motion!.easing === 'smooth' ? fraction ** 2 * (3 - 2 * fraction) : fraction;
      const pose = { position: a.position.map((value, axis) => value + (b.position[axis] - value) * u), target: a.target.map((value, axis) => value + (b.target[axis] - value) * u), energy: a.energy + (b.energy - a.energy) * u };
      const actual = samples[frame];
      if (!actual || !equal(actual.position, pose.position) || !equal(actual.target, pose.target) || !equal(actual.energy, pose.energy)) fail();
      return pose;
    });
    // Require every baked channel, in every actual output frame, not merely keys.length.
    const channels = (keys: any, specifications: Array<[string, number]>) => {
      if (!Array.isArray(keys) || keys.length !== specifications.length) fail();
      return specifications.map(([name, axis]) => {
        const matches = keys.filter((curve: any) => Array.isArray(curve) && curve.length === 3 && curve[0] === name && curve[1] === axis);
        if (matches.length !== 1 || !Array.isArray(matches[0][2]) || matches[0][2].length !== frameCount) fail();
        return matches[0][2].map((key: any, frame: number) => {
          if (!Array.isArray(key) || key.length !== 2 || !Array.isArray(key[0]) || key[0].length !== 2 || key[0][0] !== frame + 1 || !Number.isFinite(key[0][1]) || key[1] !== 'BEZIER') fail();
          return key[0][1] as number;
        });
      });
    };
    const transform = channels(light.keys, [...[0, 1, 2].map(axis => ['location', axis] as [string, number]), ...(item.type === 'point' ? [] : [0, 1, 2, 3].map(axis => ['rotation_quaternion', axis] as [string, number]))]);
    const [energies] = channels(light.dataKeys, [['energy', 0]]);
    expected.forEach((pose, frame) => {
      // Energy F-curves store float32, then contract() rounds to five decimals.
      // Compare that exact representation, not an enlarged numeric tolerance.
      const energy = Number(Math.fround(pose.energy).toFixed(5));
      if (!equal(transform.slice(0, 3).map(values => values[frame]), pose.position) || energies[frame] !== energy) fail();
      if (item.type !== 'point') {
        const q = new THREE.Quaternion(transform[4][frame], transform[5][frame], transform[6][frame], transform[3][frame]);
        if (!equal(q.lengthSq(), 1)) fail();
        const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        const aim = new THREE.Vector3(...pose.target).sub(new THREE.Vector3(...pose.position)).normalize();
        if (!equal(direction.toArray(), aim.toArray())) fail();
        if (frame === 0) {
          const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...pose.position), q, new THREE.Vector3(1, 1, 1)).elements;
          if (!equal(light.matrix, [0, 1, 2, 3].map(row => [0, 1, 2, 3].map(column => matrix[column * 4 + row])))) fail();
        }
      } else if (frame === 0 && !equal(light.matrix, [[1, 0, 0, pose.position[0]], [0, 1, 0, pose.position[1]], [0, 0, 1, pose.position[2]], [0, 0, 0, 1]])) fail();
    });
  });
  const cameras = objects.filter(object => object.type === 'CAMERA');
  if (cameras.length !== 1 || cameras[0].name !== 'JarvisCamera' || cameras[0].sensor !== 'VERTICAL' || !Array.isArray(cameras[0].keys) || cameras[0].keys.length < 7 || !Array.isArray(manifest.cameraSamples) || manifest.cameraSamples.length !== (plan.durationSeconds ?? 4) * 24) fail();
  const activeCamera = plan.cameras?.find(camera => camera.id === plan.activeCameraId);
  const start = activeCamera ?? plan.camera ?? { position: [0, -10, 4] as [number, number, number], target: [0, 0, 0] as [number, number, number], fov: 40 };
  let followRotation: [number, number, number] = [0, 0, 0];
  manifest.cameraSamples.forEach((actual: any, index: number) => {
    const duration = plan.durationSeconds ?? 4, time = index / (duration * 24 - 1) * duration;
    const expected = sampleWebSceneCameraPath(start, activeCamera?.motion, time, duration);
    const subject = activeCamera?.motion?.follow && plan.objects[activeCamera.motion.follow.objectIndex];
    const motion = subject && plan.objectMotions?.find(item => item.bodyGroup === subject.bodyGroup);
    if (subject && motion) {
      const origin = plan.objects.find(item => item.bodyGroup === subject.bodyGroup)!.location;
      const pose = sampleWebSceneObjectMotion(motion, time, duration);
      followRotation = pose.rotation ?? followRotation;
      const offset = new THREE.Vector3(...subject.location).sub(new THREE.Vector3(...origin)).applyEuler(new THREE.Euler(...followRotation, 'XYZ')).add(new THREE.Vector3(...pose.location)).sub(new THREE.Vector3(...subject.location)).toArray();
      expected.position = expected.position.map((value, axis) => value + offset[axis]) as [number, number, number];
      expected.target = expected.target.map((value, axis) => value + offset[axis]) as [number, number, number];
    }
    if (!actual || !equal(actual.position, expected.position) || !equal(actual.target, expected.target) || !equal(actual.fov ?? 40, expected.fov ?? 40)) fail();
  });
  if (!Number.isFinite(cameras[0].lens) || cameras[0].lens <= 0 || !equal(cameras[0].matrix?.map((row: number[]) => row[3]).slice(0, 3), manifest.cameraSamples[0].position)) fail();
  return JSON.stringify(manifest);
}
