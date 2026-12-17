import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { canManipulateSceneObject, copySceneObjects, sceneCopyProblem } from '../videoStudio/modeling/sceneObjects';

const parse = (objects: unknown[]) => webModelingPlanSchema.parse({ version: 1, objects }).objects;

describe('copying scene selections', () => {
  it('copies a locked hidden object into a visible independent editable object without mutating the source', () => {
    const objects = parse([{ name: 'prop', shape: 'cube', hidden: true, locked: true }]), before = JSON.stringify(objects);
    const result = copySceneObjects(objects, 0, undefined), copy = result.objects[1];
    expect(copy).toMatchObject({ name: 'prop 副本 1', location: [1.5, 0, 0], hidden: false, locked: false });
    expect(canManipulateSceneObject(objects[0])).toBe(false);
    expect(canManipulateSceneObject(copy)).toBe(true);
    copy.scale[0] = 2;
    expect(JSON.stringify(objects)).toBe(before);
    expect(result.selected).toBe(1);
    expect(result.events).toBeUndefined();
  });
  it('duplicates every compound piece and its impulses into an independent group', () => {
    const objects = parse([{ name: 'fruit', shape: 'apple', bodyGroup: 'fruit', location: [0, 0, 3] }, { name: 'stem', shape: 'cylinder', bodyGroup: 'fruit', location: [0, 0, 4] }, { name: 'floor', shape: 'cube', bodyType: 'fixed' }]);
    const events = [{ time: 1, type: 'impulse' as const, objectGroup: 'fruit', vector: [1, 0, 0] as [number, number, number] }];
    const before = JSON.stringify({ objects, events }), result = copySceneObjects(objects, 1, events);
    const copies = result.objects.slice(3), group = copies[0].bodyGroup;
    expect(copies).toHaveLength(2);
    expect(group).not.toBe('fruit');
    expect(copies[1].bodyGroup).toBe(group);
    expect(copies[1].location[2] - copies[0].location[2]).toBe(1);
    expect(result.selected).toBe(4);
    expect(result.events?.[1]).toEqual({ ...events[0], objectGroup: group });
    expect(webModelingPlanSchema.safeParse({ version: 1, objects: result.objects, events: result.events }).success).toBe(true);
    expect(JSON.stringify({ objects, events })).toBe(before);
  });
  it('refuses partial copies that exceed object or event limits', () => {
    const objects = parse(Array.from({ length: 31 }, (_, index) => ({ name: `item ${index}`, shape: 'cube', ...(index < 2 ? { bodyGroup: 'pair' } : {}) })));
    const before = JSON.stringify(objects);
    expect(sceneCopyProblem(objects, 0, undefined)).toContain('32');
    expect(() => copySceneObjects(objects, 0, undefined)).toThrow(/32/);
    const pair = objects.slice(0, 2), events = Array.from({ length: 33 }, () => ({ time: 1, type: 'impulse' as const, objectGroup: 'pair', vector: [1, 0, 0] as [number, number, number] }));
    expect(() => copySceneObjects(pair, 0, events)).toThrow(/64/);
    expect(JSON.stringify(objects)).toBe(before);
  });
  it('keeps names and positions valid at scene boundaries', () => {
    const objects = parse([{ name: 'x'.repeat(100), shape: 'cube', location: [20, 0, 0] }, { name: 'x'.repeat(95) + ' 副本 1', shape: 'cube' }]);
    const result = copySceneObjects(objects, 0, undefined);
    expect(result.objects[2].location).toEqual([18.5, 0, 0]);
    expect(result.objects[2].name.length).toBeLessThanOrEqual(100);
    expect(new Set(result.objects.map(item => item.name)).size).toBe(3);
    expect(webModelingPlanSchema.safeParse({ version: 1, objects: result.objects }).success).toBe(true);
  });
});
