import type { FullSceneAutomationStart, FullSceneAutomationTask } from '../scene/fullSceneAutomationTypes';
import type { VideoStudioJob } from '@jarvis/runtime/videoStudio/jobs';

/** Host authorization for one existing node; provider bindings and output settings stay fixed. */
export type NodeAutomationStart = Omit<FullSceneAutomationStart, 'planHash' | 'renderConstraints' | 'settingsMode'> & { maxGenerations: number };
export type NodeAutomationTask = FullSceneAutomationTask & {
  kind: string;
  generations?: number;
  maxGenerations?: number;
  lastJob?: Pick<VideoStudioJob, 'id' | 'status' | 'revisionId' | 'inputHash' | 'connectionId' | 'operationId' | 'modelId'>;
  outputDigest?: string;
  evidenceScope?: string;
};
export type NodeAutomationLookup = { projectId: string; nodeId?: string; taskId?: string };
