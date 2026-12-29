import {describe,expect,it} from 'vitest';
import {webModelingPlanSchema} from '@jarvis/runtime/videoStudio/browser';
import {composeCreativeBranches} from '../canvas/execution/creativeTaskAdapter';
const old={position:[2,-6,3],target:[0,0,1],fov:43};
const next={position:[0,-6,2],target:[0,0,1]};
const oldList=[{id:'env',name:'Environment',...old}],newList=[{id:'c1',name:'Motion',...next}];
function branches(env:object,motion:object){return [
 {role:'environment',source:'manual',rationale:'test',plan:webModelingPlanSchema.parse({version:1,objects:[{name:'set',shape:'cube'}],...env})},
 {role:'motion',source:'manual',rationale:'test',plan:webModelingPlanSchema.parse({version:1,objects:[{name:'actor',shape:'sphere',bodyGroup:'bob'}],objectMotions:[{bodyGroup:'bob',keyframes:[{at:0,location:[0,0,0]},{at:1,location:[0,0,2]}]}],...motion})},
 ] as Parameters<typeof composeCreativeBranches>[0]}
describe('creative camera merge',()=>{
 it.each([true,false])('preserves an explicit new active camera with existing selection=%s',selected=>{
  const b=branches({camera:old,cameras:oldList,...(selected?{activeCameraId:'env'}:{})},{camera:next,cameras:newList,activeCameraId:'c1'}),before=structuredClone(b),p=composeCreativeBranches(b);
  expect(p.camera).toEqual(next);expect(p.cameras).toEqual(newList);expect(p.activeCameraId).toBe('c1');expect(p.objectMotions).toEqual(b[1].plan.objectMotions);expect(b).toEqual(before);expect(p.objects).toEqual(b.flatMap(b=>b.plan.objects));
 });
 it('inherits the complete environment tuple when motion omits camera fields',()=>{
  const p=composeCreativeBranches(branches({camera:old,cameras:oldList,activeCameraId:'env'},{}));expect(p.camera).toEqual(old);expect(p.cameras).toEqual(oldList);expect(p.activeCameraId).toBe('env');
 });
 it.each([{}, {camera:next},{cameras:newList},{camera:next,cameras:newList}])('keeps optional combinations without inventing a selection: %j',motion=>{
  const p=composeCreativeBranches(branches({},motion));expect(p.activeCameraId).toBeUndefined();expect(Object.hasOwn(p,'activeCameraId')).toBe(false);for(const k of ['camera','cameras'] as const){expect(Object.hasOwn(p,k)).toBe(Object.hasOwn(motion,k));expect(p[k]).toEqual((motion as any)[k]);}
 });
 it('inherits a compatible selection with explicit same-pose camera or list',()=>{
  for(const m of [{camera:old},{cameras:oldList}])expect(composeCreativeBranches(branches({camera:old,cameras:oldList,activeCameraId:'env'},m)).activeCameraId).toBe('env');
 });
 it.each([{camera:next},{cameras:newList},{camera:next,cameras:newList}])('rejects incompatible partial camera fields without changing branches: %j',motion=>{
  const b=branches({camera:old,cameras:oldList,activeCameraId:'env'},motion),before=structuredClone(b);
  expect(()=>composeCreativeBranches(b)).toThrow('NODE_AGENT_TASK_CAMERA_CONFLICT_'+('cameras' in motion?'ACTIVE_CAMERA_ID':'CAMERA'));expect(b).toEqual(before);
 });
});
