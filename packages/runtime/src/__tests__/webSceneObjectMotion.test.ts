import { describe, expect, it } from 'vitest';
import { sampleWebSceneObjectMotion, webModelingPlanSchema } from '../videoStudio/browser';

const base = {
  version: 1 as const,
  objects: [
    { name: 'hero', shape: 'cube' as const, location: [0, 0, 1] as [number, number, number], bodyGroup: 'hero', bodyType: 'dynamic' as const },
    { name: 'stairs', shape: 'cube' as const, location: [0, 4, -1] as [number, number, number], bodyType: 'fixed' as const }
  ],
  objectMotions: [{ bodyGroup: 'hero', easing: 'smooth' as const, keyframes: [
    { at: 0, location: [0, 0, 1] as [number, number, number] },
    { at: .5, location: [0, 2, .5] as [number, number, number] },
    { at: 1, location: [0, 6, 1] as [number, number, number] }
  ] }]
};

describe('web scene object motion', () => {
  it('accepts a grouped actor path and preserves it through serialization', () => {
    const plan = webModelingPlanSchema.parse(base);
    expect(plan.objectMotions?.[0].bodyGroup).toBe('hero');
    expect(webModelingPlanSchema.parse(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });

  it('rejects paths for missing groups, fixed groups, and unordered endpoints', () => {
    expect(webModelingPlanSchema.safeParse({ ...base, objectMotions: [{ ...base.objectMotions[0], bodyGroup: 'missing' }] }).success).toBe(false);
    expect(webModelingPlanSchema.safeParse({ ...base, objectMotions: [{ ...base.objectMotions[0], bodyGroup: 'stairs' }] }).success).toBe(false);
    expect(webModelingPlanSchema.safeParse({ ...base, objectMotions: [{ ...base.objectMotions[0], keyframes: [{ at: .2, location: [0, 0, 1] }, { at: 1, location: [0, 1, 1] }] }] }).success).toBe(false);
    expect(webModelingPlanSchema.safeParse({ ...base, objectMotions: [{ ...base.objectMotions[0], keyframes: [{ at: 0, location: [0, 0, 1] }, { at: .4, location: [0, 1, 1] }, { at: .4, location: [0, 2, 1] }, { at: 1, location: [0, 3, 1] }] }] }).success).toBe(false);
  });

  it('samples the actor path at normalized shot time', () => {
    const motion = webModelingPlanSchema.parse(base).objectMotions![0];
    expect(sampleWebSceneObjectMotion(motion, 0, 4).location).toEqual([0, 0, 1]);
    const midpoint = sampleWebSceneObjectMotion(motion, 2, 4).location;
    expect(midpoint[1]).toBeCloseTo(2, 5);
    expect(sampleWebSceneObjectMotion(motion, 4, 4).location).toEqual([0, 6, 1]);
  });
});
