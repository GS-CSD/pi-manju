import { createHash } from 'node:crypto';
import { modelingScenePlanSchema, webModelingPlanSchema, type ModelingScenePlan, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { readMp4Metadata } from '../../mp4Metadata';

export const SCENE_RENDER_MAX_BYTES = 64 * 1024 * 1024;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .filter(([, item]) => item !== undefined).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}

/** Fingerprint the validated render input, not a model's description of its output. */
export function scenePlanFingerprint(plan: ModelingScenePlan): string {
  return createHash('sha256').update(canonical(modelingScenePlanSchema.parse(plan))).digest('hex');
}

export type SceneRenderEvidence = {
  version: 1;
  renderId: string;
  projectId: string;
  nodeId: string;
  engine: 'blender';
  createdAt: string;
  sceneHash: string;
  output: ReturnType<typeof readMp4Metadata> & { sha256: string; bytes: number; name: 'scene.mp4' };
  technicalValidation: 'passed';
  validationScope: 'container_metadata';
  decoding: 'not_performed';
  visualReview: 'not_performed';
};

/** Container metadata is technical evidence only; this does not decode or inspect pixels. */
export function buildSceneRenderEvidence(input: {
  renderId: string; projectId: string; nodeId: string; plan: WebModelingPlan; createdAt: string;
}, bytes: Buffer): SceneRenderEvidence {
  const plan = webModelingPlanSchema.parse(input.plan);
  const metadata = readMp4Metadata(bytes);
  const output = plan.output ?? { resolution: '720p', aspectRatio: '16:9' };
  let width = output.resolution === '1080p' ? 1920 : 1280;
  let height = output.resolution === '1080p' ? 1080 : 720;
  if (output.aspectRatio === '9:16') [width, height] = [height, width];
  if (output.aspectRatio === '1:1') width = height = Math.min(width, height);
  const duration = plan.durationSeconds ?? 4;
  if (metadata.width !== width || metadata.height !== height || Math.abs(metadata.durationSeconds - duration) > 1 / 24 + .001
    || metadata.frameCount !== duration * 24) throw Error('Blender 输出的尺寸、时长或帧数与场景计划不匹配，未应用。');
  return {
    version: 1, renderId: input.renderId, projectId: input.projectId, nodeId: input.nodeId, engine: 'blender',
    createdAt: input.createdAt, sceneHash: scenePlanFingerprint(plan),
    output: { ...metadata, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, name: 'scene.mp4' },
    technicalValidation: 'passed', validationScope: 'container_metadata', decoding: 'not_performed', visualReview: 'not_performed'
  };
}
