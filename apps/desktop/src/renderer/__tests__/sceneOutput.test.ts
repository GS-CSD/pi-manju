import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { fitSceneOutput, sceneOutputSize } from '../videoStudio/modeling/sceneOutput';
describe('fixed scene output', () => {
  it('keeps old plans unchanged and persists only supported output settings', () => {
    expect(webModelingPlanSchema.parse({ version: 1, objects: [] }).output).toBeUndefined();
    for (const aspectRatio of ['16:9', '9:16', '1:1'] as const) {
      for (const resolution of ['720p', '1080p'] as const) {
        const output = { aspectRatio, resolution };
        expect(webModelingPlanSchema.parse({ version: 1, objects: [], output }).output).toEqual(output);
      }
    }
    for (const output of [{ aspectRatio: '4:3', resolution: '720p' }, { aspectRatio: '16:9', resolution: '4k' }, { aspectRatio: '16:9', resolution: '720p', width: 1 }]) {
      expect(webModelingPlanSchema.safeParse({ version: 1, objects: [], output }).success).toBe(false);
    }
  });
  it('uses exact encoder dimensions while fitting the whole frame into either stage orientation', () => {
    expect(sceneOutputSize({ aspectRatio: '16:9', resolution: '720p' })).toEqual({ width: 1280, height: 720 });
    expect(sceneOutputSize({ aspectRatio: '9:16', resolution: '1080p' })).toEqual({ width: 1080, height: 1920 });
    expect(sceneOutputSize({ aspectRatio: '1:1', resolution: '1080p' })).toEqual({ width: 1080, height: 1080 });
    const portrait = sceneOutputSize({ aspectRatio: '9:16', resolution: '720p' });
    expect(fitSceneOutput(portrait, { width: 1000, height: 500 })).toEqual({ width: 281.25, height: 500 });
    expect(fitSceneOutput({ width: 1920, height: 1080 }, { width: 320, height: 600 })).toEqual({ width: 320, height: 180 });
    expect(portrait).toEqual({ width: 720, height: 1280 });
  });
});
