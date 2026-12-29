import {portraitPrompt} from './scriptCast';
import { needsRemoteCheck } from './remoteJob';
import {LIBTV_CLI,libtvConnection,LibTVError} from './libtvCli';
import {LIBLIB_BASE,buildLiblibRequest,liblibPathAllowed,liblibPoll,normalizeLiblib,LiblibInputError} from './liblib';
import {shotStart,resolvedShotStart} from './shotContinuationFrame';
import { buildViduRequest, normalizeViduResponse, VIDU_BASE_URL } from './vidu';
import {codexImageId,codexImagePrefix,codexImageOperation} from './codexImage';
import { createKlingManifest, KLING_BASE_URL, normalizeKlingResponse } from './kling';
import { buildJimengPollRequest, isJimengAdapter, normalizeJimengResponse } from "./jimeng";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { normalizeAi778Response } from "./ai778";
import { buildMediaProviderRequest } from "./mediaProviders";
import { parseCodeVideoHtml } from "./codeVideo";
import { supportsNodeCapability, buildTextRequest, extractTextResult, TextResponseError } from "./textAdapter";
import { resolveCanvasAgentInputs } from "./nodeAgents";
import {assetValue} from './nodeOutputs';
import {boardFrame,previousShotImage} from './storyboardModeling';
import { readTimedShot,storyboardSource,storyboardTable } from './timedShots';
import { acceptsEndFrame, acceptsShotFrame, videoDurations } from './videoDuration';
import { createVideoStudioCapabilityRegistry } from "./capabilityRegistry";
import { continuityPrompt, continuityReferenceAsset } from "./continuity";
import type { JsonObject, JsonValue, StudioNode, VideoProject } from "./model";
import { getFirstJsonPathValue, getJsonPathValues } from "./providerJsonPath";
import type {
  DiscoveredModel,
  ProviderConnection,
  ProviderJobMapping,
  ProviderManifest,
  ProviderOperation,
  ProviderRemoteJobStatus,
  ProviderRequestField
} from "./providerModel";
import { isJsonValue } from "./providerModel";
import { parseProviderConnection, parseProviderManifest } from "./providerSchema";
import { assertProviderUrlAllowed, buildProviderUrl } from "./providerUrl";

export const VIDEO_STUDIO_JOB_SCHEMA_VERSION = "jarvis.video-studio-job.v1" as const;
const capabilityRegistry = createVideoStudioCapabilityRegistry();

export type VideoStudioJobStatus =
  | "submitting"
  | "queued"
  | "running"
  | "retrying"
  | "paused"
  | "succeeded"
  | "failed"
  | "cancelled";

export type VideoStudioJobOutput = {
  localVideoUri?:string;
  uri: string;
  text?: string;
  mimeType?: string;
  checksum?: string;
};

export type VideoStudioJobError = {
  code: string;
  message: string;
  retryable: boolean;
};

export type VideoStudioJob = {
  schemaVersion: typeof VIDEO_STUDIO_JOB_SCHEMA_VERSION;
  id: string;
  projectId: string;
  revisionId: string;
  nodeId: string;
  capabilityId: string;
  connectionId: string;
  manifestId: string;
  manifestVersion: number;
  connectionFingerprint: string;
  manifestFingerprint: string;
  operationId: string;
  modelId?: string;
  status: VideoStudioJobStatus;
  remoteTaskId?: string;
  previousFrameId?: string;
  startFrameCheck?: {assetId:string;checksum:string;transport:'api'|'libtv';mode:'first_frame'};
  identityFrameId?: string;
  inputHash: string;
  idempotencyKey: string;
  requestSummary: {
    operationId: string;
    method: "GET" | "POST";
    origin: string;
    path: string;
    bodyFields: string[];
  };
  attempts: number;
  retryCount: number;
  nextPollAt?: string;
  progress?: number;
  outputs: VideoStudioJobOutput[];
  error?: VideoStudioJobError;
  diagnostics?: { httpStatus?: number; elapsedMs?: number; finishReason?: string; totalTokens?: number; failureKind?: string };
  textCheckpoint?: { rounds: number; text: string; complete: boolean };
  pauseReason?: "submission_outcome_unknown" | "cancellation_outcome_unknown" | "cancel_unsupported" | "poll_unconfirmed";
  createdAt: string;
  updatedAt: string;
  agentRun?: { runId: string; agentId: string; events: Array<{
    agentId: string; phase: string; fromAgentId?: string; edgeId?: string; portId?: string;
  }> };
};

export type ProviderExecutionContext = {
  connection: ProviderConnection;
  manifest: ProviderManifest;
  model?: DiscoveredModel;
};

export type PersistBinaryOutputInput = {
  job: VideoStudioJob;
  operation: ProviderOperation;
  response: Response;
  signal: AbortSignal;
  maxResponseBytes: number;
};

export type PersistInlineOutputsInput = {
  job: VideoStudioJob;
  operation: ProviderOperation;
  outputs: Array<{ base64: string; mimeType: string }>;
  signal: AbortSignal;
  maxResponseBytes: number;
};

export type CodexImageRequest = {account:string;model:string;prompt:string;referenceImage?:string;signal:AbortSignal};
export type VideoStudioJobRunnerDependencies = {
  recoverLibTV?(job:VideoStudioJob,variables:JsonObject):Promise<{output:VideoStudioJobOutput;remoteTaskId:string}|{failed:true}>;
  libtv?(job:VideoStudioJob,variables:JsonObject):Promise<{output:VideoStudioJobOutput;remoteTaskId:string}>;
  codexImage?(input:CodexImageRequest):Promise<{base64:string;mimeType:string}>;
  fetchImpl: typeof fetch;
  onRateLimit?(connectionId:string,delayMs:number):void;
  saveJob(job: VideoStudioJob): Promise<void>;
  resolveSecret(secretRef: string): Promise<string | undefined>;
  prepareInputVariables?(variables: JsonObject, operation: ProviderOperation): Promise<JsonObject>;
  signRequest?(input: { connection: ProviderConnection; operation: ProviderOperation; url: URL; headers: Headers; body?: BodyInit; signal: AbortSignal }): Promise<Headers>;
  now?: () => string;
  createJobId?: () => string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRetryAttempts?: number;
  random?: () => number;
  pollIntervalMs?: number;
  cacheVideo?(projectId:string,uri:string):Promise<string>;
  persistBinaryOutput?(input: PersistBinaryOutputInput): Promise<VideoStudioJobOutput[]>;
  persistInlineOutputs?(input: PersistInlineOutputsInput): Promise<VideoStudioJobOutput[]>;
};

export type VideoStudioJobRunOptions = { signal?: AbortSignal; recoverLibTVOnly?: true };

export type VideoStudioJobRunner = {
  submit(
    project: VideoProject,
    node: StudioNode,
    provider: ProviderExecutionContext,
    options?: VideoStudioJobRunOptions
  ): Promise<VideoStudioJob>;
  poll(
    job: VideoStudioJob,
    provider: ProviderExecutionContext,
    options?: VideoStudioJobRunOptions
  ): Promise<VideoStudioJob>;
  cancel(
    job: VideoStudioJob,
    provider: ProviderExecutionContext,
    options?: VideoStudioJobRunOptions
  ): Promise<VideoStudioJob>;
  resume(
    job: VideoStudioJob,
    project: VideoProject,
    node: StudioNode,
    provider: ProviderExecutionContext,
    options?: VideoStudioJobRunOptions
  ): Promise<VideoStudioJob>;
};

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_RETRY_ATTEMPTS = 3;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const TERMINAL_STATUSES = new Set<VideoStudioJobStatus>(["succeeded", "failed", "cancelled"]);
const TARGET_SEGMENT = /^[A-Za-z0-9_-]+$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

class KnownJobExecutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly retryAfterMs?: number
  ) {
    super(message);
  }
}

const jobIdSchema = z.string().trim().min(1).max(160).regex(SAFE_ID);
const fingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/);
const jobOutputUriSchema = z.string().url().superRefine((uri, context) => {
  const url = new URL(uri);
  if (url.protocol === "data:") {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Job output URI must not embed binary data." });
  } else if (!["http:", "https:", "file:", "jarvis-text:"].includes(url.protocol) || url.username || url.password) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Job output URI protocol is not supported." });
  }
});

