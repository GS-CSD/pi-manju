import type { SaveStoredProjectInput, StoredStudioProject } from '../../projectDatabase';
import type { NodeAgentTaskRuntime } from '../execution/nodeAgentTaskTypes';
import type { FullSceneJob, FullSceneLookup, FullSceneMovieJob, FullSceneReviewInput, FullSceneStartInput, FullSceneTarget } from './fullSceneTypes';
import type { PiStudioAgentInput, PiStudioAgentReply, PiStudioScopedExecution } from '../../agent/pi/agentService';

export type FullSceneScopedExecution = PiStudioScopedExecution & { beforeModelRequest(round: number, signal: AbortSignal): Promise<void> };

export type FullSceneRenderConstraints = { engine: 'BLENDER_EEVEE' | 'BLENDER_EEVEE_NEXT' | 'CYCLES'; samples: number; device?: 'CPU' | 'GPU' };
export type FullSceneAutomationPolicy = { maxModelCalls?: number | null; noProgressLimit?: number | null; maxToolCalls: number; maxRepairs: number; maxDurationMs: number };
export type FullSceneAutomationStart = {
  projectId: string; nodeId: string; baseRevision: string;
  engine: FullSceneReviewInput['engine']; model: { provider: string; id: string }; thinkingLevel?: FullSceneReviewInput['thinkingLevel'];
  publishToCanvas?: true;
  storyboardImages?: {assetIds:string[];images:string[]};
  confirmedExecution: true; confirmedImageInput: true; confirmedAutoApply: true; policy: FullSceneAutomationPolicy;
} & (
  | { creationMode: 'blank'; settingsMode: 'agent'; planHash?: never; renderConstraints?: never }
  | ({ creationMode?: 'existing'; planHash: string } & (
      | { settingsMode: 'agent'; renderConstraints?: FullSceneRenderConstraints }
      | { settingsMode?: 'explicit'; renderConstraints: FullSceneRenderConstraints }
    ))
);
export type FullSceneAutomationLookup = { projectId: string; nodeId?: string; taskId?: string };
export type FullSceneAutomationTask = {
  /** New tasks always include kind; optional for legacy bridge consumers. */
  kind?: string;
  id: string; projectId: string; nodeId: string; baseRevision: string; currentRevision: string;
  status: 'running' | 'completed' | 'needs_attention' | 'cancelled';
  /** Accepted host effects are still draining; callers must keep polling/exclusion active. */
  settling?: boolean;
  phase: 'creating' | 'rendering' | 'repairing' | 'reviewing' | 'exporting' | 'finished';
  creationMode?: 'blank' | 'existing';
  /** True only after the initial source has been accepted by the original project CAS. */
  programCreated?: boolean;
  toolCalls: number; modelCalls: number; repairs: number; policy: FullSceneAutomationPolicy;
  /** Present on newly authorized tasks; legacy journals did not record these constraints. */
  renderConstraints?: FullSceneRenderConstraints;
  settingsMode?: 'agent' | 'explicit';
  route?: {engine:FullSceneReviewInput['engine'];provider:string;modelId:string;thinkingLevel?:FullSceneReviewInput['thinkingLevel']};
  history: { at: string; phase: FullSceneAutomationTask['phase']; code: string }[];
  outputAssetId?: string; outputNodeId?: string;
  lastRun?: FullSceneJob; message?: string; error?: string; createdAt: string; updatedAt: string;
};
export type FullSceneAutomationOptions = {
  sharedRuntime?: NodeAgentTaskRuntime;
  directory: string;
  getProject(id: string): Promise<StoredStudioProject | undefined>;
  saveProject(input: SaveStoredProjectInput): Promise<StoredStudioProject>;
  scenes: {
    /** Original service may still be flushing a terminal manifest before releasing its reservation. */
    isBusy?(): boolean;
    start(input: FullSceneStartInput): Promise<FullSceneJob>;
    get(input: FullSceneLookup): Promise<FullSceneJob | undefined>;
    cancel(input: FullSceneTarget): Promise<unknown>;
    capture(input: FullSceneTarget): Promise<{ job: FullSceneJob; imageDataUrls: string[] }>;
    startMovie(input: FullSceneTarget & { confirmedExecution: true }): Promise<FullSceneMovieJob>;
    getMovie(input: FullSceneTarget): Promise<FullSceneMovieJob | undefined>;
    cancelMovie(input: FullSceneTarget): Promise<unknown>;
  };
  isAgentBusy(): boolean;
  runAgent(input: PiStudioAgentInput, execution: FullSceneScopedExecution): Promise<PiStudioAgentReply>;
  cancelAsk(id: string): void;
};
