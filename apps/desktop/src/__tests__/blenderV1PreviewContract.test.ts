import { Box3, BoxGeometry, CylinderGeometry, Euler, Mesh, SphereGeometry, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { blenderSceneRenderScriptForTest } from '../blenderSceneRenderService';

// Inspect the generated v1 script only; never probe or run a renderer.
const script = blenderSceneRenderScriptForTest();

it('keeps a table group as separate scaled parts and its sphere resting on the top', () => {
  const { objects } = webModelingPlanSchema.parse({ version: 1, objects: [
    { name: 'top', shape: 'cube', bodyGroup: 'table', bodyType: 'fixed', location: [0, 0, 1.1], scale: [2, 1, .1] },
    ...[-1, 1].flatMap(x => [-1, 1].map(y => ({ name: `leg${x},${y}`, shape: 'cylinder', bodyGroup: 'table', bodyType: 'fixed', location: [x * 1.8, y * .8, .5], scale: [.1, .08, .5] }))),
    { name: 'ball', shape: 'sphere', location: [0, 0, 1.5], scale: [.3, .3, .3], color: '#4080ff', roughness: 0 },
  ] });
  const bounds = objects.map(item => {
    const geometry = item.shape === 'cube' ? new BoxGeometry(2, 2, 2) : item.shape === 'cylinder'
      ? new CylinderGeometry(1, 1, 2, 48).rotateX(Math.PI / 2) : new SphereGeometry(1, 48, 32);
    const mesh = new Mesh(geometry);
    mesh.position.fromArray(item.location);
    mesh.scale.fromArray(item.scale);
    return new Box3().setFromObject(mesh);
  });
  for (const leg of bounds.slice(1, 5)) expect(leg.max.z).toBeCloseTo(bounds[0].min.z);
  expect(bounds[5].min.z).toBeCloseTo(bounds[0].max.z);
  expect(script).toContain("for item in plan.get('objects', []):");
  expect(script).toContain('primitive_cube_add(location=location)');
  expect(script).toContain('obj.scale = scale');
  expect(script).toContain("material(item.get('color', '#cc3333'), item.get('roughness', .4))");
  expect(script).toContain('rgba = linear_rgb(value) + (1,)');
  expect(script).toContain("shader.inputs['Base Color'].default_value = rgba");
  expect(script).toContain("shader.inputs['Roughness'].default_value = float(roughness)");
});

it('uses the preview primitive subdivisions and torus section radius', () => {
  expect.soft(script).toContain('primitive_cylinder_add(vertices=48, location=location)');
  expect.soft(script).toContain('primitive_cone_add(vertices=48, location=location)');
  expect.soft(script).toContain('primitive_uv_sphere_add(segments=48, ring_count=32, location=location)');
  expect.soft(script).toContain('primitive_torus_add(major_segments=48, minor_segments=16, major_radius=1, minor_radius=.25, location=location)');
});

it('matches Three intrinsic XYZ for mixed rotations before setting Euler values', () => {
  const angles = new Euler(.4, -.7, .9);
  const point = new Vector3(2, 1, .1);
  const preview = point.clone().applyEuler(angles);
  // Blender applies the named axes in fixed-axis order, unlike Three.
  const fixed = (order: string) => [...order].reduce((p, axis) => p.applyAxisAngle(
    new Vector3(Number(axis === 'X'), Number(axis === 'Y'), Number(axis === 'Z')),
    angles[axis.toLowerCase() as 'x' | 'y' | 'z']), point.clone());
  expect(fixed('XYZ').distanceTo(preview)).toBeGreaterThan(.1);
  const mode = script.split('obj.rotation_euler =')[0].match(/obj.rotation_mode = '(\w+)'/)?.[1] ?? 'XYZ';
  expect(fixed(mode).distanceTo(preview)).toBeCloseTo(0, 10);
});

it('deforms apple vertices in local space rather than just shortening the sphere', () => {
  expect(script).not.toContain('obj.scale.z *= .88');
  expect(script).toContain('math.cos(5 * a)');
  expect(script).toContain('.88 * z - .14 * math.exp');
});
