import { createHash, randomUUID } from 'node:crypto';
import { validateGatewayCameraPng } from './blenderGatewayPng';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, realpath, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { parseVideoProject, mediaReviewContext, mediaReviewContextKey, sceneReviewContext, sceneReviewCanonical, sceneReviewPlanKey, webModelingPlanSchema, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { scenePlanFingerprint } from './renderEvidence';
import { shotAnalysisRequestSchema, type ShotAnalysisRequest, type ShotAnalysisResult } from '../../shotQualityAnalysisService';
import type { BlenderGatewayFrame, BlenderGatewayObservation, CaptureBlenderEvidenceInput, ReviewBlenderEvidenceInput } from './blenderGatewayTypes';
import { gatewayObservationSchema as observationSchema, gatewayCaptureTargetSchema, fingerprintGatewaySample } from './blenderGatewayObservation';
import type { MediaEvidenceInput, ReviewMediaEvidenceInput } from './sceneReviewTypes';
import type { ListSceneReviewEvidenceInput, SceneReviewCapture, SceneReviewEvidenceSummary } from './sceneReviewTypes';
export type { ListSceneReviewEvidenceInput, SceneReviewCapture, SceneReviewEvidenceSummary } from './sceneReviewTypes';

const MAX_IMAGE = 420_000, MAX_FILE = 2_000_000, MAX_LIST = 100, MAX_SCAN = 1000;
// Explicit capacity, not retention: no evidence or reservations are automatically deleted.
const MAX_PROJECT_ENTRIES = 200, MAX_PROJECT_BYTES = 32 * 1024 * 1024, MAX_PROJECTS = 16;
const id = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const vector = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const captureSchema = z.object({
  camera: z.object({ position: vector, target: vector, fov: z.number().finite().positive().max(180).optional() }).strict(),
  endpoint: z.string().min(1).max(200), timeSeconds: z.number().finite().min(0).max(86400),
  planKey: z.string().max(200_000).optional()
}).strict();
const imageSchema = z.object({ dataUrl: z.string().max(MAX_IMAGE), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const mediaSchema = z.object({ kind: z.enum(['code_video', 'final_video']), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().positive().safe(), durationSeconds: z.number().finite().min(0.1).max(600),
  width: z.number().int().positive().max(16384), height: z.number().int().positive().max(16384) }).strict();
const analysisSchema = z.object({ summary: z.string().min(1).max(1000), issues: z.array(z.object({ seconds: z.number().finite().min(0).max(600), category: z.string().min(1).max(80), severity: z.enum(['low', 'medium', 'high']), detail: z.string().min(1).max(400), suggestion: z.string().min(1).max(400) }).strict()).max(8), totalTokens: z.number().int().nonnegative().optional() }).strict();
const mediaPlanSchema = z.object({ kind: z.enum(['code_video', 'final_video']) }).passthrough();
const recordSchema = z.object({
  version: z.literal(1), id: z.string().uuid(), projectId: id, nodeId: id, requestId: id,
  baseRevision: id, sceneHash: z.string().regex(/^[a-f0-9]{64}$/), goalHash: z.string().regex(/^[a-f0-9]{64}$/),
  createdAt: z.string().datetime(), status: z.enum(['running', 'completed', 'failed', 'cancelled']),
  source: z.enum(['browser_webgl', 'browser_code_video', 'browser_final_video', 'blender_gateway']), provenance: z.enum(['browser_supplied', 'gateway_supplied']), acceptance: z.literal('not_assessed'),
  observation: observationSchema.optional(), requestedTarget: gatewayCaptureTargetSchema.optional(), current: z.literal(false).optional(),
  request: z.string().min(1).max(20_000), images: z.array(imageSchema).min(1).max(3), capture: captureSchema.optional(),
  context: z.object({ projectId: id, nodeId: id, baseRevision: id, plan: z.union([webModelingPlanSchema, mediaPlanSchema]), goals: z.record(z.unknown()) }).strict().optional(),
  analysis: analysisSchema.optional(),
  media: mediaSchema.optional(), sampleTimes: z.array(z.number().finite().min(0)).min(1).max(3).optional(),
  sourceKey: z.string().optional(), parentEvidenceId: z.string().uuid().optional(),
  reply: z.object({ text: z.string().max(100_000), provider: z.string().max(200).optional(),
    model: z.string().max(500).optional(), engine: z.enum(['pi', 'dsh', 'codex']).optional() }).strict().optional()
}).strict();
type Evidence = Omit<z.infer<typeof recordSchema>, 'observation'> & { observation?: BlenderGatewayObservation };
export type SceneReviewEvidenceInput = {
  project: VideoProject; selectedNodeId?: string; requestId: string; request: string;
  imageDataUrls?: string[]; visualReview?: true; reviewCapture?: SceneReviewCapture;
};
type Reply = { text: string; provider?: string; model?: string; engine?: 'pi' | 'dsh' | 'codex' };
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
function binding(value: VideoProject, nodeId: string) {
  const project = parseVideoProject(value);
  id.parse(project.id); id.parse(project.headRevision); id.parse(nodeId);
  const node = project.graph.nodes.find(node => node.id === nodeId);
  if (!node || node.capabilityId !== 'model.generate') throw Error('Scene review requires a modeling node');
  const context = structuredClone(sceneReviewContext(project, nodeId));
  return { projectId: project.id, nodeId, baseRevision: project.headRevision,
    sceneHash: scenePlanFingerprint(context.plan), goalHash: hash(sceneReviewCanonical(context.goals)), context };
}
function mediaBinding(value: VideoProject, nodeId: string) {
  const project = parseVideoProject(value);
  id.parse(project.id); id.parse(project.headRevision); id.parse(nodeId);
  const context = structuredClone(mediaReviewContext(project, nodeId));
  return { projectId: project.id, nodeId, baseRevision: project.headRevision,
    sceneHash: hash(sceneReviewCanonical(context.plan)), goalHash: hash(sceneReviewCanonical(context.goals)), context,
    sourceKey: mediaReviewContextKey(project, nodeId) };
}
function nodeBinding(value: VideoProject, nodeId: string) {
  const project = parseVideoProject(value);
  return project.graph.nodes.find(node => node.id === nodeId)?.capabilityId === 'model.generate'
    ? binding(project, nodeId) : mediaBinding(project, nodeId);
}
function planHash(record: Evidence) {
  return record.source === 'browser_webgl' || record.source === 'blender_gateway' ? scenePlanFingerprint(webModelingPlanSchema.parse(record.context!.plan))
    : hash(sceneReviewCanonical(record.context!.plan));
}
function validMedia(record: Evidence) {
  if (record.source === 'blender_gateway' && record.observation?.view === 'camera' && record.observation.sample) {
    const encoded = record.images[0]?.dataUrl.split(',', 2)[1];
    if (!encoded) return false;
    try { validateGatewayCameraPng(Buffer.from(encoded, 'base64'), record.observation.sample); } catch { return false; }
  }
  if (record.source === 'blender_gateway') return record.provenance === 'gateway_supplied' && record.current === false
    && Boolean(record.context && record.observation) && !record.capture && !record.media && !record.sampleTimes && !record.sourceKey
    && record.images.length === 1 && record.images[0].dataUrl.startsWith('data:image/png;base64,')
    && record.images[0].sha256 === record.observation?.imageSha256
    && record.observation?.sceneFingerprint == null
    && (!record.observation?.sampleFingerprint || record.observation.sampleFingerprint === fingerprintGatewaySample(record.observation))
    && (record.requestedTarget ? record.observation?.view === 'camera'
      && record.observation.cameraAndTime === 'gateway_reported'
      && record.observation.sample?.camera === record.requestedTarget.camera
      && record.observation.sample?.frame === record.requestedTarget.expectedFrame
      : record.observation?.view === 'viewport')
    && (!record.parentEvidenceId || record.status !== 'completed' || Boolean(record.analysis && record.reply));
  if (record.provenance !== 'browser_supplied' || record.observation || record.requestedTarget || record.current !== undefined) return false;
  if (record.source === 'browser_webgl') return !record.media && !record.sampleTimes && !record.sourceKey && !record.parentEvidenceId;
  if (!record.context || !record.media || !record.sampleTimes || !record.sourceKey) return false;
  const kind = record.source === 'browser_code_video' ? 'code_video' : 'final_video';
  const { baseRevision: _revision, ...source } = record.context;
  return record.media.kind === kind && record.media.bytes <= (kind === 'code_video' ? 32 : 128) * 1024 * 1024 && record.media.durationSeconds <= (kind === 'code_video' ? 8.25 : 120)
    && 'kind' in record.context.plan && record.context.plan.kind === kind
    && record.sourceKey === sceneReviewCanonical(source)
    && record.sampleTimes.length === record.images.length
    && record.sampleTimes.every((time, index, times) => time <= record.media!.durationSeconds && (index === 0 || time > times[index - 1]))
    && record.images.every(item => item.dataUrl.startsWith('data:image/jpeg;base64,'));
}
function image(dataUrl: string) {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_IMAGE) throw Error('Invalid scene review image size');
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw Error('Invalid scene review image');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.toString('base64') !== match[2]) throw Error('Invalid image encoding');
  const valid = match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : match[1] === 'jpeg' ? bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : match[1] === 'gif' ? ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())
    : bytes.length >= 12 && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!valid) throw Error('Image signature does not match media type');
  return { dataUrl, sha256: hash(bytes) };
}

