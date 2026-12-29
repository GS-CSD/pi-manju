import type { BlenderProductionTask } from '@jarvis/runtime/videoStudio/browser';

/** The complete immutable plan already lives in the host task, not in every video asset. */
export function blenderProductionProvenance(task: Pick<BlenderProductionTask,'id'|'nodeId'|'planKey'>,sourceRevision:string) {
  return {sourceSceneNodeId:task.nodeId,sourceRevision,renderEngine:'blender-production',productionTaskId:task.id,productionPlanKey:task.planKey};
}
