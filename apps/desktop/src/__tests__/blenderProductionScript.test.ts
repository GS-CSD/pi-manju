import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import * as THREE from 'three';
import { webModelingPlanSchema, sampleWebSceneCameraPath } from '@jarvis/runtime/videoStudio/browser';
import { blenderProductionScript } from '../canvas/scene/blenderProductionScript';
import { createSceneGeometry } from '../renderer/videoStudio/modeling/sceneGeometry';
const plan = webModelingPlanSchema.parse({ version: 1, durationSeconds: 1, objects: ['sphere', 'cube', 'cylinder', 'cone', 'torus', 'apple'].map((shape, i) => ({ name: `part${i}`, shape, hidden: i === 0, bodyGroup: 'body', location: [i, 0, 0], rotation: [.2, -.3, .4] })), objectMotions: [{ bodyGroup: 'body', keyframes: [{ at: 0, location: [0, 0, 0] }, { at: 1, location: [2, 0, 0], rotation: [0, 0, Math.PI / 2] }] }], camera: { position: [0, -10, 4], target: [0, 0, 0] }, activeCameraId: 'main', cameras: [{ id: 'main', name: 'Main', position: [0, -10, 4], target: [0, 0, 0], motion: { end: { position: [4, -8, 3], target: [0, 0, 0], fov: 60 }, follow: { objectIndex: 1 } } }] });
function data(script: string) {
  const literal = script.split('\n').find(line => line.startsWith('DATA = json.loads('))!;
  return JSON.parse(JSON.parse(literal.slice('DATA = json.loads('.length, -1)));
}
it('compiles generated Python for all actions without importing bpy or rendering', () => {
  for (const action of ['build', 'preview', 'render'] as const) {
    const script = blenderProductionScript(plan, action);
    const result = spawnSync(process.env.PYTHON ?? 'python', ['-c', "import ast,sys; ast.parse(sys.stdin.read())"], { input: script, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(data(script).action).toBe(action);
    expect(script).toContain('sys.argv[-3:]');
  }
});
it('uses exact viewport meshes for all six shapes and retains hidden geometry', () => {
  const payload = data(blenderProductionScript(plan, 'build'));
  expect(payload.meshes).toHaveLength(6);
  plan.objects.forEach((item, index) => {
    const geometry = createSceneGeometry(THREE, item.shape);
    expect(payload.meshes[index].vertices).toHaveLength(geometry.attributes.position.count);
    expect(payload.meshes[index].triangles.flat()).toEqual(Array.from(geometry.index!.array));
    geometry.dispose();
  });
  expect(payload.plan.objects[0].hidden).toBe(true);
});
it('uses supplied local polygon mesh without replacing it with a shape proxy and supports emissive surfaces', () => {
  const mesh = { vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]] };
  const custom = webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'Custom', shape: 'sphere', mesh, hidden: true, surface: { metallic: 0, bevel: 0, smooth: true, emission: 3 } }] });
  const script = blenderProductionScript(custom, 'build');
  expect(data(script).meshes).toEqual([{ vertices: mesh.vertices, triangles: mesh.faces }]);
  expect(script).toContain("shader.inputs['Emission Strength'].default_value = emission");
  expect(script).toContain("if 'mesh' not in item:");
});
it('bakes every runtime object/camera frame including follow offset, FOV and endpoints', () => {
  const payload = data(blenderProductionScript(plan, 'build'));
  expect(payload.motions[0].poses).toHaveLength(24); expect(payload.cameras).toHaveLength(24);
  for (let i = 0; i < 24; i++) {
    const pose = payload.motions[0].poses[i];
    const view = sampleWebSceneCameraPath(plan.cameras![0], plan.cameras![0].motion, i / 23, 1);
    const offset = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(...(pose.rotation ?? [0, 0, 0]))).add(new THREE.Vector3(...pose.location)).sub(new THREE.Vector3(1, 0, 0)).toArray();
    expect(payload.cameras[i].position).toEqual(view.position.map((v, a) => v + offset[a]));
    expect(payload.cameras[i].target).toEqual(view.target.map((v, a) => v + offset[a]));
    expect(payload.cameras[i].fov).toBe(view.fov);
  }
});
it('executes the generated Python motion block and preserves hidden origins and local XYZ rotations', () => {
  const script = blenderProductionScript(plan, 'build');
  const block = script.slice(script.indexOf('    # Keep hidden'), script.indexOf("    if settings['ground']:"));
  const python = String.raw`import json,sys,math,textwrap
p=json.load(sys.stdin)
DATA=p['data'];plan=DATA['plan']
class Vector(list):
 def __add__(a,b): return Vector(x+y for x,y in zip(a,b))
 def __sub__(a,b): return Vector(x-y for x,y in zip(a,b))
class Q(list):
 def __matmul__(a,b):
  w,x,y,z=a
  if isinstance(b,Vector): return Vector((a @ Q([0]+list(b)) @ Q([w,-x,-y,-z]))[1:])
  v,i,j,k=b
  return Q([w*v-x*i-y*j-z*k,w*i+x*v+y*k-z*j,w*j-x*k+y*v+z*i,w*k+x*j-y*i+z*v])
class Euler(list):
 def __init__(self,v,order):
  assert order=='ZYX'
  super().__init__(v)
 def to_quaternion(self):
  x,y,z=[v/2 for v in self];a,b,c=map(math.cos,(x,y,z));d,e,f=map(math.sin,(x,y,z))
  return Q([a*b*c-d*e*f,d*b*c+a*e*f,a*e*c-d*b*f,a*b*f+d*e*c])
class Obj:
 def __init__(self): self.frames={}
 def keyframe_insert(self,data_path,frame): self.frames.setdefault(frame,{})[data_path]=list(getattr(self,data_path))
object_items=[(Obj(),item) for item in plan['objects']]
exec(textwrap.dedent(p['block']))
print(json.dumps([obj.frames for obj,item in object_items]))`;
  const payload = data(script);
  const result = spawnSync(process.env.PYTHON ?? 'python', ['-c', python], { input: JSON.stringify({ data: payload, block }), encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  const frames = JSON.parse(result.stdout);
  expect(frames).toHaveLength(plan.objects.length);
  for (let i = 0; i < 24; i++) {
    const pose = payload.motions[0].poses[i];
    const group = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(pose.rotation ?? [0, 0, 0])));
    plan.objects.forEach((item, index) => {
      const actual = frames[index][i + 1];
      const expectedPosition = new THREE.Vector3(...item.location).applyQuaternion(group).add(new THREE.Vector3(...pose.location));
      expect(new THREE.Vector3(...actual.location).distanceTo(expectedPosition)).toBeLessThan(1e-9);
      const expectedRotation = group.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...item.rotation)));
      const [w, x, y, z] = actual.rotation_quaternion;
      expect(1 - Math.abs(new THREE.Quaternion(x, y, z, w).dot(expectedRotation))).toBeLessThan(1e-9);
    });
  }
});
it('bakes moving real lights at 24fps with bounded piecewise easing and persisted energy animation', () => {
  for (const easing of ['linear', 'smooth'] as const) {
    const keys = [{ at: 0, position: [-4, -6, 2], target: [-2, 0, 1], energy: 10 }, { at: .4, position: [0, -4, 2], target: [0, 0, 1], energy: 300 }, { at: 1, position: [4, -6, 2], target: [3, 0, 1], energy: 30 }];
    const animated = webModelingPlanSchema.parse({ version: 1, durationSeconds: 1, objects: [], blender: { engine: 'cycles', quality: 'preview', device: 'cpu', worldStrength: .1, ground: false, lights: [{ name: 'Headlight', type: 'area', color: '#ffeedd', position: [1, -8, 3], target: [0, 0, 0], size: .5, energy: 1, motion: { easing, keyframes: keys } }] } });
    const script = blenderProductionScript(animated, 'build'), samples = data(script).lightSamples[0];
    expect(samples).toHaveLength(24);
    for (let frame = 0; frame < 24; frame++) {
      const at = frame / 23, a = at <= .4 ? keys[0] : keys[1], b = at <= .4 ? keys[1] : keys[2];
      let u = (at - a.at) / (b.at - a.at);
      if (easing === 'smooth') u = u * u * (3 - 2 * u);
      expect(samples[frame].energy).toBeCloseTo(a.energy * (1 - u) + b.energy * u, 10);
      samples[frame].position.forEach((v: number, axis: number) => expect(v).toBeCloseTo(a.position[axis] * (1 - u) + b.position[axis] * u, 10));
      samples[frame].target.forEach((v: number, axis: number) => expect(v).toBeCloseTo(a.target[axis] * (1 - u) + b.target[axis] * u, 10));
    }
    expect(samples[0]).toEqual({ position: keys[0].position, target: keys[0].target, energy: 10 });
    expect(samples[23]).toEqual({ position: keys[2].position, target: keys[2].target, energy: 30 });
    expect(script).toContain("data.keyframe_insert(data_path='energy',frame=frame)");
    expect(script).toContain("'dataKeys':keys(obj.data)");
    expect(script).toContain("'lightSamples':DATA['lightSamples']");
    expect(script).toContain('scene.use_nodes = False');
    expect(script).toContain('scene.sequence_editor_clear()');
    const parsed = spawnSync(process.env.PYTHON ?? 'python', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: script, encoding: 'utf8' });
    expect(parsed.status, parsed.stderr).toBe(0);
  }
});
it('requires saved-scene contract and explicit GPU approval and contains only fixed output paths', () => {
  const script = blenderProductionScript(plan, 'render');
  for (const text of ['jarvis_production_contract', "snapshot != manifest.get('contract')", "JARVIS_BLENDER_GPU_CONFIRMED", "'preview.png'", "'scene.mp4'", "'manifest.json'", 'JARVIS_PRODUCTION ', "obj.hide_render = item.get('hidden',False)", 'rotation @ local_rotation', "data.sensor_fit = 'VERTICAL'", "'FIXED',4"]) expect(script).toContain(text);
  expect(script).not.toMatch(/\b(?:exec|eval)\(/);
});
