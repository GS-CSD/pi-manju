import { sceneBoardInput, fullBlenderSceneSchema, type VideoProject } from '@jarvis/runtime/videoStudio/browser';

/** An empty modeling node is a scope, not a host-authored artistic seed. */
export function blankSceneNode(project: VideoProject, nodeId: string) {
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (node?.capabilityId !== 'model.generate' || node.params.modelingPlan !== undefined) throw Error('FULL_SCENE_AUTOMATION_BLANK_REQUIRED');
  return node;
}

export function fullSceneCreationGoal(project: VideoProject, nodeId: string) {
  const node = blankSceneNode(project,nodeId);
  const goal = node.params.sourceRequest ?? node.params.prompt ?? project.brief.prompt;
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 20_000) throw Error('FULL_SCENE_AUTOMATION_GOAL_REQUIRED');
  return goal;
}

/** Preserve the user's declared deliverable; never silently round or reduce it. */
export function fullSceneCreationContract(project: VideoProject, nodeId: string) {
  const node = blankSceneNode(project, nodeId);
  fullSceneCreationGoal(project,nodeId);
  const { width, height, fps } = project.renderSettings;
  const outputs = [
    { width: 1280, height: 720, aspectRatio: '16:9', resolution: '720p' },
    { width: 720, height: 1280, aspectRatio: '9:16', resolution: '720p' },
    { width: 720, height: 720, aspectRatio: '1:1', resolution: '720p' },
    { width: 1920, height: 1080, aspectRatio: '16:9', resolution: '1080p' },
    { width: 1080, height: 1920, aspectRatio: '9:16', resolution: '1080p' },
    { width: 1080, height: 1080, aspectRatio: '1:1', resolution: '1080p' }
  ] as const;
  const output = outputs.find(item => item.width === width && item.height === height);
  const linked=node.params.storyboardSequence || node.params.storyboardScene;
  const timing=linked ? sceneBoardInput(project,nodeId) : undefined;
  const durationSeconds = timing ? Math.ceil(timing.duration) : node.params.durationSeconds ?? project.brief.durationSeconds;
  if (!output || ![24, 30].includes(fps) || (project.brief.aspectRatio !== undefined && project.brief.aspectRatio !== output.aspectRatio)
    || (durationSeconds !== undefined && (typeof durationSeconds !== 'number' || !Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 120))) {
    throw Error('FULL_SCENE_AUTOMATION_OUTPUT_UNSUPPORTED');
  }
  return { version: 2 as const, kind: 'blender-program' as const, fps, output: { aspectRatio: output.aspectRatio, resolution: output.resolution },
    ...(durationSeconds !== undefined ? { durationSeconds } : {}), durationRange: { min: 1, max: 120 } };
}

export function parseInitialSceneProgram(project: VideoProject, nodeId: string, programJson: string) {
  const contract = fullSceneCreationContract(project, nodeId);
  const plan = fullBlenderSceneSchema.parse(JSON.parse(programJson));
  if (plan.fps !== contract.fps || plan.output.aspectRatio !== contract.output.aspectRatio || plan.output.resolution !== contract.output.resolution
    || contract.durationSeconds !== undefined && plan.durationSeconds !== contract.durationSeconds) throw Error('FULL_SCENE_AUTOMATION_OUTPUT_CHANGED');
  return plan;
}
