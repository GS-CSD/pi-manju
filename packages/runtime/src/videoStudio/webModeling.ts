import { z } from "zod";
import { unsafeWebSceneCameraSegment } from './webSceneCameraPath';
import type { WebSceneObjectMotion } from './webSceneObjectMotion';
export const WEB_SCENE_MAX_SCALE = 100;
export const WEB_SCENE_SHAPES = ['sphere', 'cube', 'cylinder', 'cone', 'torus', 'apple'] as const;
const vector = z.tuple([z.number().finite().min(-20).max(20), z.number().finite().min(-20).max(20), z.number().finite().min(-20).max(20)]);
const camera = z.object({ position: vector, target: vector, fov: z.number().finite().min(15).max(100).optional() }).strict();
const cameraId = z.string().regex(/^[\w-]{1,80}$/);
const cameraMotion = z.object({ end: camera, easing: z.enum(['linear', 'smooth']).default('smooth'),
  follow: z.object({ objectIndex: z.number().int().min(0).max(31) }).strict().optional(),
  waypoints: z.array(z.object({ at: z.number().finite().min(.01).max(.99), camera }).strict()).max(4).optional() }).strict();
const objectMotion = z.object({
  bodyGroup: z.string().regex(/^[\w-]{1,60}$/), easing: z.enum(['linear', 'smooth']).default('smooth'),
  keyframes: z.array(z.object({ at: z.number().finite().min(0).max(1), location: vector, rotation: vector.optional() }).strict()).min(2).max(16)
}).strict();
export const webModelingPlanSchema = z.object({
  version: z.literal(1),
  title: z.string().trim().min(1).max(100).optional(),
  background: z.string().regex(/^#[a-fA-F0-9]{6}$/).optional(),
  blender: z.object({
    engine: z.enum(['eevee', 'cycles']), quality: z.enum(['preview', 'final']), device: z.enum(['cpu', 'gpu']),
    hdri:z.object({key:z.string().regex(/^phh_[a-z0-9][a-z0-9_]{0,99}_1k$/)}).strict().optional(),
    worldStrength: z.number().finite().min(0).max(10),
    lights: z.array(z.object({
      name: z.string().trim().min(1).max(100), type: z.enum(['area', 'point', 'sun']),
      color: z.string().regex(/^#[a-fA-F0-9]{6}$/), energy: z.number().finite().min(0).max(10000),
      position: vector, target: vector, size: z.number().finite().min(.01).max(20),
      motion: z.object({ easing: z.enum(['linear', 'smooth']), keyframes: z.array(z.object({
        at: z.number().finite().min(0).max(1), position: vector, target: vector,
        energy: z.number().finite().min(0).max(10000),
      }).strict()).min(2).max(8) }).strict().optional(),
    }).strict()).max(16),
    ground: z.boolean(),
  }).strict().optional(),
  physics: z.object({ gravity: vector.default([0, 0, -9.81]), groundZ: z.number().min(-20).max(0).default(-2) }).strict().optional(),
  camera: camera.optional(),
  cameras: z.array(camera.extend({ id: cameraId, name: z.string().trim().min(1).max(60), motion: cameraMotion.optional() }).strict()).max(12).optional(),
  activeCameraId: cameraId.optional(),
  durationSeconds: z.number().int().min(1).max(8).optional(),
  output: z.object({ aspectRatio: z.enum(['16:9', '9:16', '1:1']), resolution: z.enum(['720p', '1080p']) }).strict().optional(),
  events: z.array(z.object({time:z.number().min(0).max(8),type:z.literal('impulse'),objectGroup:z.string().regex(/^[\w-]{1,60}$/),vector:vector}).strict()).max(64).optional(),
  objectMotions: z.array(objectMotion).max(16).optional(),
  objectBindings:z.array(z.object({
    id:z.string().regex(/^[\w-]{1,80}$/),kind:z.string().min(1).max(40),
    memberNames:z.array(z.string().min(1).max(100)).min(1).max(32),
    prompts:z.array(z.object({request:z.string().max(20000),start:z.number().int().min(0),end:z.number().int().min(1),mentionStart:z.number().int().min(0),mentionEnd:z.number().int().min(1),role:z.enum(['new','reference','edit'])}).strict()).max(16),
  }).strict()).max(32).optional(),
  objectRelations:z.array(z.object({subjectId:z.string().max(80),relation:z.enum(['leftOf','rightOf']),referenceId:z.string().max(80)}).strict()).max(32).optional(),
  objects: z.array(z.object({
    hidden: z.boolean().optional(), locked: z.boolean().optional(),
    surface: z.object({ metallic: z.number().finite().min(0).max(1), bevel: z.number().finite().min(0).max(1), smooth: z.boolean(), emission: z.number().finite().min(0).max(5).optional(),
      modelMaterial:z.object({key:z.string().regex(/^phm_[A-Za-z0-9][A-Za-z0-9_]{0,99}_2k$/),primitive:z.number().int().min(0).max(31)}).strict().optional(),
      pbr:z.object({key:z.string().regex(/^(?:ph_[a-z0-9_]+_(?:2k|4k)|acg_[A-Za-z][A-Za-z0-9]{0,79}_2k)$/),tileMeters:z.number().finite().min(.02).max(20)}).strict().optional(),
      coatWeight:z.number().finite().min(0).max(1).optional(),coatRoughness:z.number().finite().min(.03).max(1).optional(),
      anisotropy:z.number().finite().min(0).max(1).optional(),subsurface:z.number().finite().min(0).max(.3).optional(),
      microstructure:z.object({scale:z.number().finite().min(1).max(2000),height:z.number().finite().min(0).max(.01),roughnessVariation:z.number().finite().min(0).max(.3)}).strict().optional()
    }).strict().optional(),
    mesh: z.object({
      uv:z.array(z.tuple([z.number().finite().min(-10000).max(10000),z.number().finite().min(-10000).max(10000)])).min(3).max(12000).optional(),
      vertices: z.array(z.tuple([z.number().finite().min(-4).max(4), z.number().finite().min(-4).max(4), z.number().finite().min(-4).max(4)])).min(3).max(12000),
      faces: z.array(z.array(z.number().int().min(0).max(11999)).min(3).max(8)).min(1).max(12000),
    }).strict().superRefine((mesh, ctx) => {
      if(mesh.uv&&mesh.uv.length!==mesh.vertices.length)ctx.addIssue({code:z.ZodIssueCode.custom,path:['uv'],message:'导入UV必须与顶点一一对应'});
      mesh.faces.forEach((face, index) => {
        if (face.some(vertex => vertex >= mesh.vertices.length)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['faces', index], message: '网格索引必须指向存在的顶点' });
        if (new Set(face).size !== face.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['faces', index], message: '网格面不能重复顶点索引' });
      });
    }).optional(),
    bodyGroup: z.string().regex(/^[\w-]{1,60}$/).optional(), bodyType: z.enum(["dynamic", "fixed"]).optional(),
    friction: z.number().min(0).max(2).optional(), restitution: z.number().min(0).max(1).optional(),
    name: z.string().trim().min(1).max(100), shape: z.enum(WEB_SCENE_SHAPES),
    characterCardId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).optional(),
    prompt: z.string().trim().max(2_000).optional(),
    location: vector.default([0, 0, 0]), scale: z.tuple([z.number().finite().min(.01).max(WEB_SCENE_MAX_SCALE), z.number().finite().min(.01).max(WEB_SCENE_MAX_SCALE), z.number().finite().min(.01).max(WEB_SCENE_MAX_SCALE)]).default([1, 1, 1]),
    rotation: vector.default([0, 0, 0]), color: z.string().regex(/^#[a-fA-F0-9]{6}$/).default("#cc3333"), roughness: z.number().min(0).max(1).default(.4)
  }).strict()).max(32)
}).strict().superRefine((plan, ctx) => {
  const bindings=plan.objectBindings??[],ids=new Set(bindings.map(b=>b.id)),members=new Set<string>();
  if(ids.size!==bindings.length)ctx.addIssue({code:z.ZodIssueCode.custom,path:['objectBindings'],message:'Duplicate object instance ID'});
  for(const b of bindings){
    for(const name of b.memberNames){if(members.has(name)||!plan.objects.some(o=>o.name===name))ctx.addIssue({code:z.ZodIssueCode.custom,path:['objectBindings'],message:'Invalid instance membership'});members.add(name);}
    for(const p of b.prompts)if(p.start>p.mentionStart||p.mentionStart>=p.mentionEnd||p.mentionEnd>p.end||p.end>p.request.length)ctx.addIssue({code:z.ZodIssueCode.custom,path:['objectBindings'],message:'Invalid original prompt span'});
  }
  for(const r of plan.objectRelations??[])if(!ids.has(r.subjectId)||!ids.has(r.referenceId)||r.subjectId===r.referenceId)ctx.addIssue({code:z.ZodIssueCode.custom,path:['objectRelations'],message:'Unknown relation instance'});
  if (plan.objects.reduce((sum, item) => sum + (item.mesh?.vertices.length ?? 0), 0) > 50000)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objects'], message: '场景自造网格总顶点不能超过50000' });
  if (plan.objects.reduce((sum, item) => sum + (item.mesh?.faces.length ?? 0), 0) > 50000)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objects'], message: '场景自造网格总面不能超过50000' });
  plan.blender?.lights.forEach((light, index) => {
    if (light.type !== 'point' && light.position.every((value, axis) => Math.abs(value - light.target[axis]) < .0001))
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['blender', 'lights', index, 'target'], message: '定向灯光位置与目标不能重合' });
    const keys = light.motion?.keyframes;
    if (!keys) return;
    const path = ['blender', 'lights', index, 'motion', 'keyframes'];
    if (keys[0].at !== 0 || keys.at(-1)!.at !== 1)
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: '灯光运动必须覆盖0到1' });
    keys.forEach((key, keyIndex) => {
      if (keyIndex && key.at <= keys[keyIndex - 1].at)
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...path, keyIndex, 'at'], message: '灯光关键帧时间必须严格递增' });
      if (light.type === 'point') return;
      const delta = key.target.map((value, axis) => value - key.position[axis]);
      const next = keys[keyIndex + 1];
      const change = next ? next.target.map((value, axis) => value - next.position[axis] - delta[axis]) : [0, 0, 0];
      const squared = change.reduce((sum, value) => sum + value * value, 0);
      const t = squared ? Math.max(0, Math.min(1, -delta.reduce((sum, value, axis) => sum + value * change[axis], 0) / squared)) : 0;
      if (delta.reduce((sum, value, axis) => sum + (value + t * change[axis]) ** 2, 0) < 1e-8)
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...path, keyIndex], message: '定向灯光运动不能经过重合的瞄准位置' });
    });
  });
  plan.objects.forEach((object,index)=>{if(object.surface?.modelMaterial&&(!object.mesh?.uv||object.surface.pbr||object.surface.microstructure))ctx.addIssue({code:z.ZodIssueCode.custom,path:['objects',index,'surface'],message:'模型原材质需要真实网格UV，且不能同时绑定其他PBR或微表面'});});
  const groups = new Map<string, string>();
  plan.objects.forEach((object, index) => {
    if (!object.bodyGroup) return;
    const type = object.bodyType ?? "dynamic", previous = groups.get(object.bodyGroup);
    if (previous && previous !== type) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["objects", index, "bodyType"], message: "同一复合刚体组不能混合动态与固定物体" });
    groups.set(object.bodyGroup, type);
  });
  if (plan.events?.some(event=>event.time>(plan.durationSeconds??4))) ctx.addIssue({code:z.ZodIssueCode.custom,path:['events'],message:'事件时间不能超过场景时长'});
  if(plan.events?.some(event=>!plan.objects.some(object=>object.bodyGroup===event.objectGroup&&(object.bodyType??'dynamic')==='dynamic')))ctx.addIssue({code:z.ZodIssueCode.custom,path:['events'],message:'冲量事件必须关联已存在的动态刚体组'});
  const motionGroups = new Set<string>();
  plan.objectMotions?.forEach((motion, index) => {
    if (motionGroups.has(motion.bodyGroup)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objectMotions', index, 'bodyGroup'], message: '同一对象组只能定义一条运动轨迹' });
    motionGroups.add(motion.bodyGroup);
    const group = plan.objects.filter(object => object.bodyGroup === motion.bodyGroup);
    if (!group.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objectMotions', index, 'bodyGroup'], message: '运动轨迹必须关联存在的对象组' });
    else if (group.some(object => (object.bodyType ?? 'dynamic') !== 'dynamic')) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objectMotions', index, 'bodyGroup'], message: '运动轨迹只能关联动态对象组，楼梯和场地应保持固定' });
    if (motion.keyframes[0]?.at !== 0) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objectMotions', index, 'keyframes', 0, 'at'], message: '运动轨迹必须从 0 秒开始' });
    if (motion.keyframes.at(-1)?.at !== 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objectMotions', index, 'keyframes', motion.keyframes.length - 1, 'at'], message: '运动轨迹必须覆盖到场景结束' });
    motion.keyframes.forEach((point, pointIndex) => {
      if (pointIndex && point.at <= motion.keyframes[pointIndex - 1].at) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objectMotions', index, 'keyframes', pointIndex, 'at'], message: '对象运动关键帧必须按时间递增且不重复' });
    });
  });
  if (plan.camera && plan.camera.position.every((value, index) => Math.abs(value - plan.camera!.target[index]) < .0001)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["camera"], message: "相机位置与注视目标不能重合" });
  const cameraIds = new Set<string>();
  plan.cameras?.forEach((item, index) => {
    if (cameraIds.has(item.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["cameras", index, "id"], message: "机位 ID 不能重复" });
    cameraIds.add(item.id);
    if (item.position.every((value, axis) => Math.abs(value - item.target[axis]) < .0001)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["cameras", index], message: "相机位置与注视目标不能重合" });
    if (item.motion) {
      const followIndex = item.motion.follow?.objectIndex;
      if (followIndex !== undefined && (!plan.objects[followIndex] || plan.objects[followIndex].hidden)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cameras', index, 'motion', 'follow'], message: '跟随主体必须是场景中存在的可见物体' });
      const points = item.motion.waypoints ?? [];
      const seen = new Set<number>();
      points.forEach((point, pointIndex) => {
        if (seen.has(point.at)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cameras', index, 'motion', 'waypoints', pointIndex, 'at'], message: '中间关键帧时间不能重复' });
        seen.add(point.at);
        if (pointIndex && point.at <= points[pointIndex - 1].at) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cameras', index, 'motion', 'waypoints', pointIndex, 'at'], message: '中间关键帧必须按时间递增' });
      });
      if (points.every((point, pointIndex) => point.at > (pointIndex ? points[pointIndex - 1].at : 0) && point.at < 1)) {
        const segment = unsafeWebSceneCameraSegment(item, item.motion);
        if (segment !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cameras', index, 'motion'], message: `第 ${segment} 段运镜路径经过注视目标，请调整相邻关键帧` });
      }
    }
  });
  if (plan.activeCameraId && !cameraIds.has(plan.activeCameraId)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["activeCameraId"], message: "当前机位必须存在于机位列表" });
  const active = plan.cameras?.find(item => item.id === plan.activeCameraId);
  if (active && (!plan.camera || active.position.some((value, axis) => Math.abs(value - plan.camera!.position[axis]) > .0001)
    || active.target.some((value, axis) => Math.abs(value - plan.camera!.target[axis]) > .0001)
    || Math.abs((active.fov ?? 40) - (plan.camera.fov ?? 40)) > .0001)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["camera"], message: "导出机位必须与当前选中机位一致" });
  }
});
export type WebModelingPlan = z.infer<typeof webModelingPlanSchema>;
/** Preserve stable ownership through an explicit editor rename or deletion.
 * New unbound manual shapes remain legacy-compatible; never infer their owner. */
export function retainSceneObjectBindings(plan:WebModelingPlan,objects:WebModelingPlan['objects'],rename?:{from:string;to:string}){
 if(!plan.objectBindings)return {};
 const names=new Set(objects.map(o=>o.name));
 const objectBindings=plan.objectBindings.map(b=>({...b,memberNames:b.memberNames.map(name=>rename&&name===rename.from?rename.to:name).filter(name=>names.has(name))})).filter(b=>b.memberNames.length);
 const ids=new Set(objectBindings.map(b=>b.id));
 return{objectBindings,...(plan.objectRelations?{objectRelations:plan.objectRelations.filter(r=>ids.has(r.subjectId)&&ids.has(r.referenceId))}:{})};
}
export type { WebSceneObjectMotion } from './webSceneObjectMotion';
// Compatibility aliases are read-only migration names for old project snapshots.
export const blenderModelingPlanSchema = webModelingPlanSchema;
export type BlenderModelingPlan = WebModelingPlan;
export type { BlenderModelingJob } from "./blenderModeling";