const jobSchema: z.ZodType<VideoStudioJob> = z.object({
  schemaVersion: z.literal(VIDEO_STUDIO_JOB_SCHEMA_VERSION),
  id: jobIdSchema,
  projectId: jobIdSchema,
  revisionId: jobIdSchema,
  nodeId: jobIdSchema,
  capabilityId: jobIdSchema,
  connectionId: jobIdSchema,
  manifestId: jobIdSchema,
  manifestVersion: z.number().int().positive(),
  connectionFingerprint: fingerprintSchema,
  manifestFingerprint: fingerprintSchema,
  operationId: jobIdSchema,
  modelId: z.string().trim().min(1).optional(),
  status: z.enum(["submitting", "queued", "running", "retrying", "paused", "succeeded", "failed", "cancelled"]),
  remoteTaskId: z.string().trim().min(1).max(500).optional(),
  identityFrameId:z.string().min(1).max(512).optional(),
  startFrameCheck:z.object({assetId:z.string().min(1).max(512),checksum:z.string().regex(/^[0-9a-f]{64}$/),transport:z.enum(['api','libtv']),mode:z.literal('first_frame')}).strict().optional(),
  previousFrameId:z.string().min(1).max(512).optional(),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().trim().min(1).max(160),
  requestSummary: z.object({
    operationId: z.string().trim().min(1),
    method: z.enum(["GET", "POST"]),
    origin: z.string().url(),
    path: z.string().startsWith("/"),
    bodyFields: z.array(z.string())
  }).strict(),
  attempts: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
  nextPollAt: z.string().datetime().optional(),
  progress: z.number().min(0).max(1).optional(),
  outputs: z.array(z.object({
    uri: jobOutputUriSchema,
    localVideoUri: z.string().regex(/^\/api\/jarvis\/studio-media\/[\w-]+\/playback\/[a-f0-9]{64}\.mp4$/).optional(),
    text: z.string().min(1).max(200_000).optional(),
    mimeType: z.string().optional(),
    checksum: z.string().regex(/^[a-f0-9]{64}$/).optional()
  }).strict().superRefine((output, context) => {
    if (output.uri.startsWith("jarvis-text:") && !output.text) context.addIssue({ code: z.ZodIssueCode.custom, message: "Text output requires content." });
  })),
  error: z.object({ code: z.string(), message: z.string(), retryable: z.boolean() }).strict().optional(),
  diagnostics: z.object({ httpStatus: z.number().optional(), elapsedMs: z.number().optional(), finishReason: z.string().optional(), totalTokens: z.number().optional(), failureKind: z.string().optional() }).strict().optional(),
  textCheckpoint: z.object({ rounds: z.number().int().min(1).max(4), text: z.string().max(200_000), complete: z.boolean() }).strict().optional(),
  pauseReason: z.enum(["submission_outcome_unknown", "cancellation_outcome_unknown", "cancel_unsupported", "poll_unconfirmed"]).optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  agentRun: z.object({ runId: jobIdSchema, agentId: jobIdSchema, events: z.array(z.object({
    agentId: jobIdSchema, phase: z.string().max(80), fromAgentId: jobIdSchema.optional(),
    edgeId: jobIdSchema.optional(), portId: jobIdSchema.optional()
  }).strict()).max(600) }).strict().optional()
}).strict().superRefine((job, context) => {
  if (["queued", "running"].includes(job.status) && !job.remoteTaskId) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: `${job.status} jobs require a remote task ID.` });
  }
  if (job.status === "succeeded" && job.outputs.length === 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Succeeded jobs require at least one output." });
  }
  if (job.status === "failed" && !job.error) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Failed jobs require an error." });
  }
  if (job.status === "retrying" && (!job.error || !job.nextPollAt)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Retrying jobs require an error and next poll time." });
  }
  if (job.status === "paused" && (!job.error || !job.pauseReason)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Paused jobs require an error and pause reason." });
  }
  if (job.pauseReason === "poll_unconfirmed" && !job.remoteTaskId) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "An unresolved poll requires its original remote ID." });
  }
  if (TERMINAL_STATUSES.has(job.status) && job.nextPollAt) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Terminal jobs cannot retain a next poll time." });
  }
});

export function parseVideoStudioJob(value: unknown): VideoStudioJob {
  return jobSchema.parse(value);
}

function stableJson(value: JsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
}

function hashJson(value: JsonValue): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function fingerprintProviderValue(value: unknown): string {
  let canonical: unknown;
  try { canonical = JSON.parse(JSON.stringify(value)) as unknown; }
  catch { throw new Error("Provider configuration must be JSON serializable."); }
  if (!isJsonValue(canonical)) throw new Error("Provider configuration must be JSON serializable.");
  return hashJson(canonical);
}

function cloneJob(job: VideoStudioJob): VideoStudioJob {
  return structuredClone(job);
}

function operationForNode(node: StudioNode, manifest: ProviderManifest): ProviderOperation {
  const boundId = node.providerBinding?.operationId;
  if (boundId) {
    const operation = manifest.operations[boundId];
    if (!operation) throw new Error(`Provider operation ${boundId} was not found.`);
    if (!supportsNodeCapability(node.capabilityId, operation.capability)) {
      throw new Error(`Provider operation ${boundId} does not support ${node.capabilityId}.`);
    }
    return operation;
  }
  const candidates = Object.values(manifest.operations).filter(operation => supportsNodeCapability(node.capabilityId, operation.capability));
  if (candidates.length !== 1) throw new Error(`Node ${node.id} requires an explicit provider operation.`);
  return candidates[0];
}

export const unsupportedFrameInput='当前图片接口不能接收上一镜首帧，请选择支持参考图的图片模型。';
export function validateVideoStudioNodeProvider(
  node: StudioNode,
  providerInput: ProviderExecutionContext
): { connection: ProviderConnection; manifest: ProviderManifest; operation: ProviderOperation } {
  if (node.approval !== "approved") throw new Error(`Node ${node.id} requires approval before execution.`);
  const connection = parseProviderConnection(providerInput.connection);
  const manifest = parseProviderManifest(providerInput.manifest);
  if (manifest.status !== "approved") throw new Error("Draft provider manifests cannot execute jobs.");
  if (connection.manifestId !== manifest.id) {
    throw new Error(`Provider connection manifest ${connection.manifestId} does not match ${manifest.id}.`);
  }
  if (!node.providerBinding || node.providerBinding.connectionId !== connection.id) {
    throw new Error(`Node ${node.id} is not bound to provider connection ${connection.id}.`);
  }
  const operation = operationForNode(node, manifest);
  const modelId = node.providerBinding.modelId;
  if(manifest.id===LIBTV_CLI || operation.requestAdapter?.startsWith('libtv-') || libtvConnection(connection.id)){
    const kind=operation.capability==='video.generate'?'video':'image';
    if(manifest.id!==LIBTV_CLI || !libtvConnection(connection.id)||operation.id!=='libtv.'+kind||
       operation.requestAdapter!=='libtv-'+kind||!modelId?.startsWith('libtv-'+kind+'-'))
      throw new LibTVError('请重新选择当前 LibTV CLI 账号的模型。');
  }
  const shot = readTimedShot(node);
  if(operation.requestAdapter==='liblib-image' && shot?.role==='image'){
    if(modelId==='liblib-qwen' && shot.sequence>1)throw new LiblibInputError('Qwen Image 不能接收上一镜首帧，请选择 LibDream 或 IMG 1。');
    if((modelId==='liblib-star3'||modelId==='liblib-qwen') && /[^\x00-\x7f]/.test(String(node.params.prompt??'')))
      throw new LiblibInputError('星流 Star-3 和 Qwen Image 需要英文提示词。中文分镜请选择 LibDream 或 IMG 1。');
  }
  if (shot?.role==='image' && shot.sequence>1 && !(manifest.id===codexImageId && operation.id===codexImageOperation) &&
      !['libtv-image','liblib-image','seedream-image','jimeng-image','minimax-image','kling-image','vidu-image'].includes(operation.requestAdapter??'')) {
    throw Error(unsupportedFrameInput);
  }
  if (operation.capability === 'video.generate' && node.params.last_frame_url && !acceptsEndFrame(operation.requestAdapter,modelId)) {
    throw Error('当前视频接口不支持指定尾帧，请先清除尾帧图片或切换模型。');
  }
  if (shot?.role==='video' && node.params.chainFromTail && node.params.image_mode && node.params.image_mode!=='first_frame') {
    throw Error('尾帧接续必须使用首帧模式，请先切换图片用途。');
  }
  if (shot?.role === 'video' && (!modelId || ((!shot.direct || node.params.chainFromTail) && !acceptsShotFrame(operation.requestAdapter)) ||
      !videoDurations(operation.requestAdapter, modelId).includes(shot.request))) {
    throw Error('当前视频模型不支持此分镜的首帧或生成时长，请回到分镜表选择兼容模型并重新分段。');
  }
  if (modelId) {
    const model = providerInput.model;
    const capability = model?.capabilities.find(item =>
      item.id === operation.capability && item.verified && item.status !== "rejected" && (!item.operationId || item.operationId === operation.id)
    );
    if (!model || model.connectionId !== connection.id || model.remoteId !== modelId || !capability) {
      throw new Error(`Node ${node.id} requires a verified model capability for ${operation.capability}.`);
    }
  }
  return { connection, manifest, operation };
}

function codexReference(variables:JsonObject, operation:ProviderOperation) {
  if(operation.id!==codexImageOperation)return;
  const inputs=variables.inputs;
  if(!inputs || typeof inputs!=='object' || Array.isArray(inputs) || !inputs.connectedImages)return;
  const images=inputs.connectedImages;
  const image=Array.isArray(images)&&images.length===1?images[0]:undefined;
  const url=image&&typeof image==='object'&&!Array.isArray(image)?image.uri:undefined;
  if(typeof url!=='string'||url.length>12_000_000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url))
    throw Error('Codex Image 需要一张本地 PNG、JPEG 或 WebP 参考图，请在上一镜上传不超过 8 MB 的图片。');
  return url;
}

