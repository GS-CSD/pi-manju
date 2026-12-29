import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { assertProductionNodeAllowed, blenderProductionCommandSchema, blenderProductionTaskSchema, sceneReviewPlanKey, webModelingPlanSchema, type BlenderProductionTask, type WebModelingPlan, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { createBlenderProductionService } from './blenderProductionService';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/).refine(value => value !== '.' && value !== '..');
const reference = z.object({ projectId: id, id }).strict();
const filenames = { blend: 'project.blend', png: 'preview.png', video: 'scene.mp4' } as const;
const prefix = '/api/jarvis/blender-production/';
const active = (task: BlenderProductionTask) => task.status === 'queued' || task.status === 'running';
export type PublicBlenderProductionTask = BlenderProductionTask & { plan?: WebModelingPlan };
const unavailable = () => Error('Blender 生产操作不可用，请核对项目版本、阶段批准和活动任务。');

/** Fixed host-owned files only. Reject links at every component, including storage parents. */
async function checkedFile(root: string, projectId: string, taskId: string, name: string) {
  const target = path.resolve(root, projectId, taskId, name), base = path.parse(target).root;
  let cursor = base;
  for (const part of target.slice(base.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part);
    const info = await lstat(cursor);
    if (info.isSymbolicLink() || (cursor !== target && !info.isDirectory())) throw unavailable();
  }
  if (path.relative(target, await realpath(target))) throw unavailable();
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const [info, current] = await Promise.all([handle.stat(), lstat(target)]);
    if (!info.isFile() || info.nlink !== 1 || info.ino !== current.ino || (process.platform !== 'win32' && info.dev !== current.dev) || current.isSymbolicLink()) throw unavailable();
    return handle;
  } catch (error) { await handle.close(); throw error; }
}

export function createBlenderProductionBridge(options: {
  directory: string;
  service: Pick<ReturnType<typeof createBlenderProductionService>, 'start' | 'get' | 'cancel'>;
  getProject(id: string): Promise<{ project: VideoProject } | undefined>;
  assertIdle(projectId: string): Promise<void>;
}) {
  let reserved = false;
  let current: { projectId: string; id: string } | undefined;
  async function refresh() {
    if (current) {
      const task = await options.service.get(current);
      if (!task || !active(task)) current = undefined;
    }
  }
  function watch() {
    const timer = setTimeout(() => { void refresh().catch(() => {}).finally(() => { if (current) watch(); }); }, 250);
    timer.unref();
  }
  async function lookup(raw: unknown) {
    const ref = reference.parse(raw);
    if (!(await options.getProject(ref.projectId))) throw unavailable();
    const rawTask = await options.service.get(ref);
    if (!rawTask) return undefined;
    const task = blenderProductionTaskSchema.parse(rawTask);
    if (task.id !== ref.id || task.projectId !== ref.projectId) throw unavailable();
    return task;
  }
  async function publish(raw: BlenderProductionTask): Promise<PublicBlenderProductionTask> {
    const task = blenderProductionTaskSchema.parse(raw);
    const result: PublicBlenderProductionTask = { id: task.id, projectId: task.projectId, nodeId: task.nodeId,
      planKey: task.planKey, action: task.action, status: task.status, progress: task.progress,
      createdAt: task.createdAt, updatedAt: task.updatedAt, message: `Blender production ${task.status}`,
      ...(task.error === undefined ? {} : { error: 'Blender 生产未完成；未发布失败产物。' }) };
    if (task.status === 'succeeded') {
      const file = await checkedFile(options.directory, task.projectId, task.id, 'plan.json');
      try {
        if ((await file.stat()).size > 8 * 1024 * 1024) throw unavailable();
        result.plan = webModelingPlanSchema.parse(JSON.parse(await file.readFile('utf8')));
        if(createHash('sha256').update(JSON.stringify(result.plan)).digest('hex')!==task.planKey)throw unavailable();
      } finally { await file.close(); }
      result.artifacts = {};
      for (const key of Object.keys(filenames) as (keyof typeof filenames)[]) {
        if (task.artifacts?.[key] === undefined) continue;
        const name = filenames[key];
        if (path.resolve(task.artifacts[key]!) !== path.resolve(options.directory, task.projectId, task.id, name)) throw unavailable();
        const artifact = await checkedFile(options.directory, task.projectId, task.id, name);
        await artifact.close();
        result.artifacts[key] = `${prefix}${task.projectId}/${task.id}/${name}`;
      }
    }
    if(task.status==='succeeded'&&task.artifacts?.frames){
      result.artifacts!.frames=[];
      for(const frame of task.artifacts.frames){
        const name=frame.frame===1?'preview.png':`preview-${String(frame.frame).padStart(4,'0')}.png`;
        if(path.resolve(frame.png)!==path.resolve(options.directory,task.projectId,task.id,name))throw unavailable();
        const file=await checkedFile(options.directory,task.projectId,task.id,name);await file.close();
        result.artifacts!.frames.push({...frame,png:`${prefix}${task.projectId}/${task.id}/${name}`});
      }
    }
    return result;
  }
  const safe = async <T>(fn: () => Promise<T>): Promise<T> => { try { return await fn(); } catch { throw unavailable(); } };
  return {
    isBusy: () => reserved || current !== undefined,
    api: {
      startBlenderProduction: (raw: import('@jarvis/runtime/videoStudio/browser').BlenderProductionCommand) => safe(async () => {
        const input = blenderProductionCommandSchema.parse(raw);
        if (reserved) throw unavailable();
        reserved = true;
        try {
          await refresh();
          if (current) throw unavailable();
          // Keep admission reserved across host checks; assertIdle checks other runtimes, not this bridge's isBusy().
          await options.assertIdle(input.projectId);
          const stored = await options.getProject(input.projectId), project = stored?.project;
          const node = project?.graph.nodes.find(item => item.id === input.nodeId);
          if (!project || project.headRevision !== input.baseRevision || node?.capabilityId !== 'model.generate'
            || node.capabilityVersion !== '1' || node.jobId || ['running', 'queued', 'retrying', 'paused'].includes(node.status)) throw unavailable();
          const savedPlan = webModelingPlanSchema.parse(node.params.modelingPlan);
          if (sceneReviewPlanKey(savedPlan) !== sceneReviewPlanKey(input.plan)) throw unavailable();
          assertProductionNodeAllowed(project, node.id);
          const task = await options.service.start(input);
          current = { projectId: task.projectId, id: task.id }; watch();
          return publish(task);
        } finally { reserved = false; }
      }),
      getBlenderProduction: (raw: { projectId: string; id: string }) => safe(async () => {
        const task = await lookup(raw); await refresh(); if (!task) throw unavailable(); return publish(task);
      }),
      cancelBlenderProduction: (raw: { projectId: string; id: string }) => safe(async () => {
        const found = await lookup(raw); if (!found) throw unavailable();
        const task = await options.service.cancel(reference.parse(raw)); await refresh(); if (!task) throw unavailable(); return publish(task);
      }),
    },
  };
}

