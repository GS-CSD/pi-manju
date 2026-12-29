import {modelMotionIntent} from './modelMotionIntent';
import { webModelingPlanSchema, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import type { DecodedModel } from './modelGltf';
import type { ModelAssetRecord } from './modelAssetService';

/** Generic asset staging from measured geometry. No subject recipes or generated stand-ins. */
export function modelAssetScene(request: string, asset: { decoded: DecodedModel; record: ModelAssetRecord }): WebModelingPlan {
  const { min, max } = asset.decoded.bounds;
  const extent = max.map((n, a) => n - min[a]), originalSize = Math.max(...extent);
  const factor = originalSize > 3 ? 3 / originalSize : 1;
  const {floating,rotate}=modelMotionIntent(request);
  const base = floating ? Math.max(.5, extent[2] * factor * .5) : 0;
  const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  const height = extent[2] * factor, radius = Math.max(.2, originalSize * factor);
  const target: [number, number, number] = [0, 0, base + height * .5];
  const color = (linear: number[]) => '#' + linear.slice(0, 3).map(v => Math.round(255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055)).toString(16).padStart(2, '0')).join('');
  return webModelingPlanSchema.parse({ version: 1, title: asset.record.name, background: '#242931', durationSeconds: 4,
    physics:{gravity:[0,0,-9.81],groundZ:0},
    output: { aspectRatio: '16:9', resolution: '720p' },
    camera: { position: [radius * 1.45, -radius * 2.6, target[2] + radius * .85], target, fov: 40 },
    blender: { engine: 'eevee', quality: 'preview', device: 'cpu', worldStrength: .35, ground: !floating, lights: [
      { name: 'AssetKey', type: 'area', color: '#fff1df', energy: 700, position: [radius * 2, -radius * 2, 2 + radius * 2], target, size: radius * 2 },
      { name: 'AssetFill', type: 'area', color: '#d7e7ff', energy: 450, position: [-radius * 2, 0, 1 + radius * 2], target, size: radius * 2 },
    ] },
    objects: asset.decoded.primitives.map((p, index) => ({ name: `Imported-${index}-${p.name}`.slice(0, 100), shape: 'cube', bodyGroup: 'imported-model',
      bodyType: rotate ? 'dynamic' : 'fixed', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: color(p.material.color), roughness: p.material.roughness,
      mesh: { vertices: p.vertices.map(v => [(v[0] - center[0]) * factor, (v[1] - center[1]) * factor, (v[2] - center[2]) * factor + base]), faces: p.faces, uv: p.uv },
      surface: { metallic: p.material.metallic, smooth: true, bevel: 0,
        ...(p.uv ? { modelMaterial: { key: asset.record.key, primitive: index } } : {}) },
    })),
    ...(rotate ? { objectMotions: [{ bodyGroup: 'imported-model', easing: 'linear', keyframes: [
      { at: 0, location: [0, 0, 0], rotation: [0, 0, 0] }, { at: 1, location: [0, 0, 0], rotation: [0, 0, Math.PI * 2] },
    ] }] } : {}),
  });
}