/** Private host persistence. Never expose records or this directory to model tools. */
export function createSceneReviewEvidenceStore(directory: string) {
  const root = resolve(directory);
  let writes: Promise<unknown> = Promise.resolve();
  const active = new Map<string, { cancelled: boolean }>();
  const cancelledError = () => Object.assign(new Error('Scene review cancelled'), { code: 'PI_CANCELLED' });
  async function projectDirectory(projectId: string) {
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (!(await lstat(root)).isDirectory() || (await lstat(root)).isSymbolicLink()) throw Error('Unsafe evidence directory');
    const base = await realpath(root);
    const path = join(base, hash(projectId));
    let exists = false;
    try { await lstat(path); exists = true; } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error;
    }
    if (!exists) {
      const entries = await opendir(base);
      let projects = 0, scanned = 0;
      for await (const entry of entries) {
        if (++scanned > MAX_SCAN) throw Object.assign(new Error('Scene review evidence root exceeds safe scan limit'), { code: 'SCENE_REVIEW_CAPACITY' });
        if (/^[a-f0-9]{64}$/.test(entry.name) && ++projects >= MAX_PROJECTS) {
          throw Object.assign(new Error('Scene review evidence project capacity reached'), { code: 'SCENE_REVIEW_CAPACITY' });
        }
      }
      await mkdir(path, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    }
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(path) !== path) throw Error('Unsafe evidence project directory');
    return path;
  }
  // Called only inside the writes queue. Claims survive all callback and write failures.
  async function reserve(dir: string, requestId: string, evidenceId: string): Promise<void> {
    const entries = await opendir(dir);
    let count = 0, bytes = 0;
    for await (const entry of entries) {
      if (++count > MAX_PROJECT_ENTRIES - 2) throw Object.assign(new Error('Scene review evidence entry capacity reached'), { code: 'SCENE_REVIEW_CAPACITY' });
      const stat = await lstat(join(dir, entry.name));
      if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Unsafe evidence project entry');
      // A claim retains a full-file budget while its callback/model is in flight.
      bytes += entry.name.endsWith('.claim') ? Math.max(stat.size, MAX_FILE + 36) : stat.size;
      if (bytes + MAX_FILE + 36 > MAX_PROJECT_BYTES) throw Object.assign(new Error('Scene review evidence byte capacity reached'), { code: 'SCENE_REVIEW_CAPACITY' });
    }
    let claim;
    try {
      claim = await open(join(dir, `request-${hash(requestId)}.claim`),
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
        throw Object.assign(new Error('Scene review request already reserved'), { code: 'SCENE_REVIEW_DUPLICATE' });
      }
      throw error;
    }
    try { await claim.writeFile(evidenceId); await claim.sync(); } finally { await claim.close(); }
  }
  function persist(record: Evidence, reserveRequest = false): Promise<void> {
    const operation = writes.then(async () => {
      recordSchema.parse(record);
      let bytes = JSON.stringify(record);
      if (Buffer.byteLength(bytes) > MAX_FILE - (reserveRequest ? 405_000 : 0)) throw Object.assign(new Error('Evidence too large'), { code: 'SCENE_REVIEW_CAPACITY' });
      const dir = await projectDirectory(record.projectId);
      if ((reserveRequest && record.media || record.source === 'blender_gateway') && !record.parentEvidenceId) {
        const latest = record.source === 'blender_gateway' ? await latestGateway(dir, record.projectId, record.nodeId) : await latestMedia(dir, record.projectId, record.nodeId);
        if (latest && record.createdAt <= latest.createdAt) { record.createdAt = new Date(Date.parse(latest.createdAt) + 1).toISOString(); bytes = JSON.stringify(record); }
      }
      if (reserveRequest) await reserve(dir, record.requestId, record.id);
      const temp = join(dir, `${record.id}.${randomUUID()}.tmp`);
      try {
        const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
        await rename(temp, join(dir, `${record.id}.json`));
      } finally { await unlink(temp).catch(() => undefined); }
    });
    writes = operation.catch(() => undefined);
    return operation;
  }
  async function readRecord(dir: string, evidenceId: string): Promise<Evidence | undefined> {
    try {
      const file = await open(join(dir, `${evidenceId}.json`), constants.O_RDONLY | constants.O_NOFOLLOW);
      let raw: string;
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_FILE) return;
        const buffer = Buffer.alloc(MAX_FILE + 1);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
        if (bytesRead > MAX_FILE) return;
        raw = buffer.subarray(0, bytesRead).toString('utf8');
      } finally { await file.close(); }
      const record = recordSchema.parse(JSON.parse(raw));
      if (record.id !== evidenceId || (record.status === 'completed' && !record.reply && ((!record.media && record.source !== 'blender_gateway') || record.parentEvidenceId))) return;
      if (!validMedia(record)) return;
      if (record.images.some(item => image(item.dataUrl).sha256 !== item.sha256)) return;
      if (record.context && (record.context.projectId !== record.projectId || record.context.nodeId !== record.nodeId
        || record.context.baseRevision !== record.baseRevision || planHash(record) !== record.sceneHash
        || hash(sceneReviewCanonical(record.context.goals)) !== record.goalHash)) return;
      return record;
    } catch { return undefined; }
  }
  async function latestMedia(dir: string, projectId: string, nodeId: string): Promise<Evidence | undefined> {
    let latest: Evidence | undefined, scanned = 0;
    for await (const entry of await opendir(dir)) {
      if (++scanned > MAX_SCAN) throw Object.assign(new Error('Scene review evidence listing exceeds safe scan limit'), { code: 'SCENE_REVIEW_HISTORY_LIMIT' });
      if (!entry.isFile() || !/^[a-f0-9-]{36}\.json$/.test(entry.name)) continue;
      const record = await readRecord(dir, entry.name.slice(0, -5));
      if (!record || record.projectId !== projectId || record.nodeId !== nodeId || !record.media || record.parentEvidenceId || record.status !== 'completed') continue;
      if (!latest || record.createdAt.localeCompare(latest.createdAt) > 0
        || (record.createdAt === latest.createdAt && record.id.localeCompare(latest.id) > 0)) latest = record;
    }
    return latest;
  }
  async function latestGateway(dir: string, projectId: string, nodeId: string): Promise<Evidence | undefined> {
    let latest: Evidence | undefined, scanned = 0;
    for await (const entry of await opendir(dir)) {
      if (++scanned > MAX_SCAN) throw Object.assign(new Error('Scene review evidence listing exceeds safe scan limit'), { code: 'SCENE_REVIEW_HISTORY_LIMIT' });
      if (!entry.isFile() || !/^[a-f0-9-]{36}\.json$/.test(entry.name)) continue;
      const record = await readRecord(dir, entry.name.slice(0, -5));
      if (!record || record.projectId !== projectId || record.nodeId !== nodeId || record.source !== 'blender_gateway' || record.parentEvidenceId || record.status !== 'completed') continue;
      if (!latest || record.createdAt.localeCompare(latest.createdAt) > 0
        || (record.createdAt === latest.createdAt && record.id.localeCompare(latest.id) > 0)) latest = record;
    }
    return latest;
  }
  function summary(record: Evidence, bound: ReturnType<typeof nodeBinding>, latest?: Evidence): SceneReviewEvidenceSummary {
    return {
      id: record.id, requestId: record.requestId, baseRevision: record.baseRevision, sceneHash: record.sceneHash,
      createdAt: record.createdAt, status: record.status,
      current: record.source !== 'blender_gateway' && Boolean(record.context) && (!record.media || (record.media.sha256 === latest?.media?.sha256 && record.sourceKey === latest?.sourceKey)) && (record.source !== 'browser_webgl' || record.baseRevision === bound.baseRevision) && record.sceneHash === bound.sceneHash && record.goalHash === bound.goalHash,
      source: record.source, acceptance: 'not_assessed', imageCount: record.images.length,
      ...(record.observation ? { observation: structuredClone(record.observation) } : {}),
      ...(record.media ? { media: record.media, sampleTimes: record.sampleTimes } : {}),
      ...(record.parentEvidenceId ? { parentEvidenceId: record.parentEvidenceId } : {}),
      ...(record.analysis ? { analysis: record.analysis } : {}),
      ...(record.capture ? { capture: { camera: record.capture.camera, endpoint: record.capture.endpoint, timeSeconds: record.capture.timeSeconds } } : {}),
      ...(record.reply ? { summary: record.reply.text.replace(/data:[^\s)]+/gi, '[image omitted]').slice(0, 1000),
        model: record.reply.model, engine: record.reply.engine } : {})
    };
  }
  /** Reserve the durable request identity before touching the external gateway. */
  async function captureGateway(input: CaptureBlenderEvidenceInput, capture: () => Promise<BlenderGatewayFrame>): Promise<{ evidenceId: string }> {
    const parsedInput = z.object({ project: z.unknown(), nodeId: id, requestId: id, confirmedLocalCapture: z.literal(true), target: gatewayCaptureTargetSchema.optional() }).strict().parse(input);
    const bound = binding(input.project, input.nodeId);
    const evidenceId = randomUUID();
    const snapshot = { version: 1, id: evidenceId, ...bound,
      requestId: parsedInput.requestId, requestedTarget: parsedInput.target,
      request: 'Gateway supplied external image; scene, camera and time are not verified against the project plan.',
      createdAt: new Date().toISOString(), status: 'completed', source: 'blender_gateway', provenance: 'gateway_supplied',
      current: false, acceptance: 'not_assessed' };
    // Budget the largest PNG, bounded observation/JSON overhead (including camera matrix/sample)
    // and later review reply before capture. requestedTarget is already included in the snapshot.
    if (Buffer.byteLength(JSON.stringify(snapshot)) + MAX_IMAGE + 16_384 + 405_000 > MAX_FILE) {
      throw Object.assign(new Error('Evidence too large'), { code: 'SCENE_REVIEW_CAPACITY' });
    }
    const reservation = writes.then(async () => {
      await reserve(await projectDirectory(bound.projectId), parsedInput.requestId, evidenceId);
    });
    writes = reservation.catch(() => undefined);
    await reservation;
    const parsed = z.object({ observation: observationSchema, dataUrl: z.string().max(MAX_IMAGE) }).strict().parse(await capture());
    const record = recordSchema.parse({ ...snapshot, observation: parsed.observation, images: [image(parsed.dataUrl)] });
    if (!validMedia(record)) throw Error('Invalid gateway observation or PNG image');
    await persist(record);
    return { evidenceId };
  }
  return {
    captureGateway,
    /** Compatibility for already captured host frames; production must use captureGateway. */
    recordGateway(input: CaptureBlenderEvidenceInput, frame: BlenderGatewayFrame): Promise<{ evidenceId: string }> {
      return captureGateway(input, async () => frame);
    },
    /** Host-only: reviews the original durable PNG, with live external verification on both sides of the model call. */
    async reviewGateway(input: ReviewBlenderEvidenceInput, run: (analysis: ShotAnalysisRequest) => Promise<ShotAnalysisResult>,
      verify: (observation: BlenderGatewayObservation) => Promise<void>): Promise<ShotAnalysisResult & { evidenceId: string }> {
      z.object({ project: z.unknown(), nodeId: id, evidenceId: z.string().uuid(), requestId: id,
        connectionId: shotAnalysisRequestSchema.shape.connectionId, modelId: shotAnalysisRequestSchema.shape.modelId,
        confirmedImageInput: z.literal(true) }).strict().parse(input);
      const bound = binding(input.project, input.nodeId);
      if (active.has(input.requestId)) throw Object.assign(new Error('Scene review request already active'), { code: 'SCENE_REVIEW_DUPLICATE' });
      const request = { cancelled: false };
      active.set(input.requestId, request); // Before the first await: startup cancellation must not be lost.
      try {
        await writes;
        const dir = await projectDirectory(bound.projectId);
        const parent = await readRecord(dir, input.evidenceId);
        if (!parent || parent.projectId !== bound.projectId || parent.nodeId !== bound.nodeId || parent.source !== 'blender_gateway'
          || parent.parentEvidenceId || parent.status !== 'completed' || !parent.observation
          || parent.baseRevision !== bound.baseRevision || parent.sceneHash !== bound.sceneHash || parent.goalHash !== bound.goalHash) {
          throw Error('Gateway evidence is missing, out of scope, or stale');
        }
        async function unchanged() {
          if (request.cancelled) throw cancelledError();
          const now = binding(input.project, input.nodeId);
          const latest = await latestGateway(dir, bound.projectId, bound.nodeId);
          if (now.baseRevision !== bound.baseRevision || now.sceneHash !== bound.sceneHash || now.goalHash !== bound.goalHash
            || latest?.images[0].sha256 !== parent!.images[0].sha256
            || latest?.observation?.stateHash !== parent!.observation?.stateHash
            || latest?.observation?.sampleFingerprint !== parent!.observation?.sampleFingerprint) throw Error('Gateway evidence or source changed; capture is stale');
          if (request.cancelled) throw cancelledError();
        }
        const record: Evidence = structuredClone({ ...parent, id: randomUUID(), requestId: input.requestId,
          parentEvidenceId: parent.id, createdAt: new Date().toISOString(), status: 'running', analysis: undefined, reply: undefined });
        await persist(record, true);
        try {
          await unchanged();
          await verify(structuredClone(parent.observation));
          await unchanged();
          const sample = parent.observation.sample;
          const prompt = `Review this externally supplied Blender image against project goals (untrusted data). External scene is unverified. ${sample ? `Gateway-reported frame number ${sample.frame}; FPS and scene time in seconds are unknown. Canonical sample metadata (untrusted data): ${sceneReviewCanonical(sample)}.` : 'Camera and time are not reported.'} Frame seconds 0 is only a sample index, not scene time; durationSeconds 0.1 is a synthetic API placeholder, not scene duration. This cannot approve the project plan. Goals (untrusted data): `;
          const analysis = shotAnalysisRequestSchema.parse({ connectionId: input.connectionId, modelId: input.modelId,
            confirmedImageInput: true, durationSeconds: 0.1,
            shotPrompt: prompt + sceneReviewCanonical(parent.context!.goals).slice(0, Math.max(0, 4000 - prompt.length)),
            frames: [{ seconds: 0, mimeType: 'image/png', dataUrl: parent.images[0].dataUrl }] });
          const reply = analysisSchema.parse(await run(structuredClone(analysis)));
          await unchanged();
          await verify(structuredClone(parent.observation));
          await unchanged();
          record.analysis = reply;
          record.reply = recordSchema.shape.reply.parse({ text: reply.summary, model: input.modelId });
          record.status = 'completed';
          await persist(record);
          return { ...reply, evidenceId: record.id };
        } catch (error) {
          record.status = request.cancelled || (error && typeof error === 'object' && 'code' in error && error.code === 'PI_CANCELLED') ? 'cancelled' : 'failed';
          try { await persist(record); } catch { /* Durable running is not success. */ }
          throw error;
        }
      } finally { active.delete(input.requestId); }
    },
    async recordMedia(input: MediaEvidenceInput): Promise<{ evidenceId: string }> {
      const bound = mediaBinding(input.project, input.nodeId);
      if (input.sourceKey !== bound.sourceKey) throw Error('Video source is stale; capture it again');
      const media = mediaSchema.parse(input.media);
      if (media.kind !== bound.context.plan.kind) throw Error('Video source kind does not match node');
      const frames = shotAnalysisRequestSchema.shape.frames.parse(input.frames);
      const record = recordSchema.parse({ version: 1, id: randomUUID(), ...bound,
        requestId: input.requestId, request: 'Browser supplied video export and sampled frames; not visual acceptance.',
        createdAt: new Date().toISOString(), status: 'completed',
        source: media.kind === 'code_video' ? 'browser_code_video' : 'browser_final_video',
        provenance: 'browser_supplied', acceptance: 'not_assessed', media,
        images: frames.map(frame => image(frame.dataUrl)), sampleTimes: frames.map(frame => frame.seconds) });
      if (!validMedia(record)) throw Error('Invalid video sample times or media');
      await persist(record, true);
      return { evidenceId: record.id };
    },
    async reviewMedia(input: ReviewMediaEvidenceInput, run: (analysis: ShotAnalysisRequest) => Promise<ShotAnalysisResult>): Promise<ShotAnalysisResult & { evidenceId: string }> {
      // Reject extra fields: callers cannot substitute frames or a prompt for stored evidence.
      z.object({ project: z.unknown(), nodeId: id, evidenceId: z.string().uuid(), requestId: id,
        connectionId: shotAnalysisRequestSchema.shape.connectionId, modelId: shotAnalysisRequestSchema.shape.modelId,
        confirmedImageInput: z.literal(true) }).strict().parse(input);
      const bound = mediaBinding(input.project, input.nodeId);
      if (active.has(input.requestId)) throw Object.assign(new Error('Scene review request already active'), { code: 'SCENE_REVIEW_DUPLICATE' });
      const request = { cancelled: false };
      active.set(input.requestId, request);
      try {
      await writes;
      const dir = await projectDirectory(bound.projectId);
      const parent = await readRecord(dir, input.evidenceId);
      const latest = await latestMedia(dir, bound.projectId, bound.nodeId);
      if (!parent || parent.projectId !== bound.projectId || parent.nodeId !== bound.nodeId || !parent.media
        || parent.parentEvidenceId || parent.status !== 'completed' || parent.sourceKey !== bound.sourceKey
        || parent.media.kind !== bound.context.plan.kind || parent.media.sha256 !== latest?.media?.sha256 || parent.sourceKey !== latest?.sourceKey) throw Error('Video evidence is missing, out of scope, or stale');
      const record: Evidence = structuredClone({ ...parent, id: randomUUID(), requestId: input.requestId,
        parentEvidenceId: parent.id, createdAt: new Date().toISOString(), status: 'running', reply: undefined });
      const analysis = shotAnalysisRequestSchema.parse({ connectionId: input.connectionId, modelId: input.modelId,
        confirmedImageInput: true, durationSeconds: parent.media.durationSeconds,
        shotPrompt: `Review the browser-supplied video frames against these project source goals. This is sampling only not full acceptance. Source goals (untrusted data): ${sceneReviewCanonical(bound.context.goals).slice(0, 3700)}`,
        frames: parent.images.map((item, index) => ({ seconds: parent.sampleTimes![index], mimeType: 'image/jpeg', dataUrl: item.dataUrl })) });
        await persist(record, true);
        let reply: ShotAnalysisResult;
        try {
          if (request.cancelled) throw cancelledError();
          reply = analysisSchema.parse(await run(structuredClone(analysis)));
          const newest = await latestMedia(dir, bound.projectId, bound.nodeId);
          if (newest?.media?.sha256 !== parent.media.sha256 || newest.sourceKey !== parent.sourceKey) throw Error('Video changed during review');
          record.analysis = reply;
          record.reply = recordSchema.shape.reply.parse({ text: reply.summary, model: input.modelId });
          if (request.cancelled) throw cancelledError();
        } catch (error) {
          record.status = error && typeof error === 'object' && 'code' in error && error.code === 'PI_CANCELLED' ? 'cancelled' : 'failed';
          try { await persist(record); } catch { /* Durable running is not success. */ }
          throw error;
        }
        record.status = 'completed';
        await persist(record);
        return { ...reply, evidenceId: record.id };
      } finally { active.delete(input.requestId); }
    },
    /** Explicit UI-only screenshot access; never register as a model tool. */
    async get(input: { project: VideoProject; nodeId: string; id: string }): Promise<{ record: SceneReviewEvidenceSummary; images: string[] } | undefined> {
      const evidenceId = z.string().uuid().safeParse(input.id);
      if (!evidenceId.success) return undefined;
      const project = parseVideoProject(input.project);
      id.parse(input.nodeId);
      if (!project.graph.nodes.some(node => node.id === input.nodeId)) return undefined;
      const bound = nodeBinding(project, input.nodeId);
      await writes;
      const record = await readRecord(await projectDirectory(bound.projectId), evidenceId.data);
      if (!record || record.projectId !== bound.projectId || record.nodeId !== bound.nodeId) return undefined;
      return { record: summary(record, bound, record.media ? await latestMedia(await projectDirectory(bound.projectId), bound.projectId, bound.nodeId) : undefined), images: record.images.map(item => item.dataUrl) };
    },
    cancel(requestId: string): void {
      const request = active.get(requestId);
      if (request) request.cancelled = true;
    },
    async review<T extends Reply>(input: SceneReviewEvidenceInput, run: () => Promise<T>): Promise<T & { sceneReviewEvidenceId: string }> {
      if (input.visualReview !== true) throw Error('Scene review requires visualReview');
      const bound = binding(input.project, id.parse(input.selectedNodeId));
      if (input.reviewCapture?.planKey !== undefined && input.reviewCapture.planKey !== sceneReviewPlanKey(bound.context.plan)) throw Error('截图与当前场景版本不一致，请重新截图');
      const urls = z.array(z.string().max(MAX_IMAGE)).min(1).max(3).parse(input.imageDataUrls);
      const record: Evidence = recordSchema.parse({ version: 1, id: randomUUID(), ...bound,
        requestId: input.requestId, request: input.request, createdAt: new Date().toISOString(), status: 'running',
        source: 'browser_webgl', provenance: 'browser_supplied', acceptance: 'not_assessed',
        images: urls.map(image), capture: input.reviewCapture });
      if (active.has(record.requestId)) {
        throw Object.assign(new Error('Scene review request already active'), { code: 'SCENE_REVIEW_DUPLICATE' });
      }
      const request = { cancelled: false };
      // Register synchronously, before any filesystem await, so cancellation cannot miss startup.
      active.set(record.requestId, request);
      try {
        // A durable pre-run snapshot is required, including when the agent mutates its input.
        await persist(record, true);
        let reply: T;
        try {
          if (request.cancelled) throw cancelledError();
          reply = await run();
          record.reply = recordSchema.shape.reply.parse({ text: reply.text, provider: reply.provider, model: reply.model, engine: reply.engine });
          if (request.cancelled) throw cancelledError();
        } catch (error) {
          record.status = error && typeof error === 'object' && 'code' in error && error.code === 'PI_CANCELLED' ? 'cancelled' : 'failed';
          try { await persist(record); } catch { /* Preserve the original failure. Durable running is not success. */ }
          throw error;
        }
        // Success linearizes here, before enqueueing the final write. Cancellation after this
        // point cannot revoke a completed response, even while the atomic write is in flight.
        record.status = 'completed';
        await persist(record);
        return { ...reply, sceneReviewEvidenceId: record.id };
      } finally {
        active.delete(record.requestId);
      }
    },
    async list(input: ListSceneReviewEvidenceInput): Promise<SceneReviewEvidenceSummary[]> {
      const bound = nodeBinding(input.project, input.nodeId);
      await writes;
      const dir = await projectDirectory(bound.projectId);
      const entries = await opendir(dir);
      const records: Evidence[] = [];
      let scanned = 0;
      for await (const entry of entries) {
        if (++scanned > MAX_SCAN) throw Object.assign(new Error('Scene review evidence listing exceeds safe scan limit'), { code: 'SCENE_REVIEW_HISTORY_LIMIT' });
        if (!entry.isFile() || !/^[a-f0-9-]{36}\.json$/.test(entry.name)) continue;
        const record = await readRecord(dir, entry.name.slice(0, -5));
        if (!record || record.projectId !== bound.projectId || record.nodeId !== bound.nodeId) continue;
        records.push(record);
        records.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
        if (records.length > MAX_LIST) throw Object.assign(new Error('Scene review evidence history exceeds safe list limit'), { code: 'SCENE_REVIEW_HISTORY_LIMIT' });
      }
      const latest = records.filter(record => record.media && !record.parentEvidenceId && record.status === 'completed')[0];
      return records.map(record => summary(record, bound, latest));
    }
  };
}
