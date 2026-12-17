import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '../videoStudio/webModeling';

describe('scene object visibility and edit locks', () => {
  it('keeps corridor dimensions and optional titles while rejecting invalid geometry', () => {
    const input = { version: 1, title: '楼梯与走廊', objects: [{ name: 'floor', shape: 'cube', scale: [6, 14, .2] }] };
    expect(webModelingPlanSchema.parse(input)).toMatchObject(input);
    for (const value of [-1, 0, 101, Infinity]) expect(webModelingPlanSchema.safeParse({ ...input, objects: [{ ...input.objects[0], scale: [6, value, .2] }] }).success).toBe(false);
  });
  it('persists optional character binding and object prompt while keeping legacy objects valid', () => {
    const plan = webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'hero', shape: 'sphere', characterCardId: 'hero-main', prompt: '电影感角色外观与动作' }] });
    expect(plan.objects[0]).toMatchObject({ characterCardId: 'hero-main', prompt: '电影感角色外观与动作' });
    expect(webModelingPlanSchema.parse(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
    expect(webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'legacy', shape: 'cube' }] }).objects[0]).not.toHaveProperty('characterCardId');
  });
  it('retains flags across serialization without adding them to legacy objects', () => {
    const legacy = webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'old', shape: 'cube' }] });
    expect(legacy.objects[0]).not.toHaveProperty('hidden');
    expect(legacy.objects[0]).not.toHaveProperty('locked');
    const saved = webModelingPlanSchema.parse({ ...legacy, objects: [{ ...legacy.objects[0], hidden: true, locked: true }] });
    expect(webModelingPlanSchema.parse(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(saved.objects[0].bodyType).toBeUndefined();
  });
  it('rejects coerced flags and preserves physics events on hidden or locked bodies', () => {
    const plan = { version: 1, objects: [{ name: 'fruit', shape: 'sphere', bodyGroup: 'fruit', hidden: true, locked: true }], events: [{ time: 1, type: 'impulse', objectGroup: 'fruit', vector: [1, 0, 0] }] };
    expect(webModelingPlanSchema.parse(plan).events).toEqual(plan.events);
    for (const field of ['hidden', 'locked']) {
      for (const value of ['true', 1, null]) expect(webModelingPlanSchema.safeParse({ ...plan, objects: [{ ...plan.objects[0], [field]: value }] }).success).toBe(false);
    }
  });
});
