import { describe, expect, it } from 'vitest';
import * as T from 'three';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { createSceneGeometry } from '../videoStudio/modeling/sceneGeometry';
import { applyPrecision } from '../videoStudio/modeling/scenePrecision';

const mesh = { vertices: [[0, 0, -3], [2, 0, -3], [2, 2, -3], [0, 2, -3]] as [number, number, number][], faces: [[0, 1, 2, 3]] };
describe('B34 real mesh geometry', () => {
  it('uses shared vertices and fan triangulation rather than the named primitive', () => {
    const geometry = createSceneGeometry(T, 'sphere', mesh);
    expect(Array.from(geometry.index!.array)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(geometry.attributes.position.count).toBe(4);
    for (let i = 0; i < 4; i++) expect(geometry.attributes.normal.getZ(i)).toBeCloseTo(1);
    geometry.dispose();
  });
  it('averages normals at shared vertices on adjacent noncoplanar faces', () => {
    const geometry = createSceneGeometry(T, 'cube', { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], faces: [[0, 1, 2], [0, 3, 1]] });
    expect(geometry.attributes.normal.getY(0)).toBeCloseTo(Math.SQRT1_2);
    expect(geometry.attributes.normal.getZ(0)).toBeCloseTo(Math.SQRT1_2);
    geometry.dispose();
  });
  it('keeps the legacy primitive when mesh is absent', () => {
    const geometry = createSceneGeometry(T, 'cube');
    expect(geometry.type).toBe('BoxGeometry');
    geometry.dispose();
  });
  it('grounds and aligns using transformed actual mesh bounds', () => {
    const plan = webModelingPlanSchema.parse({ version: 1, objects: [
      { name: 'mesh', shape: 'sphere', mesh, location: [0, 0, 1], scale: [1, 1, 2] },
      { name: 'reference', shape: 'cube', location: [0, 0, 4] },
    ] });
    const selection = { objects: plan.objects, selected: 0, group: false, motions: undefined };
    expect(applyPrecision(selection, { type: 'ground' }, T)[0].location[2]).toBeCloseTo(6);
    expect(applyPrecision(selection, { type: 'align', axis: 'top', reference: 1 }, T)[0].location[2]).toBeCloseTo(11);
    expect(plan.objects[0].location[2]).toBe(1);
  });
});
