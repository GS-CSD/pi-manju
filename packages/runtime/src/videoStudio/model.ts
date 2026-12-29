import type { ProductionPlan } from "./productionGovernance";

export const VIDEO_PROJECT_SCHEMA_VERSION = "jarvis.video-project.v1" as const;
export const VIDEO_PROJECT_REVISION_SCHEMA_VERSION = "jarvis.video-project-revision.v1" as const;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export type AssetKind = "image" | "video" | "audio" | "caption" | "text" | "document" | "brand" | "model";
export type StudioNodeStatus =
  | "draft"
  | "blocked"
  | "queued"
  | "running"
  | "retrying"
  | "paused"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "stale"
  | "cached";

export type StudioPosition = { x: number; y: number };
export type StudioViewport = StudioPosition & { zoom: number };

export type VisualConsistencyCard = {
  id: string;
  label: string;
  description: string;
  visualAnchors: string[];
  referenceAssetIds?: string[];
};

export type VideoProjectBrief = {
  prompt: string;
  objective?: string;
  audience?: string;
  durationSeconds?: number;
  aspectRatio?: string;
  style?: string;
  constraints?: string[];
  acceptanceCriteria?: string[];
  characterCards?: VisualConsistencyCard[];
  sceneCards?: VisualConsistencyCard[];
};

export type CapabilityPort = {
  id: string;
  assetKinds: AssetKind[];
  multiple?: boolean;
  required?: boolean;
};

export type CapabilityDefinition = {
  id: string;
  version: string;
  title: string;
  manual?: {
    purpose: string;
    input: string;
    output: string;
    wiring: string;
    execution: string;
  };
  inputPorts: CapabilityPort[];
  outputPorts: CapabilityPort[];
  permissions: string[];
  risk: "low" | "medium" | "high";
};

export type StudioInputBinding =
  | { kind: "asset"; assetId: string }
  | { kind: "literal"; value: JsonValue };

export type ProviderBinding = {
  connectionId: string;
  modelId?: string;
  operationId?: string;
};

export type StudioNode = {
  id: string;
  capabilityId: string;
  capabilityVersion: string;
  title: string;
  /** Short role summary used by Pi and execution adapters to identify this node. */
  description?: string;
  position: StudioPosition;
  groupId?: string;
  /** Visual width only. Never forwarded as generation parameters. */
  canvasWidth?: number;
  visualLocks?: Array<{cardId:string; text:string; references:string[];positions?:number[]}>;
  inputs: Record<string, StudioInputBinding[]>;
  params: JsonObject;
  providerBinding?: ProviderBinding;
  approval: "approved" | "required" | "rejected";
  status: StudioNodeStatus;
  outputAssetIds: string[];
  lastSuccessfulHash?: string;
  jobId?: string;
};

export type StudioEdge = {
  id: string;
  sourceNodeId: string;
  sourcePortId: string;
  targetNodeId: string;
  targetPortId: string;
};

export type LocalRecipe = {
  id:string; title:string; mode:'image'|'video'|'sequence'; instruction:string;
  proposedAt:string; approvedAt?:string;
};

export type StudioGraph = {
  recipes?: LocalRecipe[];
  styleCards?: VisualConsistencyCard[];
  mediaTemplates?: Array<{id:string; title:string; capabilityId:string; params:JsonObject}>;
  autoEditingHubDismissed?: boolean;
  nodes: StudioNode[];
  edges: StudioEdge[];
  viewport: StudioViewport;
};

export type AssetProvenance = {
  source: "upload" | "url" | "generated" | "derived";
  sourceUrl?: string;
  nodeId?: string;
  revisionId?: string;
  providerConnectionId?: string;
  modelId?: string;
  providerTaskId?: string;
  prompt?: string;
  params?: JsonObject;
  parentAssetIds: string[];
};

export type StudioAsset = {
  localVideoUri?: string;
  text?: string;
  id: string;
  kind: AssetKind;
  name: string;
  uri: string;
  checksum?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  candidateGroupId?: string;
  selected?: boolean;
  provenance: AssetProvenance;
  createdAt: string;
};

export type TimelineTrackKind = "video" | "voice" | "caption" | "music";
export type TimelineTrack = {
  id: string;
  kind: TimelineTrackKind;
  title: string;
  exclusive: boolean;
  muted?: boolean;
  solo?: boolean;
  locked?: boolean;
};

export type TimelineTransition = {
  type: "cut" | "fade" | "dissolve";
  durationSeconds: number;
};

export type TimelineVisualTransform = {
  offsetX: number;
  offsetY: number;
  scale: number;
  rotationDegrees?: number;
  crop: { left: number; top: number; right: number; bottom: number };
};

export type TimelineVisualMotion = {
  end: Pick<TimelineVisualTransform, "offsetX" | "offsetY" | "scale"> & { rotationDegrees: number };
  keyframes?: { at: number; value: TimelineVisualMotion["end"] }[];
};

export type TimelineClip = {
  id: string;
  trackId: string;
  assetId: string;
  startSeconds: number;
  sourceInSeconds: number;
  sourceOutSeconds: number;
  transition?: TimelineTransition;
  visualTransform?: TimelineVisualTransform;
  visualMotion?: TimelineVisualMotion;
  visualFadeInSeconds?: number;
  visualFadeOutSeconds?: number;
  dissolveTo?: { nextClipId: string; durationSeconds: number };
  volume?: number;
  fadeInSeconds?: number;
  fadeOutSeconds?: number;
  captionText?: string;
};

export type StudioTimeline = {
  fps: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
};

export type VideoProject = {
  coverAssetId?: string;
  production?: ProductionPlan;
  schemaVersion: typeof VIDEO_PROJECT_SCHEMA_VERSION;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  headRevision: string;
  brief: VideoProjectBrief;
  graph: StudioGraph;
  timeline: StudioTimeline;
  assetIndex: Record<string, StudioAsset>;
  providerBindings: Record<string, ProviderBinding>;
  renderSettings: {
    width: number;
    height: number;
    fps: number;
    format: "mp4";
  };
  budget: {
    limitCents?: number;
    approvalThresholdCents?: number;
  };
};

export type VideoProjectRevision<TOperation = unknown> = {
  schemaVersion: typeof VIDEO_PROJECT_REVISION_SCHEMA_VERSION;
  id: string;
  projectId: string;
  parentRevision: string;
  createdAt: string;
  operations: TOperation[];
};

export type CreateEmptyVideoProjectInput = {
  id: string;
  title: string;
  prompt: string;
  createdAt: string;
  initialRevisionId: string;
};

export function createEmptyVideoProject(input: CreateEmptyVideoProjectInput): VideoProject {
  return {
    schemaVersion: VIDEO_PROJECT_SCHEMA_VERSION,
    id: input.id,
    title: input.title,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    headRevision: input.initialRevisionId,
    brief: { prompt: input.prompt },
    graph: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
    timeline: { fps: 30, tracks: [], clips: [] },
    assetIndex: {},
    providerBindings: {},
    renderSettings: { width: 1920, height: 1080, fps: 30, format: "mp4" },
    budget: {}
  };
}

export function cloneVideoProject(project: VideoProject): VideoProject {
  return structuredClone(project);
}
