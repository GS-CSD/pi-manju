import type { VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { FullSceneProcess } from './fullSceneSandbox';
export type FullSceneTarget = { projectId: string; nodeId: string; runId: string };
export type FullSceneLookup = { projectId: string; nodeId: string; runId?: string };
export type FullSceneRenderSettings = import('zod').infer<typeof import('./fullSceneRenderSettings').fullSceneRenderSettingsSchema>;
export type FullSceneStartInput = { projectId: string; nodeId: string; baseRevision: string; planHash: string; confirmedExecution: true };
export type FullSceneMovieJob = {
  status: 'running' | 'succeeded' | 'failed' | 'cancelled'; runId: string; projectId: string; nodeId: string;
  video?: string; error?: string; createdAt: string; updatedAt: string;
  evidence?: { width: number; height: number; fps: number; frames: number; durationSeconds: number; bytes: number; sha256: string; inputBlendHash: string };
};
export type FullSceneReviewInput = FullSceneTarget & { automationReview?: true; requestId: string; engine: 'pi' | 'codex' | 'dsh'; model: { provider: string; id: string }; thinkingLevel?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto'; confirmedImageInput: true };
export type FullSceneReply = { text: string; provider?: string; model?: string; engine?: 'pi' | 'codex' | 'dsh' };
export type FullSceneJob = {
  id: string; projectId: string; nodeId: string; baseRevision: string; planHash: string; contextKey: string; createdAt: string; updatedAt: string;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled'; error?: string;
  /** Untrusted auxiliary location only; never a success or safety attestation. No exception messages. */
  diagnostic?: { stage: 'build' | 'render'; exception: string; line?: number };
  files?: { blend: string; start: string; middle: string; end: string; cameraStart?: string; cameraMiddle?: string; cameraEnd?: string };
  statistics?: { objects: number; meshes: number; materials: number; lights: number; cameras: number };
  renderSettings?: FullSceneRenderSettings;
  movie?: FullSceneMovieJob;
  review?: { requestId: string; status: 'running' | 'completed' | 'failed' | 'cancelled'; text?: string; model?: string; engine?: 'pi' | 'codex' | 'dsh'; createdAt: string; request?: string; errorCode?: string };
};
export type FullSceneReviewResult = { request: string; reply: FullSceneReply; job: FullSceneJob };
export type FullSceneAsk = (input: { requestId: string; project: VideoProject; selectedNodeId: string; request: string; imageDataUrls: string[]; engine: 'pi' | 'codex' | 'dsh'; model: { provider: string; id: string }; thinkingLevel?: FullSceneReviewInput['thinkingLevel']; modelingIteration: true }) => Promise<FullSceneReply>;
export type FullSceneServiceOptions = {
  directory: string; getProject: (id: string) => VideoProject | undefined | Promise<VideoProject | undefined>;
  blenderPath?: string; /** @deprecated Ignored: author settings are never overridden. */ samples?: number; /** @deprecated Ignored. */ denoise?: boolean; timeoutMs?: number; /** Model review budget, independent from Blender execution. */ reviewTimeoutMs?: number;
  /** Host-only whole movie phase budget, capped at twenty minutes. */ movieTimeoutMs?: number;
  cancelReview?: (requestId: string) => void;
  /** Host test seam only. Never bridge caller-controlled execution dependencies. */
  execute?: (input: FullSceneProcess) => Promise<void>;
};
