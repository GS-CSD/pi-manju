import type { VideoProject } from '@jarvis/runtime/videoStudio/browser';

/** Metadata supplied by the editor; it is not an attestation from a trusted renderer. */
export type SceneReviewCapture = {
  camera: { position: [number, number, number]; target: [number, number, number]; fov?: number };
  endpoint: string;
  timeSeconds: number;
  /** Canonical validated plan at the instant of capture; optional for legacy records. */
  planKey?: string;
};
export type SceneReviewEvidenceSummary = {
  id: string;
  requestId: string;
  baseRevision: string;
  sceneHash: string;
  createdAt: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  current: boolean;
  summary?: string;
  model?: string;
  engine?: string;
  source: 'browser_webgl' | 'browser_code_video' | 'browser_final_video' | 'blender_gateway';
  observation?: import('./blenderGatewayTypes').BlenderGatewayObservation;
  media?: MediaEvidenceMetadata;
  sampleTimes?: number[];
  parentEvidenceId?: string;
  analysis?: import('../../shotQualityAnalysisService').ShotAnalysisResult;
  acceptance: 'not_assessed';
  imageCount: number;
  capture?: SceneReviewCapture;
};
export type ListSceneReviewEvidenceInput = { project: VideoProject; nodeId: string };
export type SceneReviewEvidenceDetail = { record: SceneReviewEvidenceSummary; images: string[] };
export type GetSceneReviewEvidenceInput = ListSceneReviewEvidenceInput & { id: string };
export type MediaEvidenceMetadata = { kind: 'code_video' | 'final_video'; sha256: string; bytes: number; durationSeconds: number; width: number; height: number };
export type MediaEvidenceInput = ListSceneReviewEvidenceInput & {
  requestId: string; sourceKey: string; media: MediaEvidenceMetadata;
  frames: Array<{ seconds: number; mimeType: 'image/jpeg'; dataUrl: string }>;
};
export type ReviewMediaEvidenceInput = ListSceneReviewEvidenceInput & {
  evidenceId: string; requestId: string; connectionId: string; modelId: string; confirmedImageInput: true;
};
