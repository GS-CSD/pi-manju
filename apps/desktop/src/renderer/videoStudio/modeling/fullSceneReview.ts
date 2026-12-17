import { fullBlenderSceneSchema, parseVideoStudioPlannerReply, sceneReviewCanonical, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { FullSceneReviewResult } from '../../../canvas/scene/fullSceneTypes';
import { assertSceneReviewCurrent } from './sceneReviewGuard';

/** A visual suggestion remains a proposal for exactly the rendered node/version. */
export function fullSceneReviewReply(project: VideoProject, result: FullSceneReviewResult) {
  const {job, request, reply} = result;
  if (project.id !== job.projectId || project.headRevision !== job.baseRevision || job.status !== 'succeeded' || job.review?.status !== 'completed') throw Error('渲染复核来源已失效，请重新渲染当前场景。');
  assertSceneReviewCurrent(project, {nodeId: job.nodeId, contextKey: job.contextKey});
  const parsed = parseVideoStudioPlannerReply(reply.text, {expectedBaseRevision: job.baseRevision, expectedRequest: request});
  if (parsed.kind !== 'proposal') return parsed;
  const operations = parsed.proposal.operations.filter(op => op.type !== 'setBrief');
  if (operations.length !== 1 || operations[0].type !== 'setNodeParams' || operations[0].nodeId !== job.nodeId) throw Error('渲染复核只能提出对当前建模节点的修正，未应用其他改动。');
  const node = project.graph.nodes.find(item => item.id === job.nodeId)!;
  const {modelingPlan: before, ...beforeParams} = node.params;
  const {modelingPlan: after, ...afterParams} = operations[0].params;
  if (Object.keys(afterParams).length && sceneReviewCanonical(beforeParams) !== sceneReviewCanonical(afterParams)) throw Error('渲染复核不能改动场景以外的参数。');
  const plan = fullBlenderSceneSchema.parse(after);
  if (sceneReviewCanonical(plan) === sceneReviewCanonical(fullBlenderSceneSchema.parse(before))) throw Error('复核未产生场景变化；本轮保留复核记录，不重复渲染。');
  const brief = parsed.proposal.operations.find(op => op.type === 'setBrief');
  if (brief && sceneReviewCanonical(brief.brief) !== sceneReviewCanonical(project.brief)) throw Error('渲染复核必须保留原始简报，不能修改创作目标。');
  // setNodeParams replaces all params; retain any omitted non-scene fields explicitly.
  operations[0].params = {...node.params, modelingPlan: JSON.parse(JSON.stringify(plan))};
  return parsed;
}
