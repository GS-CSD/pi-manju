import { fullBlenderSceneSchema, parseVideoStudioPlannerReply, sceneReviewCanonical, sceneReviewContextKey, type VideoProject } from '@jarvis/runtime/videoStudio/browser';

/** Host/browser neutral: never trusts a proposal outside the exact source snapshot. */
export function validateFullSceneProposalReply(project: VideoProject, source: { nodeId: string; baseRevision: string; contextKey: string; request: string; text: string }) {
  if (project.headRevision !== source.baseRevision || sceneReviewContextKey(project, source.nodeId) !== source.contextKey) throw Error('FULL_SCENE_AUTOMATION_STALE');
  let parsed: ReturnType<typeof parseVideoStudioPlannerReply>;
  try { parsed = parseVideoStudioPlannerReply(source.text, { expectedBaseRevision: source.baseRevision, expectedRequest: source.request }); }
  catch { throw Error('FULL_SCENE_AUTOMATION_INVALID_PROPOSAL'); }
  if (parsed.kind !== 'proposal') return parsed;
  const brief = parsed.proposal.operations.filter(op => op.type === 'setBrief');
  const edits = parsed.proposal.operations.filter(op => op.type !== 'setBrief');
  if (brief.length !== 1 || sceneReviewCanonical(brief[0].brief) !== sceneReviewCanonical(project.brief) || edits.length !== 1 || edits[0].type !== 'setNodeParams' || edits[0].nodeId !== source.nodeId) throw Error('FULL_SCENE_AUTOMATION_INVALID_PROPOSAL');
  const node = project.graph.nodes.find(item => item.id === source.nodeId)!;
  const { modelingPlan: before, ...beforeParams } = node.params;
  const { modelingPlan: after, ...afterParams } = edits[0].params;
  if (Object.keys(afterParams).length && sceneReviewCanonical(beforeParams) !== sceneReviewCanonical(afterParams)) throw Error('FULL_SCENE_AUTOMATION_INVALID_PROPOSAL');
  const oldPlan = fullBlenderSceneSchema.parse(before), plan = fullBlenderSceneSchema.parse(after);
  if (oldPlan.durationSeconds !== plan.durationSeconds || oldPlan.fps !== plan.fps || sceneReviewCanonical(oldPlan.output) !== sceneReviewCanonical(plan.output)) throw Error('FULL_SCENE_AUTOMATION_INVALID_PROPOSAL');
  if (oldPlan.script === plan.script) throw Error('FULL_SCENE_AUTOMATION_NO_CHANGE');
  edits[0].params = { ...node.params, modelingPlan: JSON.parse(JSON.stringify(plan)) };
  return parsed;
}

/** Natural language, even with the marker, is not a structured acceptance. */
export function fullSceneReviewPassed(text: string): boolean {
  try { const value = JSON.parse(text.trim().replace(/^```json\s*/, '').replace(/\s*```$/, '')); return value?.kind === 'clarification' && Object.keys(value).every(key => ['kind', 'message'].includes(key)) && typeof value.message === 'string' && value.message.trim().endsWith('<FULL_SCENE_REVIEW_PASS>'); }
  catch { return false; }
}