function buildInputVariables(project: VideoProject, node: StudioNode, operation: ProviderOperation, idempotencyKey?: string): JsonObject {
  // The standalone provider runner accepts an explicit node, even before it is saved to a canvas.
  const resolved = resolveCanvasAgentInputs({ ...project, graph: { ...project.graph,
    nodes: [...project.graph.nodes.filter(item => item.id !== node.id), node] } }, node.id);
  const inputs: JsonObject = { ...resolved };
  // Preserve the host-confirmed original-byte fingerprint until local media preparation.
  const pins=Array.isArray(node.params.imageAnchors)?node.params.imageAnchors:[];
  for(const values of Object.values(inputs))for(const value of Array.isArray(values)?values:[values]){
    if(!value||typeof value!=='object'||Array.isArray(value)||value.kind!=='image')continue;
    const pin=pins.find(p=>p&&typeof p==='object'&&!Array.isArray(p)&&p.assetId===value.id);
    if(pin&&typeof pin==='object'&&!Array.isArray(pin)&&typeof pin.verifiedChecksum==='string')value.verifiedSourceChecksum=pin.verifiedChecksum;
  }
  const timed = readTimedShot(node);
  const followFrame=timed?.role==='image' && timed.sequence>1;
  if (node.providerBinding?.connectionId.startsWith(codexImagePrefix) && !followFrame &&
      Object.values(resolved).flat().some(item=>item && typeof item==='object' && !Array.isArray(item) && item.kind==='image'))
    throw Error('Codex Image 当前仅支持文生图，请先移除图片节点的参考图。');
  const frameGuided = node.params.continuity && typeof node.params.continuity === "object" && !Array.isArray(node.params.continuity) && node.params.continuity.referenceMode === "ending_frame";
  // Keep the video edge as a scheduling dependency. Its content is replaced by the explicit ending-frame image path.
  if (frameGuided) {
    const content = node.params.frameGuidedContent;
    const previousId = content && typeof content === "object" && !Array.isArray(content) ? content.sourceNodeId : undefined;
    const frameId = content && typeof content === "object" && !Array.isArray(content) ? content.frameAssetId : undefined;
    const frameAsset = typeof frameId === "string" ? project.assetIndex[frameId] : undefined;
    const sourceAssetId = content && typeof content === "object" && !Array.isArray(content) ? content.sourceAssetId : undefined;
    const guidedImage = project.graph.edges.filter(edge => edge.targetNodeId === node.id && edge.targetPortId === "image")
      .map(edge => project.graph.nodes.find(source => source.id === edge.sourceNodeId))
      .find(source => source?.params.endingFrameAssetId === frameId && source?.inputs.reference?.some(binding => binding.kind === "asset" && binding.assetId === frameId));
    if (typeof previousId !== "string" || !frameAsset || frameAsset.kind !== "image" || !guidedImage) throw new Error("尾帧参考链路不完整，请重新规划镜头内容。");
    if (typeof sourceAssetId !== "string" || !frameAsset.provenance.parentAssetIds.includes(sourceAssetId)
      || !project.graph.nodes.find(source => source.id === previousId)?.outputAssetIds.includes(sourceAssetId)) throw new Error("尾帧来源视频已变化，请重新采样并审阅下一镜内容。");
    const previousNodes = project.graph.edges.filter(edge => edge.targetNodeId === node.id && edge.targetPortId === "video" && edge.sourceNodeId === previousId).map(edge => edge.sourceNodeId);
    const previousAssets = new Set(project.graph.nodes.filter(source => previousNodes.includes(source.id)).flatMap(source => source.outputAssetIds));
    if (Array.isArray(inputs.video)) inputs.video = inputs.video.filter(value => !value || typeof value !== "object" || Array.isArray(value) || typeof value.id !== "string" || !previousAssets.has(value.id));
  }
  const continuityAsset = frameGuided ? undefined : continuityReferenceAsset(project, node);
  if (continuityAsset && !Object.values(inputs).flat().some(value => value && typeof value === "object" && !Array.isArray(value) && value.kind === continuityAsset.kind && value.id === continuityAsset.id)) {
    const inputPort = continuityAsset.kind === "video" ? "video" : continuityAsset.kind === "image" ? "image" : undefined;
    if (inputPort) {
      const current = Array.isArray(inputs[inputPort]) ? inputs[inputPort] : [];
      inputs[inputPort] = [...current, { id: continuityAsset.id, kind: continuityAsset.kind, uri: continuityAsset.uri, ...(continuityAsset.mimeType ? { mimeType: continuityAsset.mimeType } : {}) }] as JsonValue;
    }
  }
  if (node.capabilityId === "video.generate" || node.capabilityId === "image.generate") {
    const images = Object.values(resolved).flat().filter(value => value && typeof value === "object" && !Array.isArray(value) && value.kind === "image");
    if (images.length) inputs.connectedImages = images;
  }
  // Character text belongs to the portrait. Timed requests carry identity
  // through reference images, never by appending the character biography.
  const portrait=portraitPrompt(project,node);
  if(timed)delete inputs.characterCards;
  if(portrait)inputs.prompt=[{kind:'text',text:portrait}];
  const continuous=node.capabilityId==='video.generate' && !!node.params.continuousBoardId;
  const connectedText = continuous || timed || portrait ? [] : Object.entries(resolved).flatMap(([port, values]) => values.flatMap(value =>
    value && typeof value === "object" && !Array.isArray(value) && typeof value.text === "string"
      ? [node.capabilityId === "audio.tts" ? value.text : `[${port}] ${value.text}`] : []));
  const rowPrompt=(timed || continuous) && resolved.prompt?.[0];
  let ownPrompt = rowPrompt && typeof rowPrompt==='object' && !Array.isArray(rowPrompt) && typeof rowPrompt.text==='string'
    ? rowPrompt.text : typeof node.params.prompt === "string" ? node.params.prompt : "";
  if (timed?.role === 'video') {
    if(node.params.chainFromTail && (node.params.tailFrameId || node.params.shotUploadId)){
      const board=project.graph.nodes.find(n=>n.id===timed.boardId)!;
      const {text,generated}=storyboardSource(project,board);
      const table=storyboardTable(text,generated),row=table.rows[timed.sequence-1];
      // Kling supports a distinct reference image alongside the required first frame.
      const identity=node.params.tailFrameId && (operation.requestAdapter==='kling-video'||operation.requestAdapter==='kling-flash')
        ? boardFrame(project,board,table,1) : undefined;
      if(identity && Array.isArray(inputs.image))inputs.image.push(assetValue(project,identity.id));
      const guide=node.params.tailFrameId?'从给定的上一段尾帧自然续拍，保持主体、姿态、位置、朝向和光线连续，不重置动作。':'以用户上传的本镜图片为首帧。';
      ownPrompt=[guide,identity && '第二张图仅参考主体外形和配色，姿势与机位以第一张图为准。',...(timed.direct?[]:[row.framing,row.description]),ownPrompt].filter(Boolean).join('\n');
    }
    const parts = project.graph.nodes.filter(item => {
      const tag = item.params.timedShot;
      return item.capabilityId === 'video.generate' && tag && typeof tag === 'object' && !Array.isArray(tag) &&
        tag.boardId === timed.boardId && tag.sequence === timed.sequence;
    });
    if (parts.length > 1) {
      const start = Math.min(...parts.map(item => readTimedShot(item)!.start));
      const offset = Math.round((timed.start - start)*1000);
      const end = offset + Math.round(timed.duration*1000);
      const length = parts.reduce((sum,item) => sum + Math.round(readTimedShot(item)!.duration*1000),0);
      ownPrompt += `\n全镜 ${length/1000} 秒，只演绎其中 ${offset/1000}–${end/1000} 秒的动作进度，不要重演完整动作或叠加时间码。`;
    }
  }
  const manual = timed || continuous || portrait || operation.requestAdapter?.startsWith('libtv-') || operation.responseAdapter==='liblib-media' ? undefined : capabilityRegistry.get(node.capabilityId, node.capabilityVersion)?.manual;
  const manualText = manual && node.capabilityId !== "audio.tts"
    ? `[节点说明书]\n用途：${manual.purpose}\n输入：${manual.input}\n输出：${manual.output}\n连接：${manual.wiring}\n执行：${manual.execution}`
    : "";
  const prompt = portrait || [manualText, ownPrompt, timed || continuous ? undefined : continuityPrompt(node), ...connectedText].filter(Boolean).join("\n\n") || project.brief.prompt;
  const shot = continuityReferenceAsset(project, node);
  const continuity = node.params.continuity && typeof node.params.continuity === "object" && !Array.isArray(node.params.continuity) ? node.params.continuity : undefined;
  const params = { ...structuredClone(node.params) } as JsonObject;
  if (timed?.role==='video' && shotStart(project,node)) {
    delete params.first_frame_url;
    delete params.firstFrameAssetId;
    delete params.firstFrameSourceNodeId;
  }
  if (portrait) params.prompt=portrait;
  if (continuous) {params.prompt=ownPrompt;delete params.sceneReferences;delete inputs.connectedImages;}
  if (timed) { params.prompt=ownPrompt; delete params.tailFrameId; delete params.chainFromTail; delete params.shotUploadId; delete params.timedShot; delete params.shotNote; delete params.storyboardFrame; delete params.storyboardInput; }
  if (continuity && typeof continuity.currentShotFirstFrame === "string" && continuity.currentShotFirstFrame.trim() && params.first_frame_url === undefined) params.first_frame_url = continuity.currentShotFirstFrame.trim();
  const variables: JsonObject = {
    projectId: project.id,
    revisionId: project.headRevision,
    nodeId: node.id,
    capabilityId: node.capabilityId,
    capabilityVersion: node.capabilityVersion,
    prompt,
    ...(manual ? { nodeManual: structuredClone(manual) as JsonObject } : {}),
    brief: timed || continuous || portrait ? {} : structuredClone(project.brief) as JsonObject,
    params,
    inputs
  };
  if (idempotencyKey) variables.idempotencyKey = idempotencyKey;
  if (node.providerBinding?.modelId) variables.modelId = node.providerBinding.modelId;
  return variables;
}

function inputHashFor(
  project: VideoProject,
  node: StudioNode,
  connection: ProviderConnection,
  manifest: ProviderManifest,
  operation: ProviderOperation
): string {
  return hashJson({
    connectionId: connection.id,
    manifestId: manifest.id,
    manifestVersion: manifest.version,
    operationId: operation.id,
    connectionFingerprint: fingerprintProviderValue(connection),
    manifestFingerprint: fingerprintProviderValue(manifest),
    variables: buildInputVariables(project, node, operation)
  });
}

