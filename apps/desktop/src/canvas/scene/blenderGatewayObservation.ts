import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { BlenderGatewayObservation } from './blenderGatewayTypes';

const cameraName = z.string().min(1).max(200).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/u);
const frame = z.number().int().min(-1_000_000).max(1_000_000);
export const gatewayCaptureTargetSchema = z.object({ camera: cameraName, expectedFrame: frame }).strict();
export const blenderGatewayCaptureTargetSchema = gatewayCaptureTargetSchema;

const sampleSchema = z.object({
  camera: cameraName, frame,
  viewMatrix: z.array(z.array(z.number().finite()).length(4)).length(4),
  width: z.number().int().positive().max(1600), height: z.number().int().positive().max(1600),
  previewOnly: z.literal(true), dofIgnored: z.boolean(), motionBlurIgnored: z.boolean(),
}).strict();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
// Gateway IDs are opaque identifiers, not project IDs or paths (GUI sessions use user-gui:<instanceId>).
const id = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const base = {
  gatewayId: id, sessionId: id, instanceId: id,
  stateHash: digest, imageSha256: digest, capturedAt: z.string().datetime(),
  sourceBinding: z.literal('external_scene_unverified'),
};
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
/** A camera sample digest is not a complete scene attestation. */
export function fingerprintGatewaySample(observation: Pick<BlenderGatewayObservation, 'gatewayId' | 'sessionId' | 'instanceId' | 'stateHash' | 'imageSha256' | 'sample'>): string {
  const { gatewayId, sessionId, instanceId, stateHash, imageSha256 } = observation;
  const sample = sampleSchema.parse(observation.sample);
  return createHash('sha256').update(canonical({ gatewayId, sessionId, instanceId, stateHash, imageSha256, sample })).digest('hex');
}
export const gatewayObservationSchema = z.discriminatedUnion('view', [
  z.object({ ...base, view: z.literal('viewport'), cameraAndTime: z.literal('not_reported'), sceneFingerprint: z.null().optional() }).strict(),
  z.object({ ...base, view: z.literal('camera'), cameraAndTime: z.literal('gateway_reported'), sceneFingerprint: z.null(), sampleFingerprint: digest, sample: sampleSchema }).strict(),
]).refine(value => {
  if (value.view !== 'camera') return true;
  // Zod can run refinements on dirty input; keep safeParse non-throwing.
  try { return value.sampleFingerprint === fingerprintGatewaySample(value); } catch { return false; }
}, { message: 'Invalid camera sample fingerprint' });
export function parseGatewayObservation(value: unknown): BlenderGatewayObservation {
  return gatewayObservationSchema.parse(value);
}
