import { sceneReviewContextKey, type VideoProject } from '@jarvis/runtime/videoStudio/browser';

/** Used again at the moment a reply or reviewed patch would affect the canvas. */
export function assertSceneReviewCurrent(project: VideoProject, source: { nodeId: string; contextKey: string }): void {
  let current: string | undefined;
  try { current = sceneReviewContextKey(project, source.nodeId); } catch { /* Deleted/replaced node is stale too. */ }
  if (current !== source.contextKey) throw Error('场景或目标已变化，旧截图结论及修正方案不能应用，请重新截图复核');
}