function setBodyValue(target: JsonObject, path: string, value: JsonValue): void {
  const segments = path.split(".");
  if (segments.some(segment => !TARGET_SEGMENT.test(segment) || ["__proto__", "prototype", "constructor"].includes(segment))) {
    throw new Error(`Unsupported provider request target: ${path}.`);
  }
  let current: JsonObject = target;
  for (const segment of segments.slice(0, -1)) {
    const existing = current[segment];
    if (existing === undefined) current[segment] = {};
    if (!current[segment] || typeof current[segment] !== "object" || Array.isArray(current[segment])) {
      throw new Error(`Provider request target ${path} conflicts with another field.`);
    }
    current = current[segment] as JsonObject;
  }
  current[segments.at(-1)!] = structuredClone(value);
}

function resolveRequestField(field: ProviderRequestField, variables: JsonObject): JsonValue | undefined {
  if (field.source.kind === "literal") return structuredClone(field.source.value);
  const values = getJsonPathValues(variables, field.source.path).filter(isJsonValue);
  if (field.source.mode === "all") return values;
  return values[0] as JsonValue | undefined;
}

// Verify the prepared wire input, not just the graph edge. No image data
// or signed URL is retained in the receipt.
export function verifyTailInput(project:VideoProject,node:StudioNode,variables:JsonObject,body:JsonObject,cli:boolean):VideoStudioJob['startFrameCheck']{
  const start=shotStart(project,node);
  if(start?.kind!=='tail')return;
  const expected=resolvedShotStart(project,node,start);
  const inputs=variables.inputs as JsonObject;
  const first=(inputs?.image as JsonObject[]|undefined)?.[0];
  const params=variables.params as JsonObject;
  const uri=first?.uri;
  if(!first || first.id!==expected.id || first.kind!=='image' || typeof uri!=='string'||!uri ||
    (!expected.checksum && (cli || !uri.startsWith('https://') || uri!==expected.uri)) ||
    first.checksum!==expected.checksum || params.image_mode==='reference_image')
    throw Error('上一镜尾帧未绑定为本镜首帧，已阻止提交。');
  const base64=uri.match(/^data:image\/[^;]+;base64,(.+)$/)?.[1];
  if(base64 && createHash('sha256').update(Buffer.from(base64,'base64')).digest('hex')!==expected.checksum)
    throw Error('提交的首帧图片与原尾帧校验值不符。');
  if(!cli){
    const record=(v:JsonValue|undefined):JsonObject=>v && typeof v==='object'&&!Array.isArray(v)?v:{};
    const one=(v:JsonValue|undefined)=>Array.isArray(v)?v[0]:undefined;
    const entries=body.contents??body.content??record(body.input).media;
    const firstFrame=Array.isArray(entries)?entries.map(record).find(it=>it.type==='first_frame'||it.role==='first_frame'):undefined;
    const img=one(body.images);
    const wire=firstFrame?.url??record(firstFrame?.image_url).url??one(body.binary_data_base64)??one(body.image_urls)??
      (typeof img==='string'?img:record(img).image_url)??body.first_frame_image??body.startFrame??body.image;
    if(typeof wire!=='string'||(wire!==uri && wire!==base64))throw Error('供应商请求缺少对应上一镜的首帧，已阻止提交。');
  }
  if(!expected.checksum)return; // A URL-only source has no byte-level proof.
  return {assetId:expected.id,checksum:expected.checksum,transport:cli?'libtv':'api',mode:'first_frame'};
}

function prepareSubmission(operation: ProviderOperation, variables: JsonObject) {
  if(operation.requestAdapter?.startsWith('libtv-'))return {operation,body:{prompt:variables.prompt} as JsonObject};
  if(operation.requestAdapter==='liblib-image'||operation.requestAdapter==='liblib-video'){
    const {path,body}=buildLiblibRequest(operation.requestAdapter,variables);
    return {operation:{...operation,path},body};
  }
  if (operation.requestAdapter==='vidu-video') {
    const {path,body}=buildViduRequest(operation.requestAdapter,variables);
    return {operation:{...operation,path},body};
  }
  const body=buildRequestBody(operation,variables);
  if (operation.requestAdapter==='kling-preview' && Array.isArray(body.contents)) {
    return {operation:{...operation,path:'image-to-video/kling-4.5-preview'},body};
  }
  return {operation,body};
}

function buildRequestBody(operation: ProviderOperation, variables: JsonObject): JsonObject {
  if (operation.capability === "chat.completions") return buildTextRequest(variables);
  if (operation.requestAdapter) return buildMediaProviderRequest(operation.requestAdapter, variables);
  const body: JsonObject = {};
  for (const field of operation.requestFields ?? []) {
    const value = resolveRequestField(field, variables);
    if (value === undefined) {
      if (field.required) throw new Error(`Missing required provider variable ${field.source.kind === "variable" ? field.source.path : field.targetPath}.`);
      continue;
    }
    setBodyValue(body, field.targetPath, value);
  }
  return body;
}

function bodyFields(value: JsonObject, prefix = ""): string[] {
  const fields: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) fields.push(...bodyFields(child, path));
    else fields.push(path);
  }
  return fields.sort();
}

function withFixedQuery(url: URL, connection: ProviderConnection): URL {
  const result = new URL(url);
  for (const [name, value] of Object.entries(connection.fixedQuery)) result.searchParams.set(name, value);
  return result;
}

function operationUrl(
  connection: ProviderConnection,
  operation: ProviderOperation,
  remoteTaskId?: string
): URL {
  const requiresTaskId = /\{taskId\}/.test(operation.path);
  const variables: Record<string, string> = {};
  if (requiresTaskId) {
    if (!remoteTaskId) throw new Error("Provider operation requires a remote task ID.");
    variables.taskId = remoteTaskId;
  }
  const url = withFixedQuery(new URL(buildProviderUrl(connection.baseUrl, operation.path, variables)), connection);
  if(connection.manifestId==='liblibai'||operation.responseAdapter==='liblib-media'||operation.requestAdapter?.startsWith('liblib-')){
    if(connection.manifestId!=='liblibai'||operation.responseAdapter!=='liblib-media'||operation.method!=='POST'||
       !operation.requestAdapter?.startsWith('liblib-')||url.origin!==LIBLIB_BASE||url.search||url.hash||
       !liblibPathAllowed(url.pathname.slice(1),operation.requestAdapter==='liblib-poll'))
      throw new LiblibInputError('LiblibAI 仅支持官方签名接口。');
  }
  if (operation.responseAdapter==='vidu-media' || operation.requestAdapter?.startsWith('vidu-')) {
    if (url.origin!==VIDU_BASE_URL || url.search || !url.pathname.startsWith('/ent/v2/')) throw Error('Vidu 连接须使用官方接口。');
  }
  if (operation.responseAdapter === 'kling-media' || operation.requestAdapter?.startsWith('kling-')) {
    if (url.origin !== KLING_BASE_URL || url.search) throw Error('可灵仅支持中国区官方地址。');
    if (operation.method === 'GET') {
      if (!remoteTaskId || url.pathname !== '/tasks') throw Error('可灵查询需要原任务 ID。');
      url.searchParams.set('task_ids', remoteTaskId);
    }
  }
  if (operation.responseAdapter === "minimax-hailuo" && operation.method === "GET" && operation.path === "v1/query/video_generation") {
    if (!remoteTaskId) throw new Error("Hailuo polling requires a task ID.");
    url.searchParams.set("task_id", remoteTaskId);
  }
  if (operation.responseAdapter === "ai778-media" && operation.method === "GET") {
    if (!remoteTaskId) throw new Error("AI778 polling requires original task ID");
    url.searchParams.set("task_id", remoteTaskId);
  }
  if (isJimengAdapter(operation.requestAdapter)) { url.searchParams.set("Action", operation.requestAdapter === "jimeng-poll" ? "CVSync2AsyncGetResult" : "CVSync2AsyncSubmitTask"); url.searchParams.set("Version", "2022-08-31"); }
  assertProviderUrlAllowed(url, connection);
  return url;
}

function requestSummary(operation: ProviderOperation, url: URL, body: JsonObject): VideoStudioJob["requestSummary"] {
  return {
    operationId: operation.id,
    method: operation.method,
    origin: url.origin,
    path: url.pathname,
    bodyFields: bodyFields(body)
  };
}

function retryAfterMs(header: string | null, now: string) {
  if (!header) return undefined;
  const ms = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - Date.parse(now);
  if (!Number.isSafeInteger(ms) || ms < 0 || !Number.isFinite(new Date(Date.parse(now) + ms).getTime())) return undefined;
  return ms;
}

function scheduleAfter(now: string, delayMs: number): string {
  return new Date(new Date(now).getTime() + delayMs).toISOString();
}

function combinedSignal(timeoutMs: number, external?: AbortSignal): { signal: AbortSignal; cleanup(): void } {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort(external?.reason);
  if (external?.aborted) abort();
  else external?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timeout);
      external?.removeEventListener("abort", abort);
    }
  };
}

async function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new Error("Provider job request timed out or was aborted."));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}

