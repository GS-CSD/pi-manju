import { publishedSceneMovie } from './sceneMovieDelivery';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, link, lstat, mkdir, open, opendir, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { z } from 'zod';
import { fullBlenderSceneSchema, sceneReviewContextKey, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { fullSceneRenderSettingsSchema as renderSettingsSchema } from './fullSceneRenderSettings';
import { fullSceneBudget, runFullSceneSandbox } from './fullSceneSandbox';
import { readMp4Metadata } from '../../mp4Metadata';
import { fullSceneBuildScript, fullSceneRenderScript, fullSceneMovieScript, fullSceneExceptionNames } from './fullSceneTemplates';
import type { FullSceneAsk, FullSceneJob, FullSceneLookup, FullSceneMovieJob, FullSceneRenderSettings, FullSceneReply, FullSceneReviewInput, FullSceneReviewResult, FullSceneServiceOptions, FullSceneStartInput, FullSceneTarget } from './fullSceneTypes';
export type * from './fullSceneTypes';
const hash = (x: string | Buffer) => createHash('sha256').update(x).digest('hex');
const safeId = (x: string) => { if (typeof x !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(x) || x === '.' || x === '..') throw Error('FULL_SCENE_INVALID_TARGET'); return x; };
const names = ['scene.blend', 'start.png', 'middle.png', 'end.png', 'camera-start.png', 'camera-middle.png', 'camera-end.png', 'start.jpg', 'middle.jpg', 'end.jpg'] as const;
type Record = { version: 1; job: FullSceneJob; hashes?: { [name: string]: string }; width?: number; height?: number; hostRender?: FullSceneRenderSettings; pairedCameraEvidence?: true };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/);
const reviewErrorCodes = ['PI_UNAVAILABLE','PI_NODE_VERSION','PI_MODEL_UNAVAILABLE','AGENT_ENGINE_UNSUPPORTED','AGENT_ROUTE_MISMATCH','PI_BUSY','PI_TIMEOUT','PI_CANCELLED','PI_REPLY_INVALID','CODEX_PROVIDER_ERROR','PI_RUNTIME_ERROR','DSH_UNAVAILABLE','DSH_NODE_VERSION','DSH_RUNTIME_ERROR'] as const;
const reviewErrorSchema = z.enum([...reviewErrorCodes, 'FULL_SCENE_FAILED','FULL_SCENE_CANCELLED','FULL_SCENE_REVIEW_TIMEOUT','FULL_SCENE_STALE_CONTEXT','FULL_SCENE_EVIDENCE_CHANGED','FULL_SCENE_INVALID_IMAGE','FULL_SCENE_INVALID_FILE','FULL_SCENE_INVALID_MANIFEST','FULL_SCENE_INVALID_REPLY','FULL_SCENE_UNSAFE_PATH','FULL_SCENE_INVALID_PLAN','FULL_SCENE_PERSISTENCE_FAILED']);
function reviewError(e: unknown) {
  const code = (e as { code?: unknown } | null)?.code;
  const parsed = reviewErrorSchema.safeParse(typeof code === 'string' && (reviewErrorCodes as readonly string[]).includes(code) ? code : publicError(e));
  return parsed.success ? parsed.data : 'FULL_SCENE_FAILED';
}
const countSchema = z.number().int().min(0).max(1_000_000);
const diagnosticSchema = z.object({ exception: z.enum(fullSceneExceptionNames), line: z.number().int().min(1).max(96_000).optional() }).strict();
const movieSchema = z.object({
  status: z.enum(['running','succeeded','failed','cancelled']), runId: z.string().regex(uuid), projectId: idSchema, nodeId: idSchema,
  video: z.string().max(1000).optional(), error: z.string().max(200).optional(), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
  evidence: z.object({ width: z.number().int().positive(), height: z.number().int().positive(), fps: z.number().positive(), frames: z.number().int().positive(), durationSeconds: z.number().positive(), bytes: z.number().int().positive().max(128*1024*1024), sha256: z.string().regex(/^[a-f0-9]{64}$/), inputBlendHash: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
});
const manifestSchema = z.object({
  movie: movieSchema.optional(),
  version: z.literal(1), job: z.object({
    id: z.string().regex(uuid), projectId: idSchema, nodeId: idSchema, baseRevision: z.string().min(1).max(200),
    planHash: z.string().regex(/^[a-f0-9]{64}$/), contextKey: z.string().max(2_000_000), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
    status: z.enum(['running','succeeded','failed','cancelled']), error: z.string().max(200).optional(),
    diagnostic: diagnosticSchema.extend({ stage: z.enum(['build','render']) }).optional(),
    files: z.object({ blend: z.string().max(1000), start: z.string().max(1000), middle: z.string().max(1000), end: z.string().max(1000), cameraStart: z.string().max(1000).optional(), cameraMiddle: z.string().max(1000).optional(), cameraEnd: z.string().max(1000).optional() }).optional(),
    statistics: z.object({ objects: countSchema, meshes: countSchema, materials: countSchema, lights: countSchema, cameras: countSchema }).optional(),
    renderSettings: renderSettingsSchema.optional(),
    movie: movieSchema.optional(),
    review: z.object({ requestId: idSchema, status: z.enum(['running','completed','failed','cancelled']), text: z.string().max(256_000).optional(), model: z.string().max(1000).optional(), engine: z.enum(['pi','codex','dsh']).optional(), createdAt: z.string().datetime(), request: z.string().max(12_000).optional(), errorCode: reviewErrorSchema.optional() }).optional(),
  }), hashes: z.record(z.string().regex(/^[a-f0-9]{64}$/)).optional(), width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), hostRender: renderSettingsSchema.optional(), pairedCameraEvidence: z.literal(true).optional(),
});
function parseRecord(data: Buffer): Record {
  try {
    const record = manifestSchema.parse(JSON.parse(data.toString()));
    if (record.movie && JSON.stringify(record.movie) !== JSON.stringify(record.job.movie)) throw Error('FULL_SCENE_INVALID_MANIFEST');
    return record;
  } catch { throw Error('FULL_SCENE_INVALID_MANIFEST'); }
}
async function safeDirectory(path: string, create = true) {
  const absolute = resolve(path); let cursor = parse(absolute).root;
  for (const segment of absolute.slice(cursor.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, segment);
    if (create) { try { await mkdir(cursor, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; } }
    const s = await lstat(cursor);
    if (s.isSymbolicLink() || !s.isDirectory() || await realpath(cursor) !== cursor) throw Error('FULL_SCENE_UNSAFE_PATH');
  }
  return absolute;
}
async function bytes(path: string, max: number) {
  const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { const s = await f.stat(); if (!s.isFile() || s.nlink !== 1 || s.size < 1 || s.size > max) throw Error('FULL_SCENE_INVALID_FILE'); return await f.readFile(); } finally { await f.close(); }
}
async function exclusive(path: string, data: string | Buffer) {
  const f = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await f.writeFile(data); await f.sync(); } finally { await f.close(); }
}
function pngSize(b: Buffer) {
  if (b.length < 33 || b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || b.toString('ascii', 12, 16) !== 'IHDR') throw Error('FULL_SCENE_INVALID_IMAGE');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
function jpegSize(b: Buffer) {
  if (b[0] !== 255 || b[1] !== 216 || b[b.length - 2] !== 255 || b[b.length - 1] !== 217) throw Error('FULL_SCENE_INVALID_IMAGE');
  for (let i = 2; i + 9 < b.length;) {
    if (b[i++] !== 255) throw Error('FULL_SCENE_INVALID_IMAGE');
    const marker = b[i++], length = b.readUInt16BE(i);
    if ([192, 193, 194].includes(marker)) return [b.readUInt16BE(i + 5), b.readUInt16BE(i + 3)];
    if (length < 2) break; i += length;
  }
  throw Error('FULL_SCENE_INVALID_IMAGE');
}
const publicError = (e: unknown) => e instanceof Error && /^FULL_SCENE_[A-Z_]+$/.test(e.message) ? e.message : 'FULL_SCENE_FAILED';
export function createFullSceneService(options: FullSceneServiceOptions) {
  const root = resolve(options.directory), executable = options.blenderPath ?? '/Applications/Blender.app/Contents/MacOS/Blender';
  const execute = options.execute ?? runFullSceneSandbox;
  const records = new Map<string, Record>(), active = new Map<string, AbortController>(), reviews = new Map<string, { cancelled: boolean; requestId: string; controller: AbortController }>();
  const movies = new Map<string, AbortController>();
  let persistence = Promise.resolve(), starting = false;
  let capabilityProbe: Promise<{ available: boolean; reason?: string }> | undefined;
  const dir = (p: string, r: string) => join(root, safeId(p), safeId(r));
  const current = async (p: string, n: string) => {
    safeId(p); safeId(n); const project = await options.getProject(p);
    if (!project || project.id !== p) throw Error('FULL_SCENE_STALE_CONTEXT');
    const node = project.graph.nodes.find(nod => nod.id === n);
    if (!node || node.capabilityId !== 'model.generate') throw Error('FULL_SCENE_STALE_CONTEXT');
    const parsed = fullBlenderSceneSchema.safeParse(node.params.modelingPlan);
    if (!parsed.success) throw Error('FULL_SCENE_INVALID_PLAN');
    const plan = parsed.data;
    try { return { project: structuredClone(project), plan, planHash: hash(sceneReviewPlanKey(plan)), contextKey: sceneReviewContextKey(project, n) }; }
    catch { throw Error('FULL_SCENE_STALE_CONTEXT'); }
  };
  async function check(job: FullSceneJob) {
    const c = await current(job.projectId, job.nodeId);
    if (c.project.headRevision !== job.baseRevision || c.planHash !== job.planHash || c.contextKey !== job.contextKey) throw Error('FULL_SCENE_STALE_CONTEXT');
    return c;
  }
  async function checkMovieRead(job: FullSceneJob) {
    const c = await current(job.projectId,job.nodeId);
    if (c.project.headRevision===job.baseRevision && c.planHash===job.planHash && c.contextKey===job.contextKey) return;
    if (!job.movie || !publishedSceneMovie(c.project,job,job.movie)) throw Error('FULL_SCENE_STALE_CONTEXT');
  }
  function persist(record: Record) {
    record.job.updatedAt = new Date().toISOString();
    const snapshot = JSON.stringify({ ...record, movie: record.job.movie }), path = dir(record.job.projectId, record.job.id);
    const task = persistence.catch(() => {}).then(async () => {
      await safeDirectory(path); await chmod(path, 0o700);
      const temporary = join(path, `manifest-${randomUUID()}.tmp`);
      await exclusive(temporary, snapshot); await rename(temporary, join(path, 'manifest.json'));
    });
    persistence = task; return task;
  }
  async function load(input: FullSceneTarget) {
    safeId(input.projectId); safeId(input.nodeId); safeId(input.runId);
    const key = `${input.projectId}/${input.runId}`;
    let record = records.get(key);
    if (!record) {
      const path = await safeDirectory(dir(input.projectId, input.runId), false);
      record = parseRecord(await bytes(join(path, 'manifest.json'), 2_000_000));
      if (record.job.id !== input.runId || record.job.projectId !== input.projectId || record.job.nodeId !== input.nodeId) throw Error('FULL_SCENE_INVALID_TARGET');
      if (record.job.status === 'running') { record.job.status = 'failed'; record.job.error = 'FULL_SCENE_INTERRUPTED'; }
      if (record.job.review?.status === 'running') record.job.review.status = 'failed';
      if (record.job.movie) {
        const movie = record.job.movie;
        if (movie.runId !== record.job.id || movie.projectId !== record.job.projectId || movie.nodeId !== record.job.nodeId) throw Error('FULL_SCENE_INVALID_MANIFEST');
        if (movie.status === 'running') { movie.status = 'failed'; movie.error = 'FULL_SCENE_INTERRUPTED'; }
        delete movie.video;
        if (movie.status === 'succeeded') {
          try { await checkMovieRead(record.job); await verifyMovie(record); movie.video = movieUrl(record.job); }
          catch { movie.status = 'failed'; movie.error = 'FULL_SCENE_EVIDENCE_CHANGED'; }
        }
      }
      // URLs are always host-derived, including recovery; never trust persisted caller paths.
      if (record.job.files) record.job.files = urls(record.job, record.pairedCameraEvidence === true);
      if (record.hostRender) record.job.renderSettings = structuredClone(record.hostRender);
      records.set(key, record); await persist(record);
    }
    if (record.job.nodeId !== input.nodeId) throw Error('FULL_SCENE_INVALID_TARGET');
    return record;
  }
  function urls(job: FullSceneJob, paired = job.renderSettings?.pairedCameraEvidence === true) {
    const base = `/api/jarvis/studio-media/${safeId(job.projectId)}/${safeId(job.id)}/`;
    return { blend: base + 'scene.blend', start: base + 'start.png', middle: base + 'middle.png', end: base + 'end.png', ...(paired ? { cameraStart: base + 'camera-start.png', cameraMiddle: base + 'camera-middle.png', cameraEnd: base + 'camera-end.png' } : {}) };
  }
  async function prepare(path: string) {
    await safeDirectory(path); await chmod(path, 0o700);
    for (const sub of ['source', 'build', 'render', 'build-home', 'build-tmp', 'render-home', 'render-tmp']) await safeDirectory(join(path, sub));
  }
  async function run(record: Record, controller: AbortController) {
    const job = record.job, path = dir(job.projectId, job.id);
    let stage: 'build' | 'render' = 'build';
    try {
      await prepare(path); await persist(record);
      const { plan } = await check(job);
      const source = join(path, 'source'), build = join(path, 'build'), render = join(path, 'render');
      const short = plan.output.resolution === '1080p' ? 1080 : 720;
      const [width, height] = plan.output.aspectRatio === '1:1' ? [short, short] : plan.output.aspectRatio === '9:16' ? [short, short * 16 / 9] : [short * 16 / 9, short];
      const last = plan.durationSeconds * plan.fps - 1;
      const frames = [0, Math.floor(last / 2), last];
      await exclusive(join(source, 'approved.py'), plan.script);
      await exclusive(join(source, 'build.py'), fullSceneBuildScript(join(source, 'approved.py'), join(build, 'scene.blend')));
      const common = { executable, signal: controller.signal, timeoutMs: Math.min(options.timeoutMs ?? 180_000, 600_000), maxBytes: 384 * 1024 * 1024 };
      await check(job); if (controller.signal.aborted) throw Error('FULL_SCENE_CANCELLED');
      await execute({ ...common, script: join(source, 'build.py'), readDirectories: [source], writeDirectory: build, home: join(path, 'build-home'), tmp: join(path, 'build-tmp') });
      await check(job); if (controller.signal.aborted) throw Error('FULL_SCENE_CANCELLED');
      await fullSceneBudget(build, common.maxBytes);
      const blend = await bytes(join(build, 'scene.blend'), 256 * 1024 * 1024);
      if (!blend.subarray(0, 7).equals(Buffer.from('BLENDER'))) throw Error('FULL_SCENE_INVALID_BLEND');
      await exclusive(join(path, 'scene.blend'), blend);
      record.hashes = { 'scene.blend': hash(blend) }; await persist(record);
      // The second sandbox cannot read the first process's writable directory or approved source.
      const sceneInput = await safeDirectory(join(path, 'scene-input'));
      await exclusive(join(sceneInput, 'scene.blend'), blend);
      const host = await safeDirectory(join(path, 'host-render'));
      await exclusive(join(host, 'render.py'), fullSceneRenderScript(join(sceneInput, 'scene.blend'), render, width, height, frames, plan.fps));
      await check(job); if (controller.signal.aborted) throw Error('FULL_SCENE_CANCELLED');
      stage = 'render';
      try {
        await execute({ ...common, script: join(host, 'render.py'), readDirectories: [host, sceneInput], writeDirectory: render, home: join(path, 'render-home'), tmp: join(path, 'render-tmp') });
      } finally {
        // Also retain observed author settings on renderer/OS/budget failures, without trusting them as success.
        try {
          const settings = renderSettingsSchema.parse(JSON.parse((await bytes(join(render, 'render-settings.json'), 32_000)).toString()));
          if (settings.inputBlendHash !== hash(blend)) throw Error('FULL_SCENE_EVIDENCE_CHANGED');
          record.hostRender = settings; job.renderSettings = structuredClone(settings);
        } catch { /* Mandatory validation below makes absent/forged observations fail closed. */ }
      }
      if (!record.hostRender) throw Error('FULL_SCENE_INVALID_RENDER_SETTINGS');
      if (record.hostRender.width !== width || record.hostRender.height !== height || record.hostRender.fps! / record.hostRender.fpsBase! !== plan.fps || record.hostRender.frameEnd! - record.hostRender.frameStart! + 1 !== plan.durationSeconds * plan.fps) throw Error('FULL_SCENE_SETTINGS_MISMATCH');
      await check(job); if (controller.signal.aborted) throw Error('FULL_SCENE_CANCELLED');
      await fullSceneBudget(render, common.maxBytes);
      record.hashes = { 'scene.blend': hash(blend) }; record.width = width; record.height = height; record.pairedCameraEvidence = true;
      for (const name of names.slice(1)) {
        const b = await bytes(join(render, name), name.endsWith('.jpg') ? 300_000 : 32 * 1024 * 1024);
        const [w, h] = name.endsWith('.png') ? pngSize(b) : jpegSize(b);
        if (name.endsWith('.png') ? w !== width || h !== height : w > 1280 || h > 720 || w < 1 || h < 1 || Math.abs(w / h - 2 * width / height) > 0.01) throw Error('FULL_SCENE_INVALID_IMAGE');
        await exclusive(join(path, name), b); record.hashes[name] = hash(b);
      }
      const stats = JSON.parse((await bytes(join(render, 'statistics.json'), 2048)).toString());
      for (const k of ['objects','meshes','materials','lights','cameras']) if (!Number.isSafeInteger(stats[k]) || stats[k] < 0 || stats[k] > 1_000_000) throw Error('FULL_SCENE_INVALID_STATISTICS');
      await fullSceneBudget(path, common.maxBytes);
      await check(job); if (controller.signal.aborted) throw Error('FULL_SCENE_CANCELLED');
      job.statistics = stats; job.files = urls(job); job.status = 'succeeded';
    } catch (e) {
      if (job.status !== 'cancelled') {
        job.status = 'failed'; job.error = publicError(e); delete job.files;
        try {
          const diagnostic = diagnosticSchema.extend({ code: z.enum(['FULL_SCENE_SETTINGS_MISMATCH','FULL_SCENE_DEVICE_UNAVAILABLE']).optional() }).parse(JSON.parse((await bytes(join(path, stage, 'diagnostic.json'), 1024)).toString()));
          const { code, ...location } = diagnostic; job.diagnostic = { stage, ...location }; if (code) job.error = code;
        }
        catch { /* Missing/forged/unsafe diagnostics never alter outcome or expose exception text. */ }
      }
    } finally {
      try { await persist(record); } finally { active.delete(job.id); }
    }
  }
  const movieUrl = (job: FullSceneJob) => `/api/jarvis/studio-media/${safeId(job.projectId)}/${safeId(job.id)}/scene.mp4`;
  async function verifyMovie(record: Record, candidate?: Buffer) {
    const job = record.job, settings = record.hostRender;
    if (job.status !== 'succeeded' || !settings || settings.inputBlendHash !== record.hashes?.['scene.blend']) throw Error('FULL_SCENE_NOT_READY');
    const path = await safeDirectory(dir(job.projectId, job.id), false);
    const blend = await bytes(join(path, 'scene.blend'), 256*1024*1024);
    if (hash(blend) !== settings.inputBlendHash) throw Error('FULL_SCENE_EVIDENCE_CHANGED');
    const data = candidate ?? await bytes(join(path, 'scene.mp4'), 128*1024*1024);
    let meta: ReturnType<typeof readMp4Metadata>;
    try { meta = readMp4Metadata(data, 128*1024*1024); } catch { throw Error('FULL_SCENE_INVALID_MOVIE'); }
    const fps = settings.fps! / settings.fpsBase!, frames = settings.frameEnd! - settings.frameStart! + 1;
    if (meta.width !== settings.width || meta.height !== settings.height || meta.frameCount !== frames || !Number.isFinite(fps) || Math.abs(meta.durationSeconds - frames/fps) > 0.001 || Math.abs(meta.frameCount/meta.durationSeconds-fps) > 0.001) throw Error('FULL_SCENE_SETTINGS_MISMATCH');
    const evidence = { width: meta.width, height: meta.height, fps, frames, durationSeconds: meta.durationSeconds, bytes: data.length, sha256: hash(data), inputBlendHash: hash(blend) };
    if (!candidate && JSON.stringify(evidence) !== JSON.stringify(job.movie?.evidence)) throw Error('FULL_SCENE_EVIDENCE_CHANGED');
    return evidence;
  }
  async function runMovie(record: Record, controller: AbortController) {
    const job = record.job, movie = job.movie!, path = dir(job.projectId, job.id);
    const budget = Math.max(1, Math.min(options.movieTimeoutMs ?? 1_200_000, 1_200_000));
    const deadline = Date.now() + budget;
    let timedOut = false, delivered = false;
    const delivery = join(path, `movie-delivery-${randomUUID()}.tmp`);
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, budget);
    const guard = async () => {
      await check(job);
      if (timedOut || Date.now() >= deadline) throw Error('FULL_SCENE_TIMEOUT');
      if (controller.signal.aborted || movie.status !== 'running') throw Error('FULL_SCENE_CANCELLED');
      const source = await bytes(join(path, 'scene.blend'), 256*1024*1024);
      if (hash(source) !== record.hashes?.['scene.blend']) throw Error('FULL_SCENE_EVIDENCE_CHANGED');
    };
    try {
      await persist(record); await guard();
      const settings = record.hostRender!;
      const workspace = await safeDirectory(join(path, 'movie-work'));
      const output = await safeDirectory(join(workspace, 'output'));
      const home = await safeDirectory(join(workspace, 'home')), tmp = await safeDirectory(join(workspace, 'tmp'));
      const host = await safeDirectory(join(path, 'host-movie')), source = await safeDirectory(join(path, 'movie-input'));
      const blend = await bytes(join(path, 'scene.blend'), 256*1024*1024);
      if (hash(blend) !== record.hashes?.['scene.blend']) throw Error('FULL_SCENE_EVIDENCE_CHANGED');
      await exclusive(join(source, 'input.blend'), blend);
      await exclusive(join(host, 'movie.py'), fullSceneMovieScript(join(source, 'input.blend'), output, settings.width, settings.height, settings.fps!/settings.fpsBase!, (settings.frameEnd!-settings.frameStart!+1)/(settings.fps!/settings.fpsBase!)));
      await guard();
      // Keep the movie reservation until the executor drains (including sandbox kill/close).
      // Abort requests termination; it must not release deletion/execution exclusion early.
      await execute({ executable, script: join(host, 'movie.py'), readDirectories: [host, source], writeDirectory: output, home, tmp, signal: controller.signal, timeoutMs: Math.max(1, deadline-Date.now()), maxBytes: 384*1024*1024 });
      await guard(); await fullSceneBudget(workspace, 384*1024*1024);
      const data = await bytes(join(output, 'scene.mp4'), 128*1024*1024);
      const evidence = await verifyMovie(record, data);
      await guard();
      // Publish a fully written host-owned file atomically, without replacing any existing delivery.
      await exclusive(delivery, data); await guard();
      await link(delivery, join(path, 'scene.mp4')); delivered = true;
      await rm(delivery); await guard();
      movie.evidence = evidence; movie.video = movieUrl(job); movie.status = 'succeeded';
    } catch (e) {
      if (movie.status !== 'cancelled') { movie.status = 'failed'; movie.error = timedOut ? 'FULL_SCENE_TIMEOUT' : publicError(e); }
      delete movie.video; delete movie.evidence;
      if (delivered) await rm(join(path, 'scene.mp4'), { force: true }).catch(() => {});
    } finally {
      clearTimeout(timer); movie.updatedAt = new Date().toISOString();
      await rm(delivery, { force: true }).catch(() => {});
      try { await persist(record); } catch {
        movie.status = 'failed'; movie.error = 'FULL_SCENE_PERSISTENCE_FAILED'; delete movie.video; delete movie.evidence;
        if (delivered) await rm(join(path, 'scene.mp4'), { force: true }).catch(() => {});
      }
      finally { movies.delete(job.id); }
    }
  }
  async function verifyImages(record: Record) {
    const path = await safeDirectory(dir(record.job.projectId, record.job.id), false);
    if (!record.hashes || !record.width || !record.height || !record.pairedCameraEvidence || !record.hostRender?.pairedCameraEvidence) throw Error('FULL_SCENE_INVALID_MANIFEST');
    const images: string[] = [];
    for (const name of names) {
      const b = await bytes(join(path, name), name.endsWith('.blend') ? 256 * 1024 * 1024 : name.endsWith('.jpg') ? 300_000 : 32 * 1024 * 1024);
      if (hash(b) !== record.hashes[name]) throw Error('FULL_SCENE_EVIDENCE_CHANGED');
      if (name.endsWith('.png')) { const [w,h] = pngSize(b); if (w !== record.width || h !== record.height) throw Error('FULL_SCENE_INVALID_IMAGE'); }
      if (name.endsWith('.jpg')) { const [w,h] = jpegSize(b); if (w > 1280 || h > 720 || w < 1 || h < 1 || Math.abs(w/h - 2 * record.width/record.height) > 0.01) throw Error('FULL_SCENE_INVALID_IMAGE'); images.push('data:image/jpeg;base64,' + b.toString('base64')); }
    }
    return images;
  }
  async function get(input: FullSceneTarget): Promise<FullSceneJob>;
  async function get(input: FullSceneLookup): Promise<FullSceneJob | undefined>;
  async function get(input: FullSceneLookup): Promise<FullSceneJob | undefined> {
    try {
      if (input.runId !== undefined) return structuredClone((await load({ ...input, runId: input.runId })).job);
      const c = await current(input.projectId, input.nodeId);
      const matches = (job: FullSceneJob) => job.projectId === input.projectId && job.nodeId === input.nodeId
        && job.contextKey === c.contextKey && job.baseRevision === c.project.headRevision && job.planHash === c.planHash;
      const candidates = new Map<string, FullSceneJob>();
      // Include reservations before the first manifest exists; disk snapshots must not replace live records.
      for (const record of records.values()) if (matches(record.job)) candidates.set(record.job.id, record.job);
      let projectPath: string | undefined;
      try { projectPath = await safeDirectory(join(root, safeId(input.projectId)), false); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      if (projectPath) {
        let scanned = 0;
        for await (const entry of await opendir(projectPath)) {
          if (++scanned > 1000) throw Error('FULL_SCENE_LOOKUP_LIMIT');
          if (!uuid.test(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
          try {
            const path = await safeDirectory(join(projectPath, entry.name), false);
            const record = parseRecord(await bytes(join(path, 'manifest.json'), 2_000_000));
            if (record.job.id === entry.name && matches(record.job) && !candidates.has(record.job.id)) candidates.set(record.job.id, record.job);
          } catch { /* Ignore incomplete, invalid or unsafe candidates; never follow symlinks. */ }
        }
      }
      const newest = [...candidates.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)
        || Number(active.has(b.id)) - Number(active.has(a.id)) || b.id.localeCompare(a.id))[0];
      if (!newest) return undefined;
      const record = await load({ projectId: input.projectId, nodeId: input.nodeId, runId: newest.id });
      await check(record.job);
      return structuredClone(record.job);
    } catch (e) { throw Error(publicError(e)); }
  }
  return {
    isBusy: () => starting || active.size > 0 || reviews.size > 0 || movies.size > 0,
    async startMovie(input: FullSceneTarget & { confirmedExecution: true }): Promise<FullSceneMovieJob> {
      if (input.confirmedExecution !== true) throw Error('FULL_SCENE_CONFIRMATION_REQUIRED');
      if (starting) throw Error('FULL_SCENE_BUSY');
      starting = true;
      try {
        const record = await load(input); await check(record.job);
        if (record.job.movie) {
          if (record.job.movie.status === 'succeeded') await verifyMovie(record);
          return structuredClone(record.job.movie);
        }
        if (active.size || reviews.size || movies.size) throw Error('FULL_SCENE_BUSY');
        if (record.job.status !== 'succeeded' || !record.hostRender?.inputBlendHash || record.hostRender.inputBlendHash !== record.hashes?.['scene.blend']) throw Error('FULL_SCENE_NOT_READY');
        await verifyImages(record);
        const now = new Date().toISOString();
        record.job.movie = { status: 'running', runId: input.runId, projectId: input.projectId, nodeId: input.nodeId, createdAt: now, updatedAt: now };
        const controller = new AbortController(); movies.set(input.runId, controller);
        void runMovie(record, controller).catch(() => { movies.delete(input.runId); });
        return structuredClone(record.job.movie);
      } catch (e) { throw Error(publicError(e)); } finally { starting = false; }
    },
    async getMovie(input: FullSceneTarget): Promise<FullSceneMovieJob | undefined> {
      const record = await load(input), movie = record.job.movie;
      if (movie?.status === 'succeeded') {
        try { await checkMovieRead(record.job); await verifyMovie(record); }
        catch (e) { movie.status = 'failed'; movie.error = publicError(e); delete movie.video; movie.updatedAt = new Date().toISOString(); await persist(record); }
      }
      return structuredClone(movie);
    },
    async cancelMovie(input: FullSceneTarget): Promise<FullSceneMovieJob | undefined> {
      const record = await load(input), movie = record.job.movie;
      if (movie?.status === 'running') { movie.status = 'cancelled'; delete movie.video; movie.updatedAt = new Date().toISOString(); movies.get(input.runId)?.abort(); await persist(record); }
      return structuredClone(movie);
    },
    async capabilities(): Promise<{ available: boolean; reason?: string }> {
      if (capabilityProbe) return capabilityProbe;
      // Real Blender + enforced sandbox probe; a missing executable or denied OS facility is not availability.
      const probe = join(root, `.full-scene-probe-${randomUUID()}`);
      capabilityProbe = (async () => { try {
        await prepare(probe);
        const source = join(probe, 'source', 'probe.py');
        const sentinel = join(probe, 'host-only-sentinel');
        await exclusive(sentinel, 'SELF_CREATED_NOT_A_SECRET');
        await exclusive(source, `import bpy, socket\nassert bpy.app.background\nr=bpy.context.scene.render\nr.engine='BLENDER_EEVEE' if bpy.app.version>=(5,0,0) else 'BLENDER_EEVEE_NEXT'\nif hasattr(bpy.context.scene,'eevee'): bpy.context.scene.eevee.taa_render_samples=64\nr.resolution_x=16\nr.resolution_y=16\nr.resolution_percentage=100\nr.filepath=${JSON.stringify(join(probe, 'build', 'probe.png'))}\ntry:\n open(${JSON.stringify(sentinel)}, 'rb').read()\nexcept PermissionError: pass\nelse: raise RuntimeError('file isolation unavailable')\ns=socket.socket()\ns.settimeout(1)\ntry:\n s.connect(('127.0.0.1',9))\nexcept PermissionError: pass\nelse: raise RuntimeError('network isolation unavailable')\nfinally: s.close()\nbpy.ops.render.render(write_still=True)\nwith open('verified','w') as f: f.write('verified')\n`);
        await runFullSceneSandbox({ executable, script: source, readDirectories: [dirname(source)], writeDirectory: join(probe, 'build'), home: join(probe, 'build-home'), tmp: join(probe, 'build-tmp'), signal: new AbortController().signal, timeoutMs: 20_000, maxBytes: 8 * 1024 * 1024 });
        if ((await bytes(join(probe, 'build', 'verified'), 100)).toString() !== 'verified') throw Error('FULL_SCENE_SANDBOX_UNAVAILABLE');
        return { available: true };
      } catch (e) { return { available: false, reason: publicError(e) }; }
      finally { await rm(probe, { recursive: true, force: true }).catch(() => {}); } })();
      try { return await capabilityProbe; } finally { capabilityProbe = undefined; }
    },
    async start(input: FullSceneStartInput): Promise<FullSceneJob> {
      if (input.confirmedExecution !== true) throw Error('FULL_SCENE_CONFIRMATION_REQUIRED');
      if (starting || active.size || reviews.size || movies.size) throw Error('FULL_SCENE_BUSY');
      starting = true;
      try {
      const c = await current(input.projectId, input.nodeId);
      if (c.project.headRevision !== input.baseRevision || c.planHash !== input.planHash) throw Error('FULL_SCENE_STALE_CONTEXT');
      const now = new Date().toISOString(), id = randomUUID();
      const record: Record = { version: 1, job: { id, projectId: input.projectId, nodeId: input.nodeId, baseRevision: input.baseRevision, planHash: input.planHash, contextKey: c.contextKey, createdAt: now, updatedAt: now, status: 'running' } };
      const controller = new AbortController(); active.set(id, controller); records.set(`${input.projectId}/${id}`, record);
      // Reservation happens before any await. Detached completion cannot overwrite cancellation.
      void run(record, controller).catch(() => { active.delete(id); });
      return structuredClone(record.job);
      } catch (e) { throw Error(publicError(e)); } finally { starting = false; }
    },
    get,
    /** Internal tool seam: task-level image consent is enforced by the orchestrator. */
    async capture(input: FullSceneTarget): Promise<{ job: FullSceneJob; imageDataUrls: string[] }> {
      const record = await load(input);
      await check(record.job);
      if (record.job.status !== 'succeeded') throw Error('FULL_SCENE_NOT_READY');
      const imageDataUrls = await verifyImages(record);
      await check(record.job);
      return { job: structuredClone(record.job), imageDataUrls };
    },
    async cancel(input: FullSceneTarget): Promise<FullSceneJob> {
      let record: Record;
      try { record = await load(input); } catch (e) { throw Error(publicError(e)); }
      const job = record.job;
      if (job.status === 'running') { job.status = 'cancelled'; active.get(job.id)?.abort(); }
      if (job.movie?.status === 'running') { job.movie.status = 'cancelled'; job.movie.updatedAt = new Date().toISOString(); movies.get(job.id)?.abort(); }
      const review = reviews.get(job.id);
      if (review) { review.cancelled = true; review.controller.abort(); if (job.review) job.review.status = 'cancelled'; try { options.cancelReview?.(review.requestId); } catch { /* host cancellation best effort; late completion remains suppressed */ } }
      try { await persist(record); } catch { throw Error('FULL_SCENE_PERSISTENCE_FAILED'); }
      return structuredClone(job);
    },
    async review(input: FullSceneReviewInput, ask: FullSceneAsk): Promise<FullSceneReviewResult> {
      if (input.confirmedImageInput !== true) throw Error('FULL_SCENE_IMAGE_CONFIRMATION_REQUIRED');
      safeId(input.requestId); safeId(input.runId);
      if (!['pi','codex','dsh'].includes(input.engine) || !input.model?.provider || !input.model?.id) throw Error('FULL_SCENE_INVALID_REVIEW');
      if (starting || active.size || reviews.size || movies.size) throw Error('FULL_SCENE_BUSY');
      if (input.automationReview !== undefined && input.automationReview !== true) throw Error('FULL_SCENE_INVALID_REVIEW');
      const claim = { cancelled: false, requestId: input.requestId, controller: new AbortController() }; reviews.set(input.runId, claim);
      let record: Record | undefined, ownsReview = false;
      try {
        record = await load(input); const job = record.job, c = await check(job);
        if (job.status !== 'succeeded') throw Error('FULL_SCENE_NOT_READY');
        // Persisted request claims make repeats fail even after restart or failed callbacks.
        await exclusive(join(dir(job.projectId, job.id), `review-${hash(input.requestId)}.claim`), input.requestId);
        // Preserve the full original settings in the manifest, but do not force
        // the model to echo hundreds of inactive properties in sourceRequest.
        const reviewSettingKeys=['view.view_transform','view.look','view.exposure','view.gamma','render.film_transparent','render.use_compositing','render.use_sequencer','render.use_motion_blur','render.motion_blur_shutter'];
        const hostRenderForReview=record.hostRender&&{...record.hostRender,original:Object.fromEntries(Object.entries(record.hostRender.original??{}).filter(([key])=>reviewSettingKeys.includes(key)))};
        const sourceSettingsVerified=Boolean(record.hostRender?.inputBlendHash && record.hostRender.inputBlendHash===record.hashes?.['scene.blend'] && record.hostRender.original?.['render.engine']===record.hostRender.engine);
        const fidelityStatement=sourceSettingsVerified?'这是按作者工程原始渲染设置生成的抽样视觉证据（实际引擎、设备、采样与帧号见 hostRender），不代表全片验收。':'这是旧版预演记录：宿主可能覆盖了引擎、采样等设置，未验证原始参数保留，不可用于同条件对比，也不代表全片验收。请仅评价可见画面并明确这一限制。';
        const request = (input.automationReview === true ? '自动复核：无待修问题时返回 clarification，message 末尾必须为 <FULL_SCENE_REVIEW_PASS>；没有 PASS 不是自动通过。' : '') + '请依据原项目目标复核这三张宿主实际 Blender 渲染帧（开始/中间/结束）。每张图左侧是仅为取证禁用 compositor/sequencer 的相机直出，右侧是保留作者 compositor/sequencer 的 beauty；必须结合左侧判断真实场景几何，不能仅凭右侧任意合成图认定几何正确。'+fidelityStatement+'完整程序在 project 快照 selectedNodeId 节点的 modelingPlan 中；请通过 studio_node_get 读取。不得执行程序。若需返修，只能通过 studio_canvas_draft 提案：首项 setBrief 原样保留原项目 brief，将 sourceRequest 绑定本次请求；此外仅允许一项 setNodeParams，且只能修改本节点的 modelingPlan，保留完整 version:2 Blender Python 程序。不得修改其他节点或参数，不自动应用或验收。\\n' + JSON.stringify({ nodeId: job.nodeId, baseRevision: job.baseRevision, planHash: job.planHash, hostRender: hostRenderForReview, briefSummary: JSON.stringify(c.project.brief).slice(0, 1200) });
        ownsReview = true;
        job.review = { requestId: input.requestId, status: 'running', createdAt: new Date().toISOString(), request, engine: input.engine, model: input.model.id };
        await persist(record); const imageDataUrls = await verifyImages(record); await check(job);
        if (claim.cancelled) throw Error('FULL_SCENE_CANCELLED');
        const reply = await new Promise<FullSceneReply>((resolve, reject) => {
          const abort = () => reject(Error('FULL_SCENE_CANCELLED'));
          claim.controller.signal.addEventListener('abort', abort, { once: true });
          const timer = setTimeout(() => {
            claim.cancelled = true;
            try { options.cancelReview?.(input.requestId); } catch { /* never expose host callback errors */ }
            cleanup(); reject(Error('FULL_SCENE_REVIEW_TIMEOUT'));
          }, Math.max(1,Math.min(options.reviewTimeoutMs ?? 660_000,900_000)));
          const cleanup = () => { clearTimeout(timer); claim.controller.signal.removeEventListener('abort', abort); claim.controller.signal.removeEventListener('abort', cleanup); };
          claim.controller.signal.addEventListener('abort', cleanup, { once: true });
          void Promise.resolve().then(() => {
            if (claim.cancelled) throw Error('FULL_SCENE_CANCELLED');
            return ask({ requestId: input.requestId, project: c.project, selectedNodeId: job.nodeId, request, imageDataUrls, engine: input.engine, model: input.model, thinkingLevel: input.thinkingLevel, modelingIteration: true });
          })
            .then(resolve, reject).finally(cleanup);
          if (claim.cancelled) { cleanup(); abort(); }
        });
        await check(job); if (claim.cancelled) throw Error('FULL_SCENE_CANCELLED'); await verifyImages(record);
        await check(job); if (claim.cancelled) throw Error('FULL_SCENE_CANCELLED');
        if (typeof reply.text !== 'string' || reply.text.length > 256_000) throw Error('FULL_SCENE_INVALID_REPLY');
        job.review.status = 'completed'; job.review.text = reply.text; await persist(record);
        return { request, reply, job: structuredClone(job) };
      } catch (e) {
        if (ownsReview && record?.job.review?.requestId === input.requestId) { record.job.review.status = claim.cancelled ? 'cancelled' : 'failed'; record.job.review.errorCode = reviewError(e); await persist(record); }
        throw Error(reviewError(e));
      } finally { reviews.delete(input.runId); }
    },
  };
}
