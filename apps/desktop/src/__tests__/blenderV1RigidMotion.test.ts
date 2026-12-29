import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Euler, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { webModelingPlanSchema, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { blenderSceneRenderScriptForTest } from '../blenderSceneRenderService';

// Execute the real generated motion block with a tiny mathutils/transform recorder.
// No bpy import, Blender process, renderer, or external Python packages.
const recorder = String.raw`
import json, math, sys
payload = json.load(sys.stdin)
class Vector(list):
    def __add__(a,b): return Vector(x+y for x,y in zip(a,b))
    def __sub__(a,b): return Vector(x-y for x,y in zip(a,b))
class Quaternion(list):
    def __matmul__(a,b):
        w,x,y,z=a
        if isinstance(b,Vector):
            q=a @ Quaternion([0]+list(b)) @ Quaternion([w,-x,-y,-z])
            return Vector(q[1:])
        v,i,j,k=b
        return Quaternion([w*v-x*i-y*j-z*k,w*i+x*v+y*k-z*j,w*j-x*k+y*v+z*i,w*k+x*j-y*i+z*v])
class Euler(list):
    def __init__(self,values,order):
        assert order == 'ZYX', order
        super().__init__(values)
    def to_quaternion(self):
        x,y,z=[v/2 for v in self];cx,cy,cz=map(math.cos,(x,y,z));sx,sy,sz=map(math.sin,(x,y,z))
        return Quaternion([cx*cy*cz-sx*sy*sz,sx*cy*cz+cx*sy*sz,cx*sy*cz-sx*cy*sz,cx*cy*sz+sx*sy*cz])
class Obj:
    def __init__(self,item):
        self.location=Vector(item['location']);self.rotation_euler=item.get('rotation',[0,0,0]);self.rotation_mode='ZYX';self.frames={}
    def keyframe_insert(self,data_path,frame):
        self.frames.setdefault(frame,{})[data_path]=list(getattr(self,data_path))
plan=payload['plan']
scene=type('Scene',(),{'frame_end':int(plan['durationSeconds']*24)})()
object_items=[(Obj(item),item) for item in plan['objects'] if not item.get('hidden')]
exec(payload['block'])
print(json.dumps([obj.frames for obj,item in object_items]))
`;

function check(raw: unknown) {
  const plan = webModelingPlanSchema.parse(raw);
  // Optional argument remains callable on the pre-fix implementation for red/green evidence.
  const script = (blenderSceneRenderScriptForTest as (plan: WebModelingPlan) => string)(plan);
  const block = script.slice(script.indexOf('# Keep object motion'), script.indexOf('\nfloor_z ='));
  const result = spawnSync(process.env.PYTHON ?? 'python', ['-c', recorder], {
    input: JSON.stringify({ plan, block }), encoding: 'utf8', windowsHide: true,
  });
  expect(result.status, result.stderr).toBe(0);
  const records = JSON.parse(result.stdout);
  expect(records).toHaveLength(plan.objects.filter(item => !item.hidden).length);
  const objects = plan.objects.filter(item => !item.hidden);
  const duration = plan.durationSeconds ?? 4;
  const count = duration * 24;
  for (const motion of plan.objectMotions ?? []) {
    // Visibility never changes the group's reference point (also the Three contract).
    const origin = plan.objects.find(item => item.bodyGroup === motion.bodyGroup)!.location;
    let rotation: number[] = [0, 0, 0];
    for (let frame = 1; frame <= count; frame++) {
      // Independent piecewise interpolation: do not reuse the product sampler.
      const t = (frame - 1) / (count - 1);
      const keys = motion.keyframes;
      const right = keys.findIndex(key => key.at >= t);
      const b = keys[right < 0 ? keys.length - 1 : right];
      const a = keys[Math.max(0, (right < 0 ? keys.length - 1 : right) - 1)];
      let u = b.at === a.at ? 0 : (t - a.at) / (b.at - a.at);
      if (motion.easing === 'smooth') u = u * u * (3 - 2 * u);
      const mix = (left: number[], right: number[]) => left.map((value, i) => value * (1 - u) + right[i] * u);
      const location = mix(a.location, b.location);
      if (a.rotation || b.rotation) rotation = mix(a.rotation ?? [0, 0, 0], b.rotation ?? a.rotation ?? [0, 0, 0]);
      const group = new Quaternion().setFromEuler(new Euler(rotation[0], rotation[1], rotation[2]));
      objects.forEach((item, index) => {
        if (item.bodyGroup !== motion.bodyGroup) return;
        const recorded = records[index][frame];
        expect(recorded, `missing baked frame ${frame}`).toBeDefined();
        const position = new Vector3(...item.location).sub(new Vector3(...origin)).applyQuaternion(group).add(new Vector3(location[0], location[1], location[2]));
        expect(new Vector3(...recorded.location).distanceTo(position)).toBeLessThan(1e-9);
        const expected = group.clone().multiply(new Quaternion().setFromEuler(new Euler(...item.rotation)));
        const actual = recorded.rotation_quaternion ? new Quaternion(recorded.rotation_quaternion[1], recorded.rotation_quaternion[2], recorded.rotation_quaternion[3], recorded.rotation_quaternion[0]) : new Quaternion().setFromEuler(new Euler(...recorded.rotation_euler));
        expect(1 - Math.abs(actual.dot(expected))).toBeLessThan(1e-9);
      });
    }
  }
}

it('keeps the unfiltered first member as origin for hidden and fully visible 48-frame multi-axis groups', () => {
  for (const hidden of [false, true]) {
    for (const easing of ['linear', 'smooth']) check({ ...fixture,
      objects: fixture.objects.map((item, index) => ({ ...item, hidden: index === 0 && hidden })),
      objectMotions: [{ bodyGroup: 'sky', easing, keyframes: [
        { at: 0, location: [2, -1, 1], rotation: [.3, .1, -.2] },
        { at: .31, location: [-1, 2, 3], rotation: [-.4, .8, 1.2] },
        { at: .69, location: [.5, -.2, 2], rotation: [.7, -.5, .4] },
        { at: 1, location: [0, 0, 1], rotation: [.9, -.7, 1.6] },
      ] }],
    });
  }
});

const fixture = { version: 1, durationSeconds: 2, objects: [
  { name: 'body', shape: 'cube', bodyGroup: 'sky', location: [2, -1, 1], rotation: [.2, -.4, .6] },
  { name: 'wing', shape: 'cone', bodyGroup: 'sky', location: [3, 1, 2], rotation: [.45, -.3, .7] },
  { name: 'other', shape: 'sphere', location: [-2, 0, 0] },
] };
it('bakes nonzero local XYZ poses and rotating offsets at every linear and smooth frame', () => {
  for (const easing of ['linear', 'smooth']) check({ ...fixture, objectMotions: [{ bodyGroup: 'sky', easing, keyframes: [
    { at: 0, location: [2, -1, 1], rotation: [.3, .1, -.2] },
    { at: .37, location: [-1, 2, 3], rotation: [-.4, .8, 1.2] },
    { at: 1, location: [0, 0, 1], rotation: [.9, -.7, 1.6] },
  ] }] });
});
it('preserves local poses for translation-only and optional rotation segments', () => {
  for (const rotation of [undefined, [.4, -.3, .8]]) check({ ...fixture, objectMotions: [{ bodyGroup: 'sky', keyframes: [
    { at: 0, location: [2, -1, 1] }, { at: .43, location: [1, 2, 1], rotation }, { at: 1, location: [0, 0, 1] },
  ] }] });
});
it.runIf(Boolean(process.env.B33_ASTRA_ANIM))('replays the read-only Astra anim.json counterexample', () => {
  check(JSON.parse(readFileSync(process.env.B33_ASTRA_ANIM!, 'utf8')));
});
