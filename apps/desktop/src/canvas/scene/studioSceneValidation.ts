import type { ZodIssue } from 'zod';
import { threeSceneSchema, fullBlenderSceneSchema, webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { PiToolError, PiToolValidationError } from '../../agent/tools/errors';

const sceneFields = new Set('kind script fps version title background physics gravity groundZ camera cameras id name motion end easing follow objectIndex waypoints at activeCameraId durationSeconds output aspectRatio resolution events objectMotions keyframes time type objectGroup vector objects hidden locked bodyGroup bodyType friction restitution shape location scale rotation color roughness characterCardId prompt'.split(' '));
const sceneRules = new Set([
  '同一复合刚体组不能混合动态与固定物体', '事件时间不能超过场景时长', '冲量事件必须关联已存在的动态刚体组',
  'Three.js 源码为空、包含非法字符或超过长度限制', 'Blender 程序不能为空白', 'Blender 程序不能包含 NUL', 'Blender 程序 UTF-8 长度不能超过 192000 字节',
  '相机位置与注视目标不能重合', '机位 ID 不能重复', '跟随主体必须是场景中存在的可见物体',
  '中间关键帧时间不能重复', '中间关键帧必须按时间递增', '当前机位必须存在于机位列表', '导出机位必须与当前选中机位一致'
]);

// Project schema rules, never the submitted values or raw exception message.
function describeIssue(issue: ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type': return `应为 ${issue.expected}`;
    case 'too_big': return `最大值或长度为 ${issue.maximum}`;
    case 'too_small': return `最小值或长度为 ${issue.minimum}`;
    case 'invalid_enum_value': return `允许值：${issue.options.join('、')}`;
    case 'invalid_literal': return `必须为 ${issue.expected}`;
    case 'unrecognized_keys': return '包含不支持的字段，请使用 studio_3d_capabilities 返回的 planContract';
    case 'custom': return sceneRules.has(issue.message) || /^第 \d+ 段运镜路径经过注视目标，请调整相邻关键帧$/.test(issue.message) ? issue.message : '场景对象、刚体分组或相机参数不一致';
    default: return '格式或数值不符合场景字段规则';
  }
}

export function parseStudioScenePlan(value: unknown, prefix = '') {
  const field = (name: string) => [prefix, name].filter(Boolean).join('.') || '$';
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PiToolValidationError([{path:field(''),code:'invalid_type',
      message:'需要完整场景对象。新建空白 Blender 节点时请省略 modelingPlan，创作目标写在 params.sourceRequest。'}]);
  }
  const version = 'version' in value ? value.version : undefined;
  if (version !== 1 && version !== 2 && version !== 3) {
    throw new PiToolValidationError([{path:field('version'),code:'invalid_version',
      message:'场景版本必须是数字 1（基础几何）、2（Blender）或 3（Three.js）。空白 Blender 节点请省略 modelingPlan。'}]);
  }
  const schema = version === 1 ? webModelingPlanSchema : version === 2 ? fullBlenderSceneSchema : threeSceneSchema;
  const result = schema.safeParse(value);
  if (!result.success) throw new PiToolValidationError(result.error.issues.map(issue => ({
    path: field(issue.path.map(part => typeof part === 'number' ? part : sceneFields.has(part) ? part : '[field]').join('.')),
    code: issue.code,
    message: issue.code === 'invalid_union' && issue.path[0] === 'fps'
      ? (version === 3 ? '帧率可选 24、30 或 60' : '帧率可选 24 或 30') : describeIssue(issue)
  })));
  return result.data;
}

export function parseStudioSceneJson(source: string) {
  let value: unknown;
  try { value = JSON.parse(source); } catch { throw new PiToolError('scene_plan_json_invalid'); }
  return parseStudioScenePlan(value);
}

export function assertRenderableScenePlan(plan: ReturnType<typeof parseStudioScenePlan>) {
  if (plan.version === 2 || plan.version === 3) return plan; // Valid source only; execution still requires OS isolation.
  if (!plan.objects.length || plan.objects.every(object => object.hidden)) throw new PiToolError('scene_plan_empty');
  return plan;
}
