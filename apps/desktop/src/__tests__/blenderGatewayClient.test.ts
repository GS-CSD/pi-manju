import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { validateGatewayCameraPng } from '../canvas/scene/blenderGatewayPng';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlenderGatewayClient } from '../canvas/scene/blenderGatewayClient';
import { fingerprintGatewaySample, gatewayCaptureTargetSchema, gatewayObservationSchema, parseGatewayObservation } from '../canvas/scene/blenderGatewayObservation';

function pngChunk(type: string, payload = Buffer.alloc(0)): Buffer {
  const chunk = Buffer.alloc(payload.length + 12);
  chunk.writeUInt32BE(payload.length, 0); chunk.write(type, 4); payload.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}
function cameraPng(width = 560, height = 315, channels = 4) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = channels === 4 ? 6 : 2;
  const scanlines = Buffer.alloc((width * channels + 1) * height);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const encode = (raw = scanlines, ihdr = header, compressed = deflateSync(raw)) => Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND')]);
  return { header, scanlines, signature, encode };
}

describe('read-only Blender gateway client (real loopback HTTP)', () => {
  let server: Server;
  let endpoint: string;
  let calls: string[];
  let health: any;
  let doctor: any;
  let who: any;
  let image: Buffer;
  let override: ((req: IncomingMessage, res: ServerResponse) => boolean) | undefined;
  const config = () => ({ endpoint, gatewayId: 'gateway', hostId: 'host', dshSessionId: 'dsh', agentId: 'agent', sessionId: 'session', instanceId: 'instance' });
  beforeEach(async () => {
    calls = [];
    override = undefined;
    health = { ok: true, gateway: { gatewayId: 'gateway', hostId: 'host', startedAt: 1 } };
    doctor = { ok: true, addon: { kind: 'ok', protocol: 12, ready_instances: 1, instanceId: 'instance', connected: true, ping: true } };
    who = { ok: true, sessions: [{ id: 'session', instanceId: 'instance', status: 'ready', createdAt: 2, owner: { hostId: 'host', dshSessionId: 'dsh', agentId: 'agent', claimedAt: 3, heartbeatAt: 4, expiresInMs: 1000 }, paused: false, activePy: null, humanModified: null }] };
    image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    server = createServer((req, res) => {
      calls.push(`${req.method} ${req.url}`);
      expect(req.headers['x-dsh-host-id']).toBe('host');
      expect(req.headers['x-dsh-session-id']).toBe('dsh');
      expect(req.headers['x-dsh-agent-id']).toBe('agent');
      if (override?.(req, res)) return;
      if (req.url === '/frame.png?size=560') { res.end(image); return; }
      const body = req.url === '/health' ? health : req.url === '/doctor' ? doctor : req.url === '/who' ? who : undefined;
      if (!body) { res.writeHead(404).end(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(body));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing port');
    endpoint = `http://127.0.0.1:${address.port}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  it('captures honestly, hashes the entire image, verifies by recapture, and only reads allowed paths', async () => {
    const client = createBlenderGatewayClient(config());
    expect(await client.status()).toMatchObject({ configured: true, connected: true, captureAvailable: true, mode: 'read_only', arbitraryPython: false });
    calls.length = 0;
    const frame = await client.capture();
    expect(calls).toEqual(['GET /health', 'GET /doctor', 'GET /who', 'GET /frame.png?size=560', 'GET /health', 'GET /doctor', 'GET /who']);
    expect(frame.observation).toMatchObject({ sourceBinding: 'external_scene_unverified', cameraAndTime: 'not_reported', view: 'viewport', imageSha256: createHash('sha256').update(image).digest('hex') });
    expect(Number.isFinite(Date.parse(frame.observation.capturedAt))).toBe(true);
    who.sessions[0].owner.heartbeatAt++;
    who.sessions[0].owner.expiresInMs--;
    who.sessions[0].lastActivityAt = 900;
    await expect(client.verify(frame.observation)).resolves.toBeUndefined();
    image[8]++;
    await expect(client.verify(frame.observation)).rejects.toThrow('unavailable or changed');
  });
  it.each(['http://localhost:1234', 'http://127.1:1234', 'http://2130706433:1234', 'https://127.0.0.1:1234', 'http://user@127.0.0.1:1234', 'http://127.0.0.1:1234/path', 'http://127.0.0.1:1234?x', 'http://127.0.0.1:1234#x', 'http://127.0.0.1:65536'])('rejects non-exact origin %s without requests', async bad => {
    const client = createBlenderGatewayClient({ ...config(), endpoint: bad });
    expect(await client.status()).toMatchObject({ captureAvailable: false });
    await expect(client.capture()).rejects.toThrow();
    expect(calls).toEqual([]);
  });
  it.each(['gateway', 'host', 'protocol', 'instance', 'connected', 'ping', 'count', 'session', 'duplicate', 'owner', 'expired', 'paused', 'activePy'])('fails closed for invalid %s', async invalid => {
    if (invalid === 'gateway') health.gateway.gatewayId = 'other';
    if (invalid === 'host') health.gateway.hostId = 'other';
    if (invalid === 'protocol') doctor.addon.protocol = 11;
    if (invalid === 'instance') doctor.addon.instanceId = 'other';
    if (invalid === 'connected') doctor.addon.connected = false;
    if (invalid === 'ping') doctor.addon.ping = false;
    if (invalid === 'count') doctor.addon.ready_instances = 2;
    if (invalid === 'session') who.sessions[0].id = 'other';
    if (invalid === 'duplicate') who.sessions.push(who.sessions[0]);
    if (invalid === 'owner') who.sessions[0].owner.dshSessionId = 'other';
    if (invalid === 'expired') who.sessions[0].owner.expiresInMs = 0;
    if (invalid === 'paused') who.sessions[0].paused = true;
    if (invalid === 'activePy') who.sessions[0].activePy = {};
    const client = createBlenderGatewayClient(config());
    expect(await client.status()).toMatchObject({ captureAvailable: false });
    await expect(client.capture()).rejects.toThrow();
    expect(calls).not.toContain('GET /frame.png?size=560');
  });
  it.each(['startedAt', 'createdAt', 'claimedAt', 'humanModified'])('rejects state changes during capture: %s', async field => {
    override = req => {
      if (req.url === '/frame.png?size=560') {
        if (field === 'startedAt') health.gateway.startedAt++;
        if (field === 'createdAt') who.sessions[0].createdAt++;
        if (field === 'claimedAt') who.sessions[0].owner.claimedAt++;
        if (field === 'humanModified') who.sessions[0].humanModified = { at: 4, objects: [{ name: 'Cube', revision: 1 }], collections: [] };
      }
      return false;
    };
    await expect(createBlenderGatewayClient(config()).capture()).rejects.toThrow();
  });
  it('never follows redirects and sanitizes remote errors', async () => {
    override = (_req, res) => { res.writeHead(302, { location: `${endpoint}/secret` }).end('private path'); return true; };
    const client = createBlenderGatewayClient(config());
    const status = await client.status();
    expect(status.captureAvailable).toBe(false);
    expect(JSON.stringify(status)).not.toMatch(/127|secret|private/);
    expect(calls).toEqual(['GET /health']);
  });
  it.each(['json', 'png', 'chunked'])('bounds streamed %s bodies', async kind => {
    override = (req, res) => {
      if ((kind === 'json' && req.url === '/health') || (kind !== 'json' && req.url === '/frame.png?size=560')) {
        if (kind === 'chunked') { res.write(Buffer.alloc(200_000)); res.end(Buffer.alloc(200_000)); }
        else res.end(Buffer.alloc(kind === 'json' ? 128_001 : 315_001));
        return true;
      }
      return false;
    };
    await expect(createBlenderGatewayClient(config()).capture()).rejects.toThrow();
  });
  it('rejects bad PNG signatures and data URLs exceeding the limit', async () => {
    image = Buffer.alloc(20);
    await expect(createBlenderGatewayClient(config()).capture()).rejects.toThrow();
    image = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(315_000 - 8)]);
    await expect(createBlenderGatewayClient(config()).capture()).rejects.toThrow();
  });
  it('cancels, times out, fails concurrent capture immediately, and recovers its busy gate', async () => {
    override = () => true;
    const client = createBlenderGatewayClient(config(), { timeoutMs: 50 });
    const controller = new AbortController();
    const pending = client.capture(controller.signal);
    await expect(client.capture()).rejects.toThrow('busy');
    controller.abort();
    await expect(pending).rejects.toThrow();
    await expect(client.capture()).rejects.toThrow();
    const preaborted = new AbortController(); preaborted.abort();
    const count = calls.length;
    await expect(client.capture(preaborted.signal)).rejects.toThrow();
    expect(calls.length).toBe(count);
    override = undefined;
    await expect(client.capture()).resolves.toHaveProperty('dataUrl');
  });
  function cameraFixture() {
    image = cameraPng().encode();
    const meta = { mode: 'camera', camera: '相机.001', frame: 42, view_matrix: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], width: 560, height: 315, preview_only: true, dof_ignored: false, motion_blur_ignored: true };
    const response: { header?: string; contentType: string } = { contentType: 'image/png' };
    const bodies: unknown[] = [];
    override = (req, res) => {
      if (req.url !== '/view') return false;
      let body = '';
      req.on('data', part => { body += part; });
      req.on('end', () => {
        bodies.push(JSON.parse(body));
        res.setHeader('content-type', response.contentType);
        res.setHeader('x-dsh-view', response.header ?? encodeURIComponent(JSON.stringify(meta)));
        res.end(image);
      });
      return true;
    };
    return { meta, response, bodies, target: { camera: meta.camera, expectedFrame: meta.frame } };
  }
  it('uses the fixed camera POST without seeking, binds metadata, and recaptures the same target', async () => {
    const { target, meta, bodies } = cameraFixture();
    const client = createBlenderGatewayClient(config());
    await client.status();
    expect(calls).toEqual(['GET /health', 'GET /doctor', 'GET /who']);
    calls.length = 0;
    const frame = await client.capture(undefined, target);
    expect(calls).toEqual(['GET /health', 'GET /doctor', 'GET /who', 'POST /view', 'GET /health', 'GET /doctor', 'GET /who']);
    expect(bodies).toEqual([{ mode: 'camera', camera: target.camera, max_size: 560 }]);
    expect(frame.observation).toMatchObject({ view: 'camera', cameraAndTime: 'gateway_reported', sceneFingerprint: null, sample: { camera: meta.camera, frame: 42, viewMatrix: meta.view_matrix, width: 560, height: 315, previewOnly: true, dofIgnored: false, motionBlurIgnored: true } });
    expect(frame.observation.sampleFingerprint).toBe(fingerprintGatewaySample(frame.observation));
    await expect(client.verify(frame.observation)).resolves.toBeUndefined();
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);
  });
  it.each(['frame', 'camera', 'matrix', 'pixels'])('rejects changed camera %s even with an unchanged session snapshot', async changed => {
    const { target, meta } = cameraFixture();
    const client = createBlenderGatewayClient(config());
    const first = await client.capture(undefined, target);
    if (changed === 'frame') meta.frame++;
    if (changed === 'camera') meta.camera = 'Other';
    if (changed === 'matrix') meta.view_matrix[0][3]++;
    if (changed === 'pixels') image = Buffer.concat([image, Buffer.from([1])]);
    await expect(client.verify(first.observation)).rejects.toThrow();
    if (changed === 'matrix') {
      const second = await client.capture(undefined, target);
      expect(second.observation.imageSha256).toBe(first.observation.imageSha256);
      expect(second.observation.sampleFingerprint).not.toBe(first.observation.sampleFingerprint);
    }
    expect(calls).not.toContain('GET /frame.png?size=560');
  });
  it.each(['viewport', 'camera'])('captures and verifies real colon-bearing GUI session IDs in %s mode', async view => {
    const { target } = cameraFixture();
    who.sessions[0].id = 'user-gui:instance';
    const client = createBlenderGatewayClient({ ...config(), sessionId: 'user-gui:instance' });
    const frame = await client.capture(undefined, view === 'camera' ? target : undefined);
    expect(frame.observation.sessionId).toBe('user-gui:instance');
    await expect(client.verify(frame.observation)).resolves.toBeUndefined();
  });
  it('fingerprints frame and camera identity even for identical PNG bytes', async () => {
    const { target, meta } = cameraFixture();
    const client = createBlenderGatewayClient(config());
    const first = await client.capture(undefined, target);
    meta.frame++; meta.camera = 'Camera.002';
    const second = await client.capture(undefined, { camera: meta.camera, expectedFrame: meta.frame });
    expect(second.observation.imageSha256).toBe(first.observation.imageSha256);
    expect(second.observation.sampleFingerprint).not.toBe(first.observation.sampleFingerprint);
  });
  it.each([
    { camera: '' }, { camera: 'a'.repeat(201) }, { camera: 'a\n' }, { camera: 'a\u0085' },
    { expectedFrame: 0.5 }, { expectedFrame: 1_000_001 }, { expectedFrame: -1_000_001 },
    { expectedFrame: Infinity }, { path: '/secret' }, { frame: 42 }, { extra: true },
  ])('rejects invalid target before networking: %j', async patch => {
    const target = { camera: 'Camera', expectedFrame: 42, ...patch };
    expect(gatewayCaptureTargetSchema.safeParse(target).success).toBe(false);
    await expect(createBlenderGatewayClient(config()).capture(undefined, target)).rejects.toThrow();
    expect(calls).toEqual([]);
  });
  it.each([-1_000_000, 1_000_000])('allows bounded integral frames %s and Unicode names', frame => {
    expect(gatewayCaptureTargetSchema.parse({ camera: '相机 / Camera.001', expectedFrame: frame }).expectedFrame).toBe(frame);
  });
  it.each([
    { mode: 'viewport' }, { camera: 'Other' }, { frame: 43 }, { frame: 42.1 },
    { view_matrix: [] }, { view_matrix: [[1, 2, 3, 4]] }, { view_matrix: Array(4).fill([1, 2, 3, null]) },
    { width: 0 }, { height: -1 }, { width: 1601 }, { height: 315.5 }, { width: '560' },
    { width: 559 }, { height: 314 }, { preview_only: false }, { dof_ignored: 0 },
    { motion_blur_ignored: null }, { fallback_from: 'viewport' }, { fallback_from: false }, { fallback_from: '' },
  ])('fails closed on camera metadata %j', async patch => {
    const { meta, target } = cameraFixture();
    Object.assign(meta, patch);
    await expect(createBlenderGatewayClient(config()).capture(undefined, target)).rejects.toThrow();
    expect(calls).not.toContain('GET /frame.png?size=560');
  });
  it.each(['missing', 'malformed', 'json', 'encoded-size', 'decoded-size', 'missing-field', 'content-type', 'signature-only', 'ihdr'])('rejects invalid camera response: %s', async kind => {
    const { target, response, meta } = cameraFixture();
    if (kind === 'missing') response.header = '';
    if (kind === 'malformed') response.header = '%ZZ';
    if (kind === 'json') response.header = encodeURIComponent('{');
    if (kind === 'encoded-size') response.header = '%20'.repeat(8_001);
    if (kind === 'decoded-size') response.header = encodeURIComponent(JSON.stringify({ ...meta, path: 'x'.repeat(6_001) }));
    if (kind === 'missing-field') { const { dof_ignored: _ignored, ...rest } = meta; response.header = encodeURIComponent(JSON.stringify(rest)); }
    if (kind === 'content-type') response.contentType = 'image/jpeg';
    if (kind === 'signature-only') image = image.subarray(0, 8);
    if (kind === 'ihdr') image.write('NOPE', 12);
    await expect(createBlenderGatewayClient(config()).capture(undefined, target)).rejects.toThrow();
    expect(calls).not.toContain('GET /frame.png?size=560');
  });
  it('ignores untrusted path and timing and permits only null/absent fallback', async () => {
    const { meta, target } = cameraFixture();
    Object.assign(meta, { path: '/private/file.png', ms: 'nonsense', fallback_from: null });
    const frame = await createBlenderGatewayClient(config()).capture(undefined, target);
    expect(JSON.stringify(frame.observation)).not.toMatch(/private|nonsense|fallback/);
  });
  it('requires the same session state before and after camera capture', async () => {
    const { target } = cameraFixture();
    const respond = override!;
    override = (req, res) => {
      if (req.url === '/view') who.sessions[0].humanModified = { revision: 1 };
      return respond(req, res);
    };
    await expect(createBlenderGatewayClient(config()).capture(undefined, target)).rejects.toThrow();
  });
  it('validates observation unions strictly and checks the computed camera fingerprint before recapture', async () => {
    const { target } = cameraFixture();
    const client = createBlenderGatewayClient(config());
    const { observation } = await client.capture(undefined, target);
    expect(parseGatewayObservation(observation)).toEqual(observation);
    for (const patch of [{ sampleFingerprint: '0'.repeat(64) }, { sceneFingerprint: '0'.repeat(64) }, { cameraAndTime: 'not_reported' }, { sample: { ...observation.sample, width: 561 } }, { sample: { ...observation.sample, viewMatrix: Array(4).fill([1, 2, 3, Infinity]) } }, { path: '/secret' }]) {
      const invalid = { ...observation, ...patch };
      expect(gatewayObservationSchema.safeParse(invalid).success).toBe(false);
      const count = calls.length;
      await expect(client.verify(invalid as typeof observation)).rejects.toThrow();
      expect(calls.length).toBe(count);
    }
    const { sample: _sample, sampleFingerprint: _fingerprint, sceneFingerprint: _scene, ...base } = observation;
    const legacy = { ...base, view: 'viewport', cameraAndTime: 'not_reported' };
    expect(gatewayObservationSchema.safeParse(legacy).success).toBe(true);
    expect(gatewayObservationSchema.safeParse({ ...legacy, sample: observation.sample }).success).toBe(false);
    expect(gatewayObservationSchema.safeParse({ ...legacy, gatewayId: '../path' }).success).toBe(false);
    expect(gatewayObservationSchema.safeParse({ ...legacy, capturedAt: 'yesterday' }).success).toBe(false);
  });
  it.each(['first24', 'chunk-header', 'chunk-body', 'no-iend', 'crc', 'deflate', 'scanline-short', 'scanline-long', 'filter', 'bomb', 'duplicate-header', 'duplicate-end', 'idat-order', 'missing-idat', 'interlace', 'color', 'depth', 'compression', 'filter-method', 'trailing-deflate', 'critical'])('rejects structurally invalid camera PNG: %s', async kind => {
    const { target } = cameraFixture();
    const png = cameraPng();
    const ihdr = pngChunk('IHDR', png.header);
    const idat = pngChunk('IDAT', deflateSync(png.scanlines));
    const iend = pngChunk('IEND');
    if (kind === 'first24') image = image.subarray(0, 24);
    if (kind === 'chunk-header') image = Buffer.concat([png.signature, ihdr.subarray(0, 6)]);
    if (kind === 'chunk-body') image = image.subarray(0, 40);
    if (kind === 'no-iend') image = image.subarray(0, -12);
    if (kind === 'crc') image[29] ^= 1;
    if (kind === 'deflate') image = png.encode(undefined, undefined, Buffer.from([1, 2, 3, 4]));
    if (kind === 'scanline-short') image = png.encode(png.scanlines.subarray(0, -1));
    if (kind === 'scanline-long') image = png.encode(Buffer.concat([png.scanlines, Buffer.from([0])]));
    if (kind === 'filter') { png.scanlines[560 * 4 + 1] = 5; image = png.encode(); }
    if (kind === 'bomb') image = png.encode(Buffer.alloc(33 * 1024 * 1024));
    if (kind === 'duplicate-header') image = Buffer.concat([png.signature, ihdr, ihdr, idat, iend]);
    if (kind === 'duplicate-end') image = Buffer.concat([image, iend]);
    if (kind === 'idat-order') image = Buffer.concat([png.signature, ihdr, idat, pngChunk('tEXt'), idat, iend]);
    if (kind === 'missing-idat') image = Buffer.concat([png.signature, ihdr, iend]);
    if (kind === 'interlace') { png.header[12] = 1; image = png.encode(); }
    if (kind === 'color') { png.header[9] = 3; image = png.encode(); }
    if (kind === 'depth') { png.header[8] = 16; image = png.encode(); }
    if (kind === 'compression') { png.header[10] = 1; image = png.encode(); }
    if (kind === 'filter-method') { png.header[11] = 1; image = png.encode(); }
    if (kind === 'trailing-deflate') image = png.encode(undefined, undefined, Buffer.concat([deflateSync(png.scanlines), Buffer.from([0])]));
    if (kind === 'critical') image = Buffer.concat([png.signature, ihdr, pngChunk('ABCD'), idat, iend]);
    expect(() => validateGatewayCameraPng(image, { width: 560, height: 315 })).toThrow();
    await expect(createBlenderGatewayClient(config()).capture(undefined, target)).rejects.toThrow();
    expect(calls).not.toContain('GET /frame.png?size=560');
  });
  it.each([3, 4])('accepts complete %s-channel PNGs with contiguous IDAT chunks and valid filters', channels => {
    const png = cameraPng(3, 5, channels);
    for (let row = 0; row < 5; row++) png.scanlines[row * (3 * channels + 1)] = row;
    const compressed = deflateSync(png.scanlines);
    const image = Buffer.concat([png.signature, pngChunk('IHDR', png.header), pngChunk('IDAT', compressed.subarray(0, 4)), pngChunk('IDAT', compressed.subarray(4)), pngChunk('IEND')]);
    expect(() => validateGatewayCameraPng(image, { width: 3, height: 5 })).not.toThrow();
    expect(() => validateGatewayCameraPng(image, { width: 4, height: 5 })).toThrow();
  });
  it('reports unconfigured service unavailable without networking', async () => {
    expect(await createBlenderGatewayClient().status()).toMatchObject({ configured: false, captureAvailable: false });
    expect(calls).toEqual([]);
  });
});