async function readBoundedJson(response: Response, maxBytes: number, signal: AbortSignal, allowEmpty=false): Promise<unknown> {
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  const json=type.includes("application/json") || type.includes("+json");
  if (allowEmpty && !response.body) return {};
  if (!json && !allowEmpty) {
    throw new Error("Provider job response must be JSON.");
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error("Provider job response is too large.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Provider job response body is missing.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await awaitWithSignal(reader.read(), signal);
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new Error("Provider job response is too large.");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (allowEmpty && !length) return {};
  if (!json) throw new Error('Provider job response must be JSON.');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new Error("Provider job response is malformed.");
  }
}

function statusFromPayload(payload: unknown, mapping: ProviderJobMapping): ProviderRemoteJobStatus | undefined {
  if (!mapping.statusPath) return undefined;
  const raw = getFirstJsonPathValue(payload, mapping.statusPath);
  if (typeof raw !== "string" && !(typeof raw === "number" && Number.isFinite(raw))) return undefined;
  const normalized = String(raw).toLowerCase();
  for (const [status, values] of Object.entries(mapping.statusMap ?? {}) as Array<[ProviderRemoteJobStatus, string[]]>) {
    if (values.some(value => value.toLowerCase() === normalized)) return status;
  }
  return undefined;
}

function outputsFromPayload(payload: unknown, mapping: ProviderJobMapping): VideoStudioJobOutput[] {
  const seen = new Set<string>();
  const outputs: VideoStudioJobOutput[] = [];
  for (const path of mapping.outputPaths) {
    for (const value of getJsonPathValues(payload, path)) {
      if (typeof value !== "string" || seen.has(value)) continue;
      let url: URL;
      try { url = new URL(value); } catch { continue; }
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
      seen.add(value);
      outputs.push({ uri: value });
    }
  }
  return outputs;
}

function inlineOutputsFromPayload(
  payload: unknown,
  mapping: ProviderJobMapping,
  maxBytes: number
): Array<{ base64: string; mimeType: string }> {
  const outputs: Array<{ base64: string; mimeType: string }> = [];
  let totalEncodedBytes = 0;
  for (const inline of mapping.inlineOutputPaths ?? []) {
    for (const value of getJsonPathValues(payload, inline.path)) {
      if (typeof value !== "string") continue;
      const base64 = value.trim();
      if (!base64 || base64.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
        throw new Error("Provider inline media output is not valid base64.");
      }
      totalEncodedBytes += base64.length;
      if (totalEncodedBytes > maxBytes) throw new Error("Provider inline media output is too large.");
      outputs.push({ base64, mimeType: inline.mimeType });
    }
  }
  return outputs;
}

function taskIdFromPayload(payload: unknown, mapping: ProviderJobMapping): string | undefined {
  if (!mapping.taskIdPath) return undefined;
  const value = getFirstJsonPathValue(payload, mapping.taskIdPath);
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function progressFromPayload(payload: unknown, path?: string): number | undefined {
  if (!path) return undefined;
  const value = getFirstJsonPathValue(payload, path);
  const text = typeof value === "string" ? value.trim() : "";
  if (typeof value !== "number" && !/^(?:\d+(?:\.\d+)?|\.\d+)\s*%?$/.test(text)) return undefined;
  const amount = typeof value === "number" ? value : Number(text.replace(/%$/, ""));
  if (!Number.isFinite(amount) || amount < 0 || amount > 100) return undefined;
  // Existing mappings use fractions. Explicit percentages and numbers above
  // one use the 0–100 scale. Progress alone never settles a task.
  return text.endsWith("%") || amount > 1 ? amount / 100 : amount;
}

function safeRemoteError(): string {
  return "Provider reported that the media job failed.";
}

type OperationResult = {
  payload?: unknown;
  outputs: VideoStudioJobOutput[];
  remoteTaskId?: string;
  remoteStatus?: ProviderRemoteJobStatus;
  unmappedStatus?: boolean;
  progress?: number;
  remoteError?: string;
};

export function createVideoStudioJobRunner(
  dependencies: VideoStudioJobRunnerDependencies
): VideoStudioJobRunner {
  const now = dependencies.now ?? (() => new Date().toISOString());
  const maxBytes = dependencies.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const maxRetries = dependencies.maxRetryAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS;
  const pollInterval = dependencies.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  const persist = async (job: VideoStudioJob): Promise<VideoStudioJob> => {
    const parsed = parseVideoStudioJob(job);
    await dependencies.saveJob(cloneJob(parsed));
    return cloneJob(parsed);
  };

  const resolveHeaders = async (connection: ProviderConnection, operation: ProviderOperation, idempotencyKey: string) => {
    let secret: string | undefined;
    if (connection.secretRef && operation.responseAdapter!=='liblib-media') {
      try { secret = await dependencies.resolveSecret(connection.secretRef); }
      catch { throw new KnownJobExecutionError("secret_unavailable", "Provider secret resolution failed.", false); }
      if (!secret) {
        throw new KnownJobExecutionError("secret_unavailable", "Provider secret is unavailable.", false);
      }
    }
    const headers = new Headers({ Accept: "application/json", ...connection.fixedHeaders });
    if (operation.responseAdapter === 'kling-media') {
      if (!secret) throw new KnownJobExecutionError('secret_unavailable','请先配置可灵 API Key。',false);
      headers.set('Content-Type','application/json');
    }
    if (operation.responseAdapter==='vidu-media') {
      if (!secret) throw new KnownJobExecutionError('secret_unavailable','请先配置 Vidu API Key。',false);
      headers.set('Authorization', 'Token '+secret);
    } else if (secret && !isJimengAdapter(operation.requestAdapter)) headers.set("Authorization", `Bearer ${secret}`);
    if (operation.requestAdapter?.startsWith("wan27-")) headers.set("X-DashScope-Async", "enable");
    headers.set("Idempotency-Key", idempotencyKey);
    if (operation.requestKind === "json" && operation.method === "POST") {
      headers.set("Content-Type", "application/json");
    }
    return headers;
  };

  const execute = async (
    job: VideoStudioJob,
    connection: ProviderConnection,
    operation: ProviderOperation,
    body: JsonObject,
    options: VideoStudioJobRunOptions
  ): Promise<OperationResult> => {
    if(operation.requestAdapter==='liblib-poll'){
      const poll=liblibPoll(job.modelId,job.remoteTaskId);
      operation={...operation,path:poll.path};
      body=poll.body;
    }
    const url = operationUrl(connection, operation, job.remoteTaskId);
    if (operation.requestAdapter === "jimeng-poll") body = buildJimengPollRequest(job.modelId, job.remoteTaskId);
    const viduCancel = operation.responseAdapter==='vidu-media' && operation.id.endsWith('.cancel');
    if (viduCancel) body={id:job.remoteTaskId!};
    let requestBody: BodyInit | undefined;
    if (operation.method === "POST" && operation.requestKind === "json") requestBody = JSON.stringify(body);
    if (operation.method === "POST" && operation.requestKind === "multipart") {
      const form = new FormData();
      for (const [key, value] of Object.entries(body)) {
        if (Array.isArray(value)) value.forEach(item => form.append(key, typeof item === "string" ? item : JSON.stringify(item)));
        else form.append(key, typeof value === "string" ? value : JSON.stringify(value));
      }
      requestBody = form;
    }
    // Synchronous image providers can spend minutes rendering before returning a body.
    const imageSubmission = operation.method === "POST" && operation.id === job.operationId
      && ["image.generate", "image.edit"].includes(operation.capability);
    const timeout = combinedSignal(dependencies.timeoutMs ?? (imageSubmission ? 600_000 : DEFAULT_TIMEOUT_MS), options.signal);
    const started = Date.now();
    job.diagnostics = {};
    let dispatched = false;
    try {
      let headers = await awaitWithSignal(
        resolveHeaders(connection, operation, job.idempotencyKey),
        timeout.signal
      );
      if(operation.responseAdapter==='liblib-media'){
        if(!dependencies.signRequest)throw new KnownJobExecutionError('signing_unavailable','请更新 Studio 以启用 LiblibAI 签名。',false);
        try{headers=await awaitWithSignal(dependencies.signRequest({connection,operation,url,headers,body:requestBody,signal:timeout.signal}),timeout.signal);}
        catch{throw new KnownJobExecutionError('signing_failed','请检查 LiblibAI 的 AccessKey、SecretKey 和官方地址。',false);}
      }
      if (isJimengAdapter(operation.requestAdapter)) {
        if (!dependencies.signRequest) throw new KnownJobExecutionError('signing_unavailable', '即梦需要宿主 AK/SK 签名能力，未发起请求。', false);
        try { headers = await awaitWithSignal(dependencies.signRequest({ connection, operation, url, headers, body: requestBody, signal: timeout.signal }), timeout.signal); }
        catch { throw new KnownJobExecutionError('signing_failed', '即梦签名失败，请检查 AK/SK 与官方接口地址。', false); }
      }
      const mapping = operation.jobMapping;
      if (!mapping) throw new Error(`Provider operation ${operation.id} does not define job response mapping.`);
      let payload: unknown;
      let mergedText = "";
      for (let round = 1; round <= 4; round++) {
      // Each continuation has its own identity; do not replay the first response.
      headers.set("Idempotency-Key", round === 1 ? job.idempotencyKey : `${job.idempotencyKey}:text:${round}`);
      dispatched = true;
      const response = await awaitWithSignal(dependencies.fetchImpl(url.toString(), {
        method: operation.method,
        headers,
        body: requestBody,
        signal: timeout.signal,
        redirect: "error"
      }), timeout.signal);
      job.diagnostics.httpStatus = response.status;
      if(response.status===429)dependencies.onRateLimit?.(job.connectionId,
        retryAfterMs(response.headers.get('retry-after'),now())??Math.max(pollInterval,1000));
      if (!response.ok) {
        let detail = "";
        try {
          const body = await readBoundedJson(response, Math.min(maxBytes, 16_384), timeout.signal) as {
            error?: { message?: unknown }; detail?: unknown; message?: unknown;
          };
          const message = body?.error?.message ?? body?.detail ?? body?.message;
          // Signed requests may be echoed in upstream error messages. Never store those details.
          if(operation.responseAdapter==='liblib-media'){
            detail='请检查 LiblibAI 开放平台密钥、积分和使用权限。';
          } else if (operation.responseAdapter==='vidu-media') {
            detail=response.status===401 || response.status===403 ? '请检查 Vidu 中国区 API Key 和模型权限。' : '请在 Vidu 开放平台检查额度、参数和任务记录。';
          } else if (isJimengAdapter(operation.requestAdapter)) {
            const code = (body as { code?: unknown })?.code;
            detail = typeof code === 'number' && Number.isSafeInteger(code) ? '即梦错误码 '+code : '';
          } else if (typeof message === "string" && !/<[^>]+>/.test(message)) {
            const credential = headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
            detail = (credential ? message.split(credential).join("[REDACTED]") : message)
              .replace(/Bearer\s+\S+|sk-[\w-]+/gi, "[REDACTED]")
              .replace(/https?:\/\/\S+/gi, "[URL]")
              .replace(/[\r\n\t]/g, " ").slice(0, 400);
          }
        } catch { /* Keep the HTTP failure even for HTML or oversized error bodies. */ }
        if (!job.remoteTaskId && (response.status === 408 || response.status >= 500)) {
          // A gateway failure does not prove that a billable task was not created.
          throw new Error("Media submission outcome is unknown; inspect the provider console before resubmitting.");
        }
        const retryable = [408, 425, 429].includes(response.status) || response.status >= 500;
        throw new KnownJobExecutionError(
          retryable ? "provider_unavailable" : "provider_rejected",
          `Provider job request failed with HTTP ${response.status}.${detail ? ` ${detail}` : ""}`,
          retryable && !job.textCheckpoint,
          retryable ? retryAfterMs(response.headers.get("retry-after"), now()) : undefined
        );
      }
      if (operation.responseKind === "binary") {
        if (!dependencies.persistBinaryOutput) throw new Error("Binary provider output persistence is unavailable.");
        const declared = Number(response.headers.get("content-length"));
        if (Number.isFinite(declared) && declared > maxBytes) throw new Error("Provider job response is too large.");
        return {
          outputs: await awaitWithSignal(dependencies.persistBinaryOutput({
            job: cloneJob(job), operation, response, signal: timeout.signal, maxResponseBytes: maxBytes
          }), timeout.signal)
        };
      }
      try {
        payload = await readBoundedJson(response, maxBytes, timeout.signal, viduCancel);
      }
      catch (error) {
        if (operation.capability === "chat.completions" && !timeout.signal.aborted) {
          throw new TextResponseError("text_response_unreadable", "文本响应读取或 JSON 解析失败，未获得可用结果；请核对平台记录后再重试。");
        }
        throw error;
      }
      if (operation.capability === "chat.completions") {
        const textPayload = payload as { choices?: Array<{finish_reason?: unknown}>; usage?: {total_tokens?: unknown} };
        const reason = textPayload?.choices?.[0]?.finish_reason;
        job.diagnostics.finishReason = typeof reason === "string" && ["stop", "length", "content_filter", "tool_calls", "function_call"].includes(reason) ? reason : "unknown";
        const tokens = textPayload?.usage?.total_tokens;
        if (typeof tokens === "number" && Number.isFinite(tokens) && tokens >= 0) job.diagnostics.totalTokens = (job.diagnostics.totalTokens ?? 0) + tokens;
        const chunk = extractTextResult(payload, true);
        // Exact suffix/prefix overlap only: never fuzzy-delete creative content.
        let overlap = Math.min(mergedText.length, chunk.length);
        while (overlap > 0 && !mergedText.endsWith(chunk.slice(0, overlap))) overlap--;
        const addition = chunk.slice(overlap);
        if (!addition) throw new TextResponseError("text_continuation_stalled", "续写没有新增内容，已停止；保留已有片段。");
        if (mergedText.length + addition.length > 200_000) throw new TextResponseError("text_output_budget", "文本总长度达到上限，已停止；保留已有片段。");
        mergedText += addition;
        job.textCheckpoint = { rounds: round, text: mergedText, complete: reason === "stop" };
        await persist(job);
        if (reason === "length") {
          if (round === 4) throw new TextResponseError("text_output_truncated", "四轮续写仍未完成；片段已保存，不会传给下游或无限重试。");
          requestBody = JSON.stringify({ ...body, messages: [...(Array.isArray(body.messages) ? body.messages : []),
            { role: "assistant", content: mergedText },
            { role: "user", content: "从上文断点继续，只输出剩余内容，不重复上文，不加前言。保持原始任务、编号和格式；完成后停止。" }] });
          continue;
        }
      }
      break;
      }
      if (operation.responseAdapter === "minimax-hailuo") {
        const result = payload as { base_resp?: { status_code?: number }; status?: string; file_id?: string; file?: { download_url?: string } };
        const code = result.base_resp?.status_code;
        if (code !== undefined && code !== 0) throw new KnownJobExecutionError("provider_rejected", `MiniMax rejected the request (code ${code}).`, false);
        if (result.status === "Success") {
          if (typeof result.file_id !== "string" || !/^\d+$/.test(result.file_id)) throw new Error("Hailuo completed without a valid file ID.");
          const retrieveUrl = new URL(operationUrl(connection, { ...operation, path: "v1/files/retrieve" }));
          retrieveUrl.searchParams.set("file_id", result.file_id);
          const fileResponse = await awaitWithSignal(dependencies.fetchImpl(retrieveUrl, { method: "GET", headers, signal: timeout.signal, redirect: "error" }), timeout.signal);
          if (!fileResponse.ok) throw new Error("Hailuo file retrieval failed; query the existing task again.");
          const filePayload = await readBoundedJson(fileResponse, maxBytes, timeout.signal) as typeof result;
          if (filePayload.base_resp?.status_code && filePayload.base_resp.status_code !== 0) throw new Error("Hailuo file retrieval rejected.");
          if (!filePayload.file?.download_url) throw new Error("Hailuo file URL is missing.");
          result.file = filePayload.file;
        }
      }
      // Compatibility for existing H3 manifests that map the task fields at root.
      if (operation.method === "GET" && operation.path === "v2/query/video_generation/{taskId}" && mapping.statusPath === "status") {
        const envelope = payload as { task?: unknown };
        if (envelope?.task && typeof envelope.task === "object") payload = envelope.task;
      }
      if (operation.responseAdapter === "ai778-media") payload = normalizeAi778Response(payload, operation.method === "GET");
      if (operation.responseAdapter === 'vidu-media') payload = normalizeViduResponse(payload,operation,job.remoteTaskId);
      if (operation.responseAdapter==='liblib-media')payload=normalizeLiblib(payload,operation,job.remoteTaskId);
      if (operation.responseAdapter === 'kling-media') payload = normalizeKlingResponse(payload,operation,job.remoteTaskId);
      if (operation.responseAdapter === "jimeng-media") payload = normalizeJimengResponse(payload, operation.requestAdapter === "jimeng-poll", job.remoteTaskId);
      const remoteStatus = statusFromPayload(payload, mapping);
      const inlineOutputs = inlineOutputsFromPayload(payload, mapping, maxBytes);
      let textOutput = mergedText;
      if (job.capabilityId === "code.video") {
        try { textOutput = parseCodeVideoHtml(mergedText); }
        catch (error) { throw new TextResponseError("code_video_invalid", error instanceof Error ? error.message : "代码视频 HTML 未通过安全校验。"); }
      }
      const outputs = operation.capability === "chat.completions"
        ? [{ uri: `jarvis-text:${job.id}`, text: textOutput, mimeType: job.capabilityId === "code.video" ? "text/html" : "text/plain" }]
        : outputsFromPayload(payload, mapping);
      if (inlineOutputs.length > 0) {
        if (!dependencies.persistInlineOutputs) {
          throw new Error("Inline provider output persistence is unavailable.");
        }
        outputs.push(...await awaitWithSignal(dependencies.persistInlineOutputs({
          job: cloneJob(job),
          operation,
          outputs: inlineOutputs,
          signal: timeout.signal,
          maxResponseBytes: maxBytes
        }), timeout.signal));
      }
      return {
        payload,
        outputs,
        remoteTaskId: taskIdFromPayload(payload, mapping),
        remoteStatus,
        unmappedStatus: Boolean(mapping.statusPath && !remoteStatus),
        progress: progressFromPayload(payload, mapping.progressPath ?? (job.capabilityId === "video.generate" ? "progress" : undefined)),
        remoteError: operation.responseAdapter==='liblib-media' && remoteStatus==='failed'
          ? 'LiblibAI 生成失败或审核未通过'+(payload && typeof payload==='object' && 'code' in payload && typeof payload.code==='number'?'（错误码 '+payload.code+'）':'')+'，请检查平台任务记录。'
          : operation.responseAdapter==='vidu-media' && remoteStatus==='failed'
          ? 'Vidu 生成失败，请在开放平台查看原任务记录。'
          : operation.responseAdapter==='jimeng-media' && remoteStatus==='failed'
          ? '即梦任务失败，请在火山引擎检查开通权限、配额和任务记录。'
          : operation.responseAdapter==='kling-media' && remoteStatus==='failed'
          ? '可灵任务失败'+(payload && typeof payload==='object' && 'code' in payload && typeof payload.code==='number' ? '（错误码 '+payload.code+'）':'')+'，请在可灵控制台检查调用记录。'
          : safeRemoteError()
      };
    } catch (error) {
      job.diagnostics.failureKind = error instanceof TextResponseError ? error.code
        : timeout.signal.aborted ? "request_aborted" : job.diagnostics.httpStatus ? "response_processing_failed" : "transport_failed";
      if (error instanceof TextResponseError) throw new KnownJobExecutionError(error.code, error.message, false);
      if (timeout.signal.aborted && !dispatched && !(error instanceof KnownJobExecutionError)) {
        throw new KnownJobExecutionError("request_timeout", "Provider request preparation timed out.", true);
      }
      throw error;
    } finally {
      job.diagnostics.elapsedMs = Date.now() - started;
      timeout.cleanup();
    }
  };

  const operationById = (job: VideoStudioJob, provider: ProviderExecutionContext, id: string) => {
    const connection = parseProviderConnection(provider.connection);
    let manifest = parseProviderManifest(provider.manifest);
    // Finish pre-4.5 jobs against their exact frozen built-in definition after
    // an additive catalog upgrade. Both fingerprints must match known versions.
    if (manifest.id==='kling' && job.remoteTaskId &&
        job.manifestFingerprint===fingerprintProviderValue(parseProviderManifest(createKlingManifest(false))) &&
        fingerprintProviderValue(manifest)===fingerprintProviderValue(parseProviderManifest(createKlingManifest()))) {
      manifest=parseProviderManifest(createKlingManifest(false));
    }
    if (manifest.status !== "approved" || manifest.id !== job.manifestId || manifest.version !== job.manifestVersion) {
      throw new Error("Job provider manifest does not match its frozen manifest version.");
    }
    if (connection.id !== job.connectionId || connection.manifestId !== manifest.id) {
      throw new Error("Job provider connection does not match the persisted job.");
    }
    if (fingerprintProviderValue(connection) !== job.connectionFingerprint) {
      throw new Error("Job provider connection configuration changed after submission.");
    }
    if (fingerprintProviderValue(manifest) !== job.manifestFingerprint) {
      throw new Error("Job provider manifest content changed after submission.");
    }
    const operation = manifest.operations[id];
    if (!operation) throw new Error(`Provider operation ${id} was not found.`);
    return { connection, manifest, operation };
  };

  const retryJob = async (job: VideoStudioJob, code: string, message: string, retryAfter = 0): Promise<VideoStudioJob> => {
    const updated = cloneJob(job);
    updated.updatedAt = now();
    updated.retryCount += 1;
    if (updated.retryCount > maxRetries) {
      updated.status = updated.remoteTaskId ? "paused" : "failed";
      if (updated.remoteTaskId) updated.pauseReason = "poll_unconfirmed";
      updated.error = { code: "retry_exhausted", message: "Provider retry limit was reached.", retryable: false };
      if (updated.remoteTaskId && retryAfter > 0) updated.nextPollAt = scheduleAfter(updated.updatedAt, retryAfter);
      else delete updated.nextPollAt;
    } else {
      updated.status = "retrying";
      updated.error = { code, message, retryable: true };
      const windowMs = Math.min(60_000, pollInterval * 2 ** Math.min(30, updated.retryCount - 1));
      // Draw Full Jitter above the required minimum, within the local 60s cap.
      const minimum = updated.diagnostics?.httpStatus === 429 ? Math.max(pollInterval, windowMs) : pollInterval;
      const spread = Math.max(0, Math.min(windowMs, 60_000 - minimum));
      const delay = minimum + Math.floor((dependencies.random ?? Math.random)() * spread);
      updated.nextPollAt = scheduleAfter(updated.updatedAt, Math.max(delay, retryAfter));
    }
    return persist(updated);
  };

  const failJob = async (job: VideoStudioJob, code: string, message: string): Promise<VideoStudioJob> => {
    const updated = cloneJob(job);
    updated.status = "failed";
    updated.updatedAt = now();
    updated.error = { code, message, retryable: false };
    delete updated.nextPollAt;
    delete updated.pauseReason;
    return persist(updated);
  };

  const applyResult = async (job: VideoStudioJob, result: OperationResult): Promise<VideoStudioJob> => {
    const updated = cloneJob(job);
    updated.updatedAt = now();
    updated.retryCount = 0;
    delete updated.error;
    delete updated.pauseReason;
    if (result.remoteTaskId) updated.remoteTaskId = result.remoteTaskId;
    if (result.progress !== undefined) updated.progress = result.progress;
    if (result.unmappedStatus) {
      updated.status = "failed";
      updated.error = {
        code: "unmapped_status",
        message: "Provider returned a job status that is not mapped by the approved manifest.",
        retryable: false
      };
      delete updated.nextPollAt;
    } else if (result.remoteStatus === "failed") {
      updated.status = "failed";
      updated.error = { code: "provider_failed", message: result.remoteError ?? "Provider media job failed.", retryable: false };
      delete updated.nextPollAt;
    } else if (result.remoteStatus === "cancelled") {
      updated.status = "cancelled";
      delete updated.nextPollAt;
    } else if (result.outputs.length > 0 || result.remoteStatus === "succeeded") {
      if (result.outputs.length === 0) {
        updated.status = "failed";
        updated.error = { code: "missing_output", message: "Provider completed without a media output.", retryable: false };
      } else {
        updated.status = "succeeded";
        if (updated.progress !== undefined) updated.progress = 1;
        updated.outputs = result.outputs;
        if (dependencies.cacheVideo && job.capabilityId==='video.generate') {
          const output=updated.outputs[0];
          if (output.uri.startsWith('https://')) {
            try { output.localVideoUri=await dependencies.cacheVideo(job.projectId,output.uri); }
            catch { /* Keep the original URL. A delivery failure must never trigger another paid submit. */ }
          }
        }
      }
      delete updated.nextPollAt;
    } else if (updated.remoteTaskId || result.remoteStatus === "running" || result.remoteStatus === "queued") {
      updated.status = result.remoteStatus === "queued" ? "queued" : "running";
      updated.nextPollAt = scheduleAfter(updated.updatedAt, pollInterval);
    } else {
      updated.status = "failed";
      updated.error = { code: "invalid_response", message: "Provider response did not contain a task ID or media output.", retryable: false };
      delete updated.nextPollAt;
    }
    return persist(updated);
  };

  const submitExisting = async (
    job: VideoStudioJob,
    project: VideoProject,
    node: StudioNode,
    provider: ProviderExecutionContext,
    options: VideoStudioJobRunOptions
  ): Promise<VideoStudioJob> => {
    const validated = validateVideoStudioNodeProvider(node, provider);
    if (validated.operation.id !== job.operationId) throw new Error("Job operation no longer matches the node binding.");
    if (fingerprintProviderValue(validated.connection) !== job.connectionFingerprint) {
      throw new Error("Job provider connection configuration changed after submission.");
    }
    if (fingerprintProviderValue(validated.manifest) !== job.manifestFingerprint) {
      throw new Error("Job provider manifest content changed after submission.");
    }
    let variables = buildInputVariables(project, node, validated.operation, job.idempotencyKey);
    if (dependencies.prepareInputVariables) variables = await dependencies.prepareInputVariables(variables, validated.operation);
    const {body,operation} = prepareSubmission(validated.operation, variables);
    const referenceImage=codexReference(variables,validated.operation);
    const sending = cloneJob(job);
    const verified=verifyTailInput(project,node,variables,body,job.manifestId===LIBTV_CLI);
    if(verified){
      if(job.previousFrameId!==verified.assetId)throw Error('接续首帧与任务记录不符。');
      sending.startFrameCheck=verified;
    }
    sending.status = "submitting";
    sending.attempts += 1;
    sending.updatedAt = now();
    delete sending.nextPollAt;
    await persist(sending);
    try {
      if(sending.manifestId===LIBTV_CLI){
        if(!dependencies.libtv)return failJob(sending,'libtv_unavailable','本机未连接 LibTV CLI。');
        try{
          const {output,remoteTaskId}=await dependencies.libtv(sending,variables);
          return await applyResult(sending,{outputs:[output],remoteTaskId});
        }catch(error){
          if(error instanceof LibTVError)return failJob(sending,'libtv_failed',error.message);
          throw error; // Ambiguous CLI outcomes pause the job. Never replay --run.
        }
      }
      if(sending.connectionId.startsWith(codexImagePrefix) || sending.manifestId===codexImageId){
        if(!dependencies.codexImage || !dependencies.persistInlineOutputs || !sending.modelId ||
            sending.manifestId!==codexImageId || sending.operationId!==codexImageOperation || typeof body.prompt!=='string')
          return failJob(sending,'codex_image_unavailable','Codex Image 尚未连接。');
        const timeout=combinedSignal(dependencies.timeoutMs ?? 600000,options.signal);
        try {
          const output=await dependencies.codexImage({...(referenceImage&&{referenceImage}),account:sending.connectionId.slice(codexImagePrefix.length),model:sending.modelId,prompt:[body.prompt,project.brief.aspectRatio && '画幅比例 '+project.brief.aspectRatio].filter(Boolean).join('\n'),signal:timeout.signal});
          const outputs=await dependencies.persistInlineOutputs({job:sending,operation:validated.operation,outputs:[output],signal:timeout.signal,maxResponseBytes:maxBytes});
          return await applyResult(sending,{outputs});
        } catch(error) {
          if(error instanceof Error && error.message==='CODEX_IMAGE_MISSING')
            return failJob(sending,'codex_image_missing','Codex 未返回可用图片，请确认该账号和模型支持生图。');
          throw error; // An interrupted native turn is never automatically replayed.
        } finally {timeout.cleanup();}
      }
      return await applyResult(sending, await execute(sending, validated.connection, operation, body, options));
    } catch (error) {
      if (error instanceof KnownJobExecutionError) {
        if (error.retryable) {
          return retryJob(sending, error.code, "Provider temporarily rejected the submission.", error.retryAfterMs);
        }
        return failJob(sending, error.code, error.message);
      }
      const paused = cloneJob(sending);
      paused.status = "paused";
      paused.pauseReason = "submission_outcome_unknown";
      paused.error = {
        code: "submission_outcome_unknown",
        message: sending.manifestId===LIBTV_CLI ? "未收到完整的 LibTV 回执，请核对原任务，勿重复生成。" : "Submission outcome is unknown; review before retrying.",
        retryable: false
      };
      paused.updatedAt = now();
      return persist(paused);
    }
  };

  const retryPending = (job: VideoStudioJob) => job.status === "retrying" &&
    !!job.nextPollAt && Date.parse(job.nextPollAt) > Date.parse(now());

  const runner: VideoStudioJobRunner = {
    async submit(project, node, provider, options = {}) {
      const validated = validateVideoStudioNodeProvider(node, provider);
      const modelId = node.providerBinding?.modelId;
      const connectionFingerprint = fingerprintProviderValue(validated.connection);
      const manifestFingerprint = fingerprintProviderValue(validated.manifest);
      const inputHash = inputHashFor(
        project,
        node,
        validated.connection,
        validated.manifest,
        validated.operation
      );
      const idempotencyKey = `jarvis-${hashJson({ projectId: project.id, nodeId: node.id, inputHash }).slice(0, 48)}`;
      let variables = buildInputVariables(project, node, validated.operation, idempotencyKey);
      if (dependencies.prepareInputVariables) variables = await dependencies.prepareInputVariables(variables, validated.operation);
      const {body,operation} = prepareSubmission(validated.operation, variables);
      codexReference(variables,validated.operation);
      const url = operationUrl(validated.connection, operation);
      const createdAt = now();
      const start=shotStart(project,node);
      verifyTailInput(project,node,variables,body,validated.manifest.id===LIBTV_CLI);
      const previousFrameId=start?resolvedShotStart(project,node,start).id:previousShotImage(project,node)?.id;
      const refs=variables.inputs && typeof variables.inputs==='object' && !Array.isArray(variables.inputs)?variables.inputs.image:undefined;
      const second=Array.isArray(refs)?refs[1]:undefined;
      const identityFrameId=start?.kind==='tail' && second && typeof second==='object' && !Array.isArray(second) && typeof second.id==='string' ? second.id : undefined;
      const job: VideoStudioJob = {
        ...(identityFrameId&&{identityFrameId}),
        ...(previousFrameId&&{previousFrameId}),
        schemaVersion: VIDEO_STUDIO_JOB_SCHEMA_VERSION,
        id: dependencies.createJobId?.() ?? `job_${randomUUID()}`,
        projectId: project.id,
        revisionId: project.headRevision,
        nodeId: node.id,
        capabilityId: node.capabilityId,
        connectionId: validated.connection.id,
        manifestId: validated.manifest.id,
        manifestVersion: validated.manifest.version,
        connectionFingerprint,
        manifestFingerprint,
        operationId: validated.operation.id,
        ...(modelId ? { modelId } : {}),
        status: "submitting",
        inputHash,
        idempotencyKey,
        requestSummary: requestSummary(operation, url, body),
        attempts: 0,
        retryCount: 0,
        outputs: [],
        createdAt,
        updatedAt: createdAt
      };
      await persist(job);
      return submitExisting(job, project, node, provider, options);
    },

    async poll(jobInput, provider, options = {}) {
      const job = parseVideoStudioJob(jobInput);
      if (TERMINAL_STATUSES.has(job.status) && !needsRemoteCheck(job)) return cloneJob(job);
      if (!job.remoteTaskId) throw new Error(`Job ${job.id} does not have a remote task ID.`);
      const submit = operationById(job, provider, job.operationId);
      const pollId = submit.operation.jobMapping?.pollOperationId;
      if (!pollId) throw new Error(`Provider operation ${job.operationId} does not support polling.`);
      const { connection, operation } = operationById(job, provider, pollId);
      if (retryPending(job) || (needsRemoteCheck(job) && Date.parse(job.nextPollAt ?? "") > Date.parse(now()))) return cloneJob(job);
      const polling = cloneJob(job);
      polling.attempts += 1;
      polling.updatedAt = now();
      try {
        return await applyResult(polling, await execute(polling, connection, operation, {}, options));
      } catch (error) {
        if (error instanceof KnownJobExecutionError && !error.retryable) {
          polling.status = "paused";
          polling.pauseReason = "poll_unconfirmed";
          polling.error = { code: error.code, message: error.message, retryable: false };
          delete polling.nextPollAt;
          return persist(polling);
        }
        return retryJob(polling, "poll_failed", "Provider job polling failed temporarily.",
          error instanceof KnownJobExecutionError ? error.retryAfterMs : undefined);
      }
    },

    async cancel(jobInput, provider, options = {}) {
      const job = parseVideoStudioJob(jobInput);
      if (TERMINAL_STATUSES.has(job.status)) return cloneJob(job);
      if (!job.remoteTaskId) {
        if (job.pauseReason === "submission_outcome_unknown") return cloneJob(job);
        if (job.status === "submitting") {
          const paused = cloneJob(job);
          paused.status = "paused";
          paused.pauseReason = "submission_outcome_unknown";
          paused.error = {
            code: "submission_outcome_unknown",
            message: "Submission outcome is unknown; review before retrying.",
            retryable: false
          };
          paused.updatedAt = now();
          return persist(paused);
        }
        const cancelled = cloneJob(job);
        cancelled.status = "cancelled";
        cancelled.updatedAt = now();
        delete cancelled.nextPollAt;
        delete cancelled.error;
        delete cancelled.pauseReason;
        return persist(cancelled);
      }
      const submit = operationById(job, provider, job.operationId);
      const cancelId = submit.operation.jobMapping?.cancelOperationId;
      if (!cancelId) {
        const paused = cloneJob(job);
        paused.status = "paused";
        paused.pauseReason = "cancel_unsupported";
        paused.error = {
          code: "cancel_unsupported",
          message: "The provider does not define a remote cancellation operation.",
          retryable: false
        };
        paused.updatedAt = now();
        delete paused.nextPollAt;
        return persist(paused);
      }
      const { connection, operation } = operationById(job, provider, cancelId);
      const cancelling = cloneJob(job);
      cancelling.attempts += 1;
      cancelling.updatedAt = now();
      try {
        const result = await execute(cancelling, connection, operation, {}, options);
        if (!result.remoteStatus) result.remoteStatus = "cancelled";
        return applyResult(cancelling, result);
      } catch {
        const paused = cloneJob(cancelling);
        paused.status = "paused";
        paused.pauseReason = "cancellation_outcome_unknown";
        paused.error = {
          code: "cancellation_outcome_unknown",
          message: "Cancellation outcome is unknown; inspect the provider before resuming.",
          retryable: false
        };
        return persist(paused);
      }
    },

    async resume(jobInput, project, node, provider, options = {}) {
      const job = parseVideoStudioJob(jobInput);
      if (options.recoverLibTVOnly) {
        if (!dependencies.recoverLibTV || job.manifestId!==LIBTV_CLI || job.projectId!==project.id ||
            job.nodeId!==node.id || node.jobId!==job.id || job.capabilityId!==node.capabilityId ||
            node.providerBinding?.modelId!==job.modelId || node.providerBinding?.connectionId!==job.connectionId ||
            node.providerBinding?.operationId!==job.operationId) throw new LibTVError("原任务和当前节点不匹配，未执行恢复。");
        const {connection,manifest,operation}=operationById(job,provider,job.operationId);
        const original={...project,headRevision:job.revisionId};
        if (inputHashFor(original,node,connection,manifest,operation)!==job.inputHash)
          throw new LibTVError("本镜输入或上游素材已改变，请核对原始版本。未重新提交。");
        if (TERMINAL_STATUSES.has(job.status)) return cloneJob(job);
        if (job.status!=="paused" || job.pauseReason!=="submission_outcome_unknown" || job.remoteTaskId || job.attempts!==1)
          throw new LibTVError("当前任务不符合只读核对条件，未重新提交。");
        const recovered=await dependencies.recoverLibTV(job,buildInputVariables(original,node,operation));
        if ("failed" in recovered) return failJob(job,"libtv_failed","LibTV 已确认原任务失败或超时，未重新生成。");
        if (job.agentRun) job.agentRun.events.push({agentId:job.agentRun.agentId,phase:"recovered"});
        return applyResult(job,{outputs:[recovered.output],remoteTaskId:recovered.remoteTaskId});
      }
      if (TERMINAL_STATUSES.has(job.status) || job.status === "paused") return cloneJob(job);
      if (job.remoteTaskId) return runner.poll(job, provider, options);
      // Older runners also persisted ambiguous gateway errors as retryable.
      const status = job.diagnostics?.httpStatus;
      const safeRetry = job.error?.retryable && !job.textCheckpoint && (
        (job.error.code === "request_timeout" && status === undefined) ||
        (job.error.code === "provider_unavailable" && (status === 425 || status === 429))
      );
      if (job.status === "submitting" || (job.status === "retrying" && !safeRetry)) {
        const paused = cloneJob(job);
        delete paused.nextPollAt;
        paused.status = "paused";
        paused.pauseReason = "submission_outcome_unknown";
        paused.error = {
          code: "submission_outcome_unknown",
          message: "Submission outcome is unknown; review before retrying.",
          retryable: false
        };
        paused.updatedAt = now();
        return persist(paused);
      }
      if (job.status === "retrying") {
        const validated = validateVideoStudioNodeProvider(node, provider);
        const currentInputHash = inputHashFor(
          project,
          node,
          validated.connection,
          validated.manifest,
          validated.operation
        );
        if (currentInputHash !== job.inputHash) {
          throw new Error("Video Studio job inputs changed after submission; create a new job instead of resuming.");
        }
        if (retryPending(job)) return cloneJob(job);
        return submitExisting(job, project, node, provider, options);
      }
      return cloneJob(job);
    }
  };
  return runner;
}
