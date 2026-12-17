import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
export type SceneOutput = NonNullable<WebModelingPlan['output']>;
export const defaultSceneOutput: SceneOutput = { aspectRatio: '16:9', resolution: '720p' };
export function sceneOutputSize(output: SceneOutput) {
  const short = output.resolution === '1080p' ? 1080 : 720;
  const long = short * 16 / 9;
  return output.aspectRatio === '1:1' ? { width: short, height: short }
    : output.aspectRatio === '9:16' ? { width: short, height: long } : { width: long, height: short };
}
/** Fit the whole frame into the stage without changing the render buffer or camera. */
export function fitSceneOutput(frame: { width: number; height: number }, stage: { width: number; height: number }) {
  const scale = Math.min(stage.width / frame.width, stage.height / frame.height);
  return { width: frame.width * scale, height: frame.height * scale };
}
