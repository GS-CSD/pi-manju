import { createHash } from 'node:crypto';
import type { BlenderGatewayCaptureTarget, BlenderGatewayCameraSample, BlenderGatewayFrame, BlenderGatewayObservation, BlenderGatewayStatus } from './blenderGatewayTypes';
import { fingerprintGatewaySample, gatewayCaptureTargetSchema, parseGatewayObservation } from './blenderGatewayObservation';
import { validateGatewayCameraPng } from './blenderGatewayPng';

type Config = { endpoint: string; gatewayId: string; hostId: string; dshSessionId: string; agentId: string; sessionId: string; instanceId: string };
type Path = '/health' | '/doctor' | '/who' | '/frame.png?size=560' | '/view';
type ObjectValue = Record<string, unknown>;
const failure = () => new Error('Blender gateway observation unavailable or changed.');
const object = (value: unknown): ObjectValue => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw failure();
  return value as ObjectValue;
};
const timestamp = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw failure();
  return value;
};
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as ObjectValue)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

/** Read-only observer of a host-configured local gateway; never proves scene identity. */
export function createBlenderGatewayClient(config?: Config, opts?: { timeoutMs?: number }) {
  // Copy configuration: callers cannot change the destination/identity during an observation.
  const cfg = config ? { ...config } : undefined;
  const timeoutMs = opts?.timeoutMs ?? 5_000;
  let origin: string | undefined;
  let headers: Record<string, string> = {};
  try {
    if (!cfg || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/?$/.test(cfg.endpoint)) throw failure();
    const url = new URL(cfg.endpoint);
    if (Number(url.port) < 1 || Number(url.port) > 65535 || !url.port) throw failure();
    for (const value of Object.values(cfg)) if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value)) throw failure();
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw failure();
    origin = url.origin;
    headers = { 'x-dsh-host-id': cfg.hostId, 'x-dsh-session-id': cfg.dshSessionId, 'x-dsh-agent-id': cfg.agentId };
    // Validate header encoding now, without network activity.
    new Headers(headers);
  } catch { origin = undefined; }
  let busy = false;

  async function operation<T>(signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!origin || !cfg) throw failure();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, Math.min(15_000, timeoutMs * 3));
    try {
      controller.signal.throwIfAborted();
      return await run(controller.signal);
    } catch { throw failure(); }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }

  async function request(path: Path, parent: AbortSignal, target?: BlenderGatewayCaptureTarget): Promise<{ image: Buffer; metadata: string | null }> {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(Math.max(1, Math.min(15_000, Math.ceil(timeoutMs))))]);
    const response = await fetch(`${origin}${path}`, { method: target ? 'POST' : 'GET', headers: target ? { ...headers, 'content-type': 'application/json' } : headers, body: target ? JSON.stringify({ mode: 'camera', camera: target.camera, max_size: 560 }) : undefined, redirect: 'error', signal });
    const limit = path === '/frame.png?size=560' || path === '/view' ? 315_000 : 128_000;
    if (!response.ok || !response.body) { await response.body?.cancel(); throw failure(); }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      if (target && response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'image/png') throw failure();
      const declared = response.headers.get('content-length');
      if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) throw failure();
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.byteLength;
        if (length > limit) throw failure();
        chunks.push(part.value);
      }
      signal.throwIfAborted();
      return { image: Buffer.concat(chunks, length), metadata: response.headers.get('x-dsh-view') };
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  async function json(path: '/health' | '/doctor' | '/who', signal: AbortSignal) {
    return object(JSON.parse((await request(path, signal)).image.toString('utf8')));
  }
  async function snapshot(signal: AbortSignal): Promise<string> {
    if (!cfg) throw failure();
    const health = await json('/health', signal);
    const gateway = object(health.gateway);
    if (health.ok !== true || gateway.gatewayId !== cfg.gatewayId || gateway.hostId !== cfg.hostId) throw failure();
    const doctor = await json('/doctor', signal);
    const addon = object(doctor.addon);
    if (doctor.ok !== true || addon.kind !== 'ok' || addon.protocol !== 12 || addon.ready_instances !== 1 || addon.instanceId !== cfg.instanceId || addon.connected !== true || addon.ping !== true) throw failure();
    const who = await json('/who', signal);
    if (who.ok !== true || !Array.isArray(who.sessions)) throw failure();
    const matches = who.sessions.map(object).filter(session => session.id === cfg.sessionId);
    if (matches.length !== 1) throw failure();
    const session = matches[0];
    const owner = object(session.owner);
    if (session.instanceId !== cfg.instanceId || session.status !== 'ready' || session.paused !== false || session.activePy !== null || owner.hostId !== cfg.hostId || owner.dshSessionId !== cfg.dshSessionId || owner.agentId !== cfg.agentId || typeof owner.expiresInMs !== 'number' || !Number.isFinite(owner.expiresInMs) || owner.expiresInMs <= 0) throw failure();
    if (!('humanModified' in session) || (session.humanModified !== null && (typeof session.humanModified !== 'object' || Array.isArray(session.humanModified)))) throw failure();
    return sha(canonical({ gatewayId: gateway.gatewayId, hostId: gateway.hostId, startedAt: timestamp(gateway.startedAt), sessionId: session.id, instanceId: session.instanceId, status: session.status, createdAt: timestamp(session.createdAt), owner: { hostId: owner.hostId, dshSessionId: owner.dshSessionId, agentId: owner.agentId, claimedAt: timestamp(owner.claimedAt) }, paused: session.paused, activePy: session.activePy, humanModified: session.humanModified }));
  }

  async function status(): Promise<BlenderGatewayStatus> {
    let available = false;
    try { await operation(undefined, snapshot); available = true; } catch { /* Deliberately omit remote errors and local configuration. */ }
    return { configured: !!cfg, connected: available, captureAvailable: available, mode: 'read_only', arbitraryPython: false, message: available ? 'Read-only external viewport available; scene identity is unverified.' : 'Blender gateway observation unavailable.' };
  }
  async function capture(signal?: AbortSignal, target?: BlenderGatewayCaptureTarget): Promise<BlenderGatewayFrame> {
    // Validate and copy before any network request (including snapshot reads).
    const selected = target === undefined ? undefined : gatewayCaptureTargetSchema.parse(target);
    if (busy) throw new Error('Blender gateway observer busy.');
    busy = true;
    try {
      return await operation(signal, async combined => {
        const before = await snapshot(combined);
        const { image, metadata } = await request(selected ? '/view' : '/frame.png?size=560', combined, selected);
        const capturedAt = new Date().toISOString(); // Observer wall clock, not a Blender timestamp.
        if (image.length < 8 || !image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw failure();
        let sample: BlenderGatewayCameraSample | undefined;
        if (selected) {
          if (!metadata || metadata.length > 24_000) throw failure();
          const decoded = decodeURIComponent(metadata);
          if (decoded.length > 6_000) throw failure();
          const meta = object(JSON.parse(decoded));
          if (meta.mode !== 'camera' || meta.camera !== selected.camera || meta.frame !== selected.expectedFrame || (meta.fallback_from !== undefined && meta.fallback_from !== null)) throw failure();
          sample = { camera: selected.camera, frame: selected.expectedFrame, viewMatrix: meta.view_matrix as number[][], width: meta.width as number, height: meta.height as number, previewOnly: meta.preview_only as true, dofIgnored: meta.dof_ignored as boolean, motionBlurIgnored: meta.motion_blur_ignored as boolean };
          validateGatewayCameraPng(image, sample);
        }
        const after = await snapshot(combined);
        if (before !== after) throw failure();
        const dataUrl = `data:image/png;base64,${image.toString('base64')}`;
        if (dataUrl.length > 420_000) throw failure();
        const observation: BlenderGatewayObservation = { gatewayId: cfg!.gatewayId, sessionId: cfg!.sessionId, instanceId: cfg!.instanceId, stateHash: before, imageSha256: sha(image), capturedAt, sourceBinding: 'external_scene_unverified', sceneFingerprint: null, view: sample ? 'camera' : 'viewport', cameraAndTime: sample ? 'gateway_reported' : 'not_reported', ...(sample ? { sample } : {}) };
        if (sample) observation.sampleFingerprint = fingerprintGatewaySample(observation);
        return { dataUrl, observation: parseGatewayObservation(observation) };
      });
    } finally { busy = false; }
  }
  async function verify(observation: BlenderGatewayObservation, signal?: AbortSignal): Promise<void> {
    try { observation = parseGatewayObservation(observation); } catch { throw failure(); }
    if (!cfg || observation.gatewayId !== cfg.gatewayId || observation.sessionId !== cfg.sessionId || observation.instanceId !== cfg.instanceId) throw failure();
    const current = await capture(signal, observation.view === 'camera' ? { camera: observation.sample!.camera, expectedFrame: observation.sample!.frame } : undefined);
    if (current.observation.stateHash !== observation.stateHash || current.observation.imageSha256 !== observation.imageSha256 || current.observation.sampleFingerprint !== observation.sampleFingerprint) throw failure();
    // Equality only describes now. It cannot detect transient edits or prove scene binding.
  }
  return { status, capture, verify };
}
