import type { VideoProject } from '@jarvis/runtime/videoStudio/browser';

/** Endpoint/caller configuration is host-only and is never supplied by the model or renderer. */
export type BlenderGatewayStatus = {
  configured: boolean; connected: boolean; captureAvailable: boolean;
  mode: 'read_only'; arbitraryPython: false; message: string;
};
export type BlenderGatewayObservation = {
  gatewayId: string; sessionId: string; instanceId: string;
  /** Digest of observable session state, NOT a Blender scene fingerprint. */
  stateHash: string; imageSha256: string; capturedAt: string;
  sourceBinding: 'external_scene_unverified';
  view: 'viewport' | 'camera'; cameraAndTime: 'not_reported' | 'gateway_reported';
  /** Null means the protocol cannot attest a complete scene state. */
  sceneFingerprint?: null;
  /** Digest binds this image/session to the reported camera sample, not the whole scene. */
  sampleFingerprint?: string;
  sample?: BlenderGatewayCameraSample;
};
export type BlenderGatewayCameraSample = {
  camera: string; frame: number; viewMatrix: number[][]; width: number; height: number;
  previewOnly: true; dofIgnored: boolean; motionBlurIgnored: boolean;
};
/** Observe an already selected timeline frame; never seeks or changes Blender state. */
export type BlenderGatewayCaptureTarget = { camera: string; expectedFrame: number };
export type CaptureBlenderEvidenceInput = { project: VideoProject; nodeId: string; requestId: string; confirmedLocalCapture: true; target?: BlenderGatewayCaptureTarget };
export type ReviewBlenderEvidenceInput = { project: VideoProject; nodeId: string; requestId: string; evidenceId: string; connectionId: string; modelId: string; confirmedImageInput: true };
export type BlenderGatewayFrame = { observation: BlenderGatewayObservation; dataUrl: string };
