import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '../../../../../packages/runtime/src/videoStudio/webModeling';
import { createRainNightExample, RAIN_NIGHT_BRIEF } from '../videoStudio/modeling/rainNightExample';

describe('hand-authored rain-night art fixture', () => {
  it('preserves the exact acceptance brief and produces fresh deterministic data', () => {
    expect(RAIN_NIGHT_BRIEF).toBe('雨夜末班车。风格化3D短片，16:9，约4秒。短黑发的成年女邮差穿芥末黄雨衣，背棕色挎包，站在深蓝色的小站雨棚下，身旁有长椅、暖色站灯和反光的地面。远处车灯扫来，她抬头转向光源，手扶挎包。镜头从站台全景缓慢推进到人物中景，能辨认脸、发型和衣服。');
    const a = createRainNightExample(), b = createRainNightExample();
    expect(a).toEqual(b);
    expect(a.objects[0]).not.toBe(b.objects[0]);
    expect(webModelingPlanSchema.safeParse(a)).toMatchObject({ success: true });
  });
  it('uses bounded actual mesh data for all 31 objects with adult proportions', () => {
    const plan = createRainNightExample();
    expect(plan.objects).toHaveLength(31);
    let vertices = 0, faces = 0;
    for (const item of plan.objects) {
      const mesh = item.mesh!;
      expect(mesh.vertices.length).toBeGreaterThan(3);
      expect(mesh.vertices.length).toBeLessThanOrEqual(12000);
      expect(mesh.faces.length).toBeLessThanOrEqual(12000);
      vertices += mesh.vertices.length; faces += mesh.faces.length;
      for (const v of mesh.vertices) for (const n of v) expect(Number.isFinite(n) && Math.abs(n) <= 4).toBe(true);
      for (const face of mesh.faces) {
        expect(face.length >= 3 && face.length <= 8).toBe(true);
        expect(new Set(face).size).toBe(face.length);
        expect(face.every(i => Number.isInteger(i) && i >= 0 && i < mesh.vertices.length)).toBe(true);
        const [a,b,c] = face.map(i => mesh.vertices[i]);
        const u = b.map((x,i)=>x-a[i]), v = c.map((x,i)=>x-a[i]);
        expect(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])).toBeGreaterThan(1e-12);
      }
    }
    expect(vertices).toBeLessThanOrEqual(50000); expect(faces).toBeLessThanOrEqual(50000);
    const face = plan.objects.find(o=>o.name.startsWith('face-'))!;
    const height = Math.max(...face.mesh!.vertices.map(v=>v[2])) - Math.min(...face.mesh!.vertices.map(v=>v[2]));
    expect(1.87 / height).toBeGreaterThan(6);
  });
  it('keeps environment fixed and animates head and gripping hand about stable origins', () => {
    const plan = createRainNightExample();
    expect(plan.objects[0]).toMatchObject({hidden:true,bodyGroup:'head',location:[0,0,1.52]});
    for (const motion of plan.objectMotions!) {
      const group = plan.objects.filter(o=>o.bodyGroup === motion.bodyGroup);
      expect(group.length).toBeGreaterThan(1);
      expect(motion.keyframes[0]).toMatchObject({at:0,location:group[0].location,rotation:[0,0,0]});
      expect(motion.keyframes.at(-1)!.at).toBe(1);
      expect(motion.keyframes.at(-1)!.rotation).not.toEqual([0,0,0]);
      expect(group.every(o=>o.bodyType==='dynamic')).toBe(true);
    }
    expect(plan.objects.filter(o=>!o.bodyGroup).every(o=>o.bodyType==='fixed')).toBe(true);
    const camera = plan.cameras!.find(c=>c.id===plan.activeCameraId)!;
    expect(plan.camera).toEqual({position:camera.position,target:camera.target,fov:camera.fov});
    expect(camera.motion!.end.position[1]).toBeLessThan(-2);
    expect(plan.blender!.lights.filter(l=>l.name.includes('headlight'))).toHaveLength(2);
  });
  it('extends the night environment and softens highlights without shelter rain penetration', () => {
    const plan = createRainNightExample();
    expect(plan.background).toBe('#172b44');
    const road = plan.objects.find(o=>o.name==='rain-road-beyond-platform')!;
    const platform = plan.objects.find(o=>o.name==='wet-platform-reflective')!;
    expect(Math.min(...road.mesh!.vertices.map(v=>v[1]*road.scale[1]+road.location[1]))).toBeLessThan(plan.camera!.position[1]);
    expect(platform.scale[0]).toBe(3);
    for (const ground of [road,platform]) {
      expect(ground.roughness).toBeGreaterThanOrEqual(.38);
      expect(ground.surface!.metallic).toBeLessThanOrEqual(.1);
    }
    const rain = plan.objects.find(o=>o.name==='rain-streaks-outside-shelter')!;
    expect(rain.mesh!.vertices).toHaveLength(720*10);
    expect(rain.mesh!.vertices.every(v=>v[1]<-1.63)).toBe(true);
    expect(rain.surface!.emission).toBe(0);
    for (const light of plan.blender!.lights.filter(l=>l.name.includes('headlight'))) {
      expect(light.energy).toBeLessThanOrEqual(55);
      expect(light.position[2]).toBeGreaterThanOrEqual(1.2);
      expect(light.target[2]).toBeGreaterThan(light.position[2]);
      expect(light.size).toBeGreaterThanOrEqual(1);
    }
    expect(plan.objects.filter(o=>o.name.startsWith('distant-')||o.name.startsWith('night-blue-'))).toHaveLength(3);
    expect(plan.objects.slice(28).every(o=>o.bodyType==='fixed'&&o.location[1]>4)).toBe(true);
    expect(plan.blender!.lights.some(l=>l.name==='face-readable-warm-bounce'&&l.energy===35)).toBe(true);
  });
  it('sweeps two real headlights with bounded smooth light-motion keyframes', () => {
    const plan = createRainNightExample();
    const lights = plan.blender!.lights.filter(light => light.name.includes('headlight'));
    expect(lights).toHaveLength(2);
    lights.forEach((light, index) => {
      expect(light.name).not.toContain('static');
      expect(light.motion!.easing).toBe('smooth');
      const keys = light.motion!.keyframes;
      expect(keys.map(key => key.at)).toEqual([0, .3, .65, 1]);
      expect(keys.map(key => key.energy)).toEqual(index === 0 ? [8, 15, 55, 42] : [6, 12, 45, 34]);
      expect(keys[0]).toMatchObject({ position: light.position, target: light.target, energy: light.energy });
      expect(keys[1].position).toEqual(keys[0].position);
      expect(keys[2].position[0]).toBeLessThan(keys[1].position[0]);
      expect(keys[3].position[0]).toBeLessThan(keys[2].position[0]);
      expect(keys[2].target[0]).toBeCloseTo(index === 0 ? 0 : -.4);
      expect(keys[3].target[0]).toBeLessThan(keys[2].target[0]);
      for (const key of keys) {
        expect(key.energy).toBeLessThanOrEqual(index === 0 ? 55 : 45);
        expect(key.position.slice(1)).toEqual([-2.8, 1.2]);
        expect(key.target[2]).toBeGreaterThan(key.position[2]);
      }
    });
    expect(webModelingPlanSchema.safeParse(plan).success).toBe(true);
  });
  it('allows dark-red raincoat edits without touching any other datum', () => {
    const original = createRainNightExample(), edited = createRainNightExample();
    const changed: number[] = [];
    edited.objects.forEach((o,i)=>{if(o.name.startsWith('coat-')) {o.color='#762d35';changed.push(i);}});
    expect(changed).toHaveLength(4);
    edited.objects.forEach((o,i)=>{if(changed.includes(i)) o.color=original.objects[i].color;});
    expect(edited).toEqual(original);
  });
});