/** Read-only same-origin delivery; caller paths and non-success task artifacts never authorize reads. */
export async function handleBlenderProductionArtifact(request: IncomingMessage, response: ServerResponse, expectedHost: string,
  directory: string, getTask: (ref: { projectId: string; id: string }) => Promise<PublicBlenderProductionTask | undefined>): Promise<void> {
  let disconnected = request.aborted || response.destroyed;
  let stream: ReturnType<Awaited<ReturnType<typeof open>>['createReadStream']> | undefined;
  const disconnect = () => { disconnected = true; stream?.destroy(); };
  response.on('close', disconnect);
  response.on('error', disconnect);
  request.on('aborted', disconnect);
  const cleanup = () => { response.off('close', disconnect); response.off('error', disconnect); request.off('aborted', disconnect); };
  const gone = () => disconnected || request.aborted || response.destroyed;
  const deny = (status: number) => { if (gone()) return; response.writeHead(status, { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); response.end(); };
  const match = /^\/api\/jarvis\/blender-production\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})\/(project\.blend|preview\.png|preview-[0-9]{4}\.png|scene\.mp4)$/.exec(request.url ?? '');
  if (!['GET', 'HEAD'].includes(request.method ?? '') || request.headers.host !== expectedHost
    || (request.headers.origin !== undefined && request.headers.origin !== `http://${expectedHost}`)
    || (request.headers['sec-fetch-site'] !== undefined && request.headers['sec-fetch-site'] !== 'same-origin')
    || !match) { deny(403); cleanup(); return; }
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const [, projectId, taskId, name] = match;
    reference.parse({ projectId, id: taskId });
    const task = await getTask({ projectId, id: taskId });
    if (gone()) return;
    const key = (Object.keys(filenames) as (keyof typeof filenames)[]).find(key => filenames[key] === name)!;
    if (!task || task.projectId !== projectId || task.id !== taskId || task.status !== 'succeeded'
      || !(key?task.artifacts?.[key] === `${prefix}${projectId}/${taskId}/${name}`:task.artifacts?.frames?.some(frame=>frame.png===`${prefix}${projectId}/${taskId}/${name}`))) { deny(404); return; }
    file = await checkedFile(directory, projectId, taskId, name);
    if (gone()) return;
    const info = await file.stat();
    if (gone()) return;
    const maximum = key === 'blend' ? 512 * 1024 * 1024 : (key === 'png'||!key) ? 64 * 1024 * 1024 : 256 * 1024 * 1024;
    if (!info.size || info.size > maximum) throw unavailable();
    response.writeHead(200, { 'content-type': (key === 'png'||!key) ? 'image/png' : key === 'video' ? 'video/mp4' : 'application/octet-stream',
      'content-length': info.size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
      ...(key === 'blend' ? { 'content-disposition': 'attachment; filename="project.blend"' } : {}) });
    if (request.method === 'HEAD') response.end();
    else {
      stream = file.createReadStream({ autoClose: false });
      for await (const bytes of stream) {
        if (gone()) break;
        if (!response.write(bytes)) await new Promise<void>(resolve => {
          const done = () => { response.off('drain', done); response.off('close', done); response.off('error', done); resolve(); };
          response.once('drain', done); response.once('close', done); response.once('error', done);
          // close may precede registration (including during authorization).
          if (gone()) done();
        });
        if (gone()) break;
      }
      if (!gone()) response.end();
    }
  } catch { if (!gone()) { if (!response.headersSent) deny(404); else response.destroy(); } }
  finally { stream?.destroy(); await file?.close().catch(() => {}); cleanup(); }
}
