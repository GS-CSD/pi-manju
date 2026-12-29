import {verifyAnchoredVideoFiles} from './media/verifyProjectImages';
import {SharedConnectionLimits} from './canvas/workflow/sharedConnectionLimits';
import {AsyncLocalStorage} from 'node:async_hooks';
import {publishJob,type JobWrite} from './canvas/workflow/jobAdmission';
import {createLiblibSigner} from './liblibSigning';
import {LiblibInputError} from '@jarvis/runtime/videoStudio/providerHub';
import {decodeOutput} from './media/mediaCodec';
import {extractShotTail} from './media/shotTail';
import {acceptsShotFrame,shotStart} from '@jarvis/runtime/videoStudio/browser';
import {codexImagePrefix,codexImageProvider} from '@jarvis/runtime/videoStudio/browser';
import {ProjectDeletionError} from './projects/projectDeletion';
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { watch,constants, type BigIntStats } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createVideoStudioJobRunner,
  parseVideoStudioJob,
  validateVideoStudioNodeProvider,
  type PersistBinaryOutputInput,
  type PersistInlineOutputsInput,
  type ProviderExecutionContext,
  type VideoStudioJob,
  type VideoStudioJobOutput
} from "@jarvis/runtime/videoStudio/jobs";
import {createOriginalVideoCheck} from './originalVideoCheck';
import { assertProductionNodeAllowed, isUnsettledJob, parseVideoProject, type StudioNode, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { SecretStore } from "./videoStudioSecrets";
import { executeWithCanvasNodeAgent, type NodeAgentExecutor } from "./canvas/execution/canvasNodeAgent";
import { isWorkflowQueueCommand, publicWorkflowPerformance, safeSharedConnection, workflowPerformanceInput } from "./videoStudioBridge";
import type { WorkflowPerformance, WorkflowPerformanceInput } from "@jarvis/runtime/videoStudio/browser";
import { createCanvasWorkflowService, type CanvasWorkflowService } from "./canvas/workflow/canvasWorkflowService";
import type { CanvasWorkflowStore } from "./canvas/workflow/canvasWorkflowStore";
import { createAutonomousNodeService, createAutonomousRunStore, type AutonomousNodeService } from "./agent/autonomous/autonomousNodeService";
import { createAutonomousController } from "./agent/autonomous/autonomousNodeController";
import { createShotQualityAnalysisService, type ShotAnalysisRequest, type ShotAnalysisResult } from "./shotQualityAnalysisService";
import { createShotContinuationService, getShotContinuationContext, type ShotContinuationContextInput, type ShotContinuationContext, type ShotContinuationRequest, type ShotContinuationReply } from "./shotContinuation";
import { inlineGeneratedImage } from "./media/videoStudioLocalImages";
import { createJimengSigner } from './jimengSigning';
import type { AutonomousNodeRun, StartAutonomousNode } from "./agent/autonomous/autonomousNodeTypes";
import {
  providerConnectionForExecution,
  type VideoStudioProviderCatalog,
  type VideoStudioProviderStore
} from "./videoStudioService";

export type VideoStudioJobStore = {
  shared?:SharedConnectionLimits;
  watch?(changed:(name:string)=>void):()=>void;
  list?(): Promise<VideoStudioJob[]>;
  removeProject?(projectId: string): Promise<void>;
  load(jobId: string): Promise<VideoStudioJob | undefined>;
  save(job: VideoStudioJob, write?:JobWrite): Promise<void>;
};

export type VideoStudioExecutionServiceDependencies = {
  recoverLibTV?:import('@jarvis/runtime/videoStudio/jobs').VideoStudioJobRunnerDependencies['recoverLibTV'];
  libtv?:import('@jarvis/runtime/videoStudio/jobs').VideoStudioJobRunnerDependencies['libtv'];
  codexImage?:import('@jarvis/runtime/videoStudio/jobs').VideoStudioJobRunnerDependencies['codexImage'];
  cacheVideo?(projectId:string,uri:string):Promise<string>;
  prepareVideoReferences?(variables: import('@jarvis/runtime/videoStudio/browser').JsonObject, adapter?: string): Promise<import('@jarvis/runtime/videoStudio/browser').JsonObject>;
  prepareLiblibImages?(variables:import('@jarvis/runtime/videoStudio/browser').JsonObject):Promise<import('@jarvis/runtime/videoStudio/browser').JsonObject>;
  prepareJimengImages?(variables: import('@jarvis/runtime/videoStudio/browser').JsonObject): Promise<import('@jarvis/runtime/videoStudio/browser').JsonObject>;
  prepareCodeVideoInputs?(variables: import('@jarvis/runtime/videoStudio/browser').JsonObject): Promise<import('@jarvis/runtime/videoStudio/browser').JsonObject>;
  fetchImpl: typeof fetch;
  jobs: VideoStudioJobStore;
  outputDirectory: string;
  providerStore: VideoStudioProviderStore;
  secrets: SecretStore;
  createJobId?: () => string;
  now?: () => string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRetryAttempts?: number;
  pollIntervalMs?: number;
  nodeAgentExecutor?: NodeAgentExecutor;
  workflows?: CanvasWorkflowStore;
  workflowConnectionIds?(projectId: string): Promise<string[]>;
  canReadWorkflowPerformance?(projectId: string): Promise<boolean>;
  maxPerConnection?: number;
};

export type VideoStudioExecutionService = Omit<CanvasWorkflowService, "isProjectActive" | "hasUnresolvedProject" | "ready" | "observeJob"> & {
  getWorkflowPerformance(input: WorkflowPerformanceInput): Promise<WorkflowPerformance>;
  assertProjectDeletable(projectId: string): Promise<void>;
  analyzeShot(input: ShotAnalysisRequest, signal?: AbortSignal): Promise<ShotAnalysisResult>;
  getShotContinuationContext(input: ShotContinuationContextInput): Promise<ShotContinuationContext>;
  draftShotContinuation(input: ShotContinuationRequest): Promise<ShotContinuationReply>;
  startAutonomousNode(input: StartAutonomousNode): Promise<AutonomousNodeRun>;
  getAutonomousNode(id: string): Promise<AutonomousNodeRun | undefined>;
  listAutonomousNodes(projectId: string): Promise<AutonomousNodeRun[]>;
  stopAutonomousNode(id: string): Promise<AutonomousNodeRun>;
  validateNodeForExecution(project: VideoProject, nodeId: string): Promise<void>;
  submitNode(project: VideoProject, nodeId: string, acknowledgedUnknownJobId?: string, background?: boolean): Promise<VideoStudioJob>;
  checkOriginalVideo:ReturnType<typeof createOriginalVideoCheck>;
  pollJob(jobId: string): Promise<VideoStudioJob>;
  recoverLibTVJob(jobId:string,project:VideoProject,nodeId:string):Promise<VideoStudioJob>;
  resumeNode(jobId: string, project: VideoProject, nodeId: string): Promise<VideoStudioJob>;
  cancelJob(jobId: string): Promise<VideoStudioJob>;
  getJob(jobId: string): Promise<VideoStudioJob | undefined>;
  listJobs(projectId?: string): Promise<VideoStudioJob[]>;
};

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function safeId(value: string): string {
  const id = value.trim();
  if (!SAFE_ID.test(id)) throw new Error("Video Studio job identifier is not safe.");
  return id;
}

function cloneJob(job: VideoStudioJob): VideoStudioJob {
  return structuredClone(job);
}

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

// Replace in place: a concurrent job listing must never see the old name
// disappear or mistake a transient backup for an additional live task.
async function atomicWrite(filePath: string, value: string | Uint8Array, publish?:(temp:string)=>Promise<void>): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temp = filePath+'.'+randomUUID()+'.tmp';
  try {
    await writeFile(temp,value,{flag:'wx',mode:0o600});
    if(publish)await publish(temp);else await rename(temp,filePath);
  } finally {
    await rm(temp,{force:true});
  }
}

export function createMemoryVideoStudioJobStore(initial: VideoStudioJob[] = []): VideoStudioJobStore {
  const jobs = new Map(initial.map(job => {
    const parsed = parseVideoStudioJob(job);
    return [parsed.id, cloneJob(parsed)] as const;
  }));
  return {
    async list() { return [...jobs.values()].map(cloneJob); },
    async removeProject(projectId) {
      const selected = [...jobs.values()].filter(job => job.projectId === projectId);
      if (selected.some(isUnsettledJob)) throw new Error("项目仍有未结束的任务。");
      for (const job of selected) jobs.delete(job.id);
    },
    async load(jobId) {
      const job = jobs.get(safeId(jobId));
      return job ? cloneJob(job) : undefined;
    },
    async save(job) {
      const parsed = parseVideoStudioJob(job);
      jobs.set(parsed.id, cloneJob(parsed));
    }
  };
}

export function createJsonVideoStudioJobStore(directory: string): VideoStudioJobStore {
  // Keep only small terminal records. Every scan still enumerates the directory
  // and checks each identity. Active jobs and destructive operations use disk.
  const history = new Map<string, { stat: BigIntStats; job: VideoStudioJob }>();
  function unchanged(a: BigIntStats, b: BigIntStats) {
    return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
      a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;
  }
  async function records(useHistory = false) {
    let names: string[];
    try { if (!(await lstat(directory)).isDirectory()) throw new Error("执行日志目录不安全。"); names = await readdir(directory); } catch (error) { if (isMissing(error)) return []; throw error; }
    const result: { file: string; job: VideoStudioJob }[] = [];
    const files = names.filter(name => /^[A-Za-z0-9][A-Za-z0-9._-]*\.json(?:\.bak)?$/.test(name));
    if (useHistory && history.size) {
      const present = new Set(files);
      for (const name of history.keys()) if (!present.has(name)) history.delete(name);
    }
    async function readRecord(name: string) {
      const file = path.join(directory, name);
      const cached = useHistory && history.get(name);
      if (cached) {
        const current = await lstat(file, { bigint: true });
        if (!current.isFile()) throw new Error("执行日志不是普通文件。");
        if (unchanged(cached.stat, current)) return { file, job: cloneJob(cached.job) };
        history.delete(name);
      }
      const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat({ bigint: true });
        if (!stat.isFile()) throw new Error("执行日志不是普通文件。");
        const job = parseVideoStudioJob(JSON.parse(await handle.readFile("utf8")));
        if (name !== `${safeId(job.id)}.json` && name !== `${safeId(job.id)}.json.bak`) throw new Error("执行日志身份不匹配。");
        if (useHistory && history.size < 512 && stat.size <= 32768 && ["succeeded", "cancelled", "failed"].includes(job.status)) {
          history.set(name, { stat, job: cloneJob(job) });
        }
        return { file, job };
      } finally { await handle.close(); }
    }
    // Keep the original order and cap open handles, including on large projects.
    for (let i = 0; i < files.length; i += 8) {
      result.push(...await Promise.all(files.slice(i, i + 8).map(readRecord)));
    }
    return result;
  }
  const shared=new SharedConnectionLimits(directory);
  return {
    shared,
    watch(changed){
      const watcher=watch(directory,{persistent:false},(_event,name)=>{
        if(name?.endsWith('.json'))changed(name.slice(0,-5));
      });
      watcher.on('error',()=>watcher.close());
      return ()=>watcher.close();
    },
    async removeProject(projectId) {
      safeId(projectId);
      const selected = (await records()).filter(record => record.job.projectId === projectId);
      if (selected.some(({ job }) => isUnsettledJob(job))) throw new Error("项目仍有未结束的任务。");
      for (const { file } of selected) {
        await rm(file);
        history.delete(path.basename(file));
      }
    },
    async list() {
      return (await records(true)).map(record => record.job);
    },
    async load(jobId) {
      const filePath = path.join(directory, `${safeId(jobId)}.json`);
      try {
        return parseVideoStudioJob(JSON.parse(await readFile(filePath, "utf8")) as unknown);
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },
    async save(job,write) {
      const parsed = parseVideoStudioJob(job);
      const filePath = path.join(directory, `${parsed.id}.json`);
      await atomicWrite(filePath, `${JSON.stringify(parsed, null, 2)}\n`,temp=>publishJob(directory,filePath,temp,parsed,shared,write));
      history.delete(path.basename(filePath));
    }
  };
}

function extensionForMimeType(mimeType: string): string {
  const extensions: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "audio/mpeg": "mp3",
    "audio/wav": "wav"
  };
  return extensions[mimeType] ?? "bin";
}

function safeMimeType(value: string | null | undefined): string {
  const mimeType = (value ?? "application/octet-stream").split(";", 1)[0].trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType) ? mimeType : "application/octet-stream";
}

function checksum(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function persistBytes(
  outputDirectory: string,
  job: VideoStudioJob,
  bytes: Uint8Array,
  mimeType: string,
  index: number,
  digest?: string
): Promise<VideoStudioJobOutput> {
  const fileName = `${job.id}_${String(index + 1).padStart(2, "0")}.${extensionForMimeType(mimeType)}`;
  const filePath = path.join(outputDirectory, job.projectId, job.id, fileName);
  await atomicWrite(filePath, bytes);
  return {
    uri: pathToFileURL(filePath).toString(),
    mimeType,
    checksum: digest ?? checksum(bytes)
  };
}

async function readBinaryResponse(input: PersistBinaryOutputInput): Promise<Uint8Array> {
  const reader = input.response.body?.getReader();
  if (!reader) throw new Error("Provider binary response body is missing.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      if (input.signal.aborted) throw new Error("Provider binary output persistence was aborted.");
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > input.maxResponseBytes) {
        await reader.cancel();
        throw new Error("Provider binary output is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function nodeFromProject(project: VideoProject, nodeId: string): StudioNode {
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error(`Video Studio node ${nodeId} was not found.`);
  return node;
}

function providerForNode(
  catalog: VideoStudioProviderCatalog,
  node: StudioNode
): ProviderExecutionContext {
  const binding = node.providerBinding;
  if (!binding) throw new Error(`Video Studio node ${node.id} is not bound to a provider.`);
  if(binding.connectionId.startsWith(codexImagePrefix))return codexImageProvider(binding.connectionId,binding.modelId??'');
  const profile = catalog.connections.find(item => item.id === binding.connectionId);
  if (!profile) throw new Error(`Provider connection ${binding.connectionId} was not found.`);
  const connection = providerConnectionForExecution(profile);
  const manifest = catalog.manifests.find(item => item.id === profile.manifestId);
  if (!manifest) throw new Error(`Provider manifest ${profile.manifestId} was not found.`);
  const model = binding.modelId
    ? catalog.models.find(item => item.connectionId === connection.id && item.remoteId === binding.modelId)
    : undefined;
  if (binding.modelId && !model) throw new Error(`Provider model ${binding.modelId} was not found.`);
  return { connection, manifest, ...(model ? { model } : {}) };
}

function providerForJob(catalog: VideoStudioProviderCatalog, job: VideoStudioJob): ProviderExecutionContext {
  if(job.connectionId.startsWith(codexImagePrefix))return codexImageProvider(job.connectionId,job.modelId??'');
  const profile = catalog.connections.find(item => item.id === job.connectionId);
  if (!profile) throw new Error(`Provider connection ${job.connectionId} was not found.`);
  const connection = providerConnectionForExecution(profile);
  const manifest = catalog.manifests.find(item => item.id === job.manifestId);
  if (!manifest) throw new Error(`Provider manifest ${job.manifestId} was not found.`);
  const model = job.modelId
    ? catalog.models.find(item => item.connectionId === connection.id && item.remoteId === job.modelId)
    : undefined;
  return { connection, manifest, ...(model ? { model } : {}) };
}

async function requiredJob(store: VideoStudioJobStore, jobId: string): Promise<VideoStudioJob> {
  const job = await store.load(jobId);
  if (!job) throw new Error(`Video Studio job ${jobId} was not found.`);
  return job;
}

export function createVideoStudioExecutionService(
  dependencies: VideoStudioExecutionServiceDependencies
): VideoStudioExecutionService {
  const executeAgent = dependencies.nodeAgentExecutor ?? executeWithCanvasNodeAgent;
  const analyzeShot = createShotQualityAnalysisService({ providers: dependencies.providerStore, secrets: dependencies.secrets, fetchImpl: dependencies.fetchImpl });
  const draftShotContinuation = createShotContinuationService({ providers: dependencies.providerStore, secrets: dependencies.secrets, fetchImpl: dependencies.fetchImpl, outputDirectory: dependencies.outputDirectory });
  let workflow: CanvasWorkflowService;
  let autonomy: AutonomousNodeService;
  const writes=new AsyncLocalStorage<JobWrite>();
  const pendingNodes = new Set<string>();
  const submissionReceipts = new Map<string, (job: VideoStudioJob) => void>();
  const latestNodeJobs = new Map<string, string>();
  // Concurrent admissions can share an in-flight disk scan. Never cache it
  // after completion; per-node pending locks and latest receipts remain authoritative.
  let readingJobs: Promise<VideoStudioJob[]> | undefined;
  function currentJobs() {
    if (!dependencies.jobs.list) return Promise.resolve([]);
    return readingJobs ??= dependencies.jobs.list().finally(()=>{readingJobs=undefined;});
  }
  const pendingByJob = new Map<string, Promise<void>>();
  const enqueueJob = <T>(jobId: string, operation: () => Promise<T>): Promise<T> => {
    const previous = pendingByJob.get(jobId) ?? Promise.resolve();
    const result = previous.then(operation, operation);
    const completion = result.then(() => undefined, () => undefined);
    pendingByJob.set(jobId, completion);
    void completion.then(() => {
      if (pendingByJob.get(jobId) === completion) pendingByJob.delete(jobId);
    });
    return result;
  };
  const signJimeng=createJimengSigner(dependencies.secrets);
  const signLiblib=createLiblibSigner(dependencies.secrets);
  const shared=dependencies.jobs.shared;
  const queryLimit=dependencies.maxPerConnection??2;
  const runner = createVideoStudioJobRunner({
    onRateLimit:(id,ms)=>shared?.limited(id,ms),
    cacheVideo:dependencies.cacheVideo,
    libtv:dependencies.libtv,
    recoverLibTV:dependencies.recoverLibTV,
    codexImage:dependencies.codexImage,
    fetchImpl: dependencies.fetchImpl,
    signRequest: input=>input.operation.responseAdapter==='liblib-media'?signLiblib(input):signJimeng(input),
    async prepareInputVariables(variables, operation) {
      if(operation.requestAdapter?.startsWith('libtv-'))return variables;
      const contentParams = variables.params;
      if (operation.capability === "image.generate" && contentParams && typeof contentParams === "object" && !Array.isArray(contentParams)
        && contentParams.endingFrameAssetId && !['liblib-image','seedream-image','jimeng-image','kling-image','vidu-image'].includes(operation.requestAdapter ?? '')) throw new Error("尾帧衔接的参考图需要支持图片输入的适配器；当前支持 LiblibAI、Seedream、可灵、Vidu 与即梦官方图片接口，未提交，不能忽略尾帧只用文字生成。");
      const raw = variables.inputs;
      const videoInput = raw && typeof raw === "object" && !Array.isArray(raw) && Object.values(raw).some(values => (Array.isArray(values) ? values : [values]).some(asset => asset && typeof asset === "object" && !Array.isArray(asset) && asset.kind === "video"));
      const params = variables.params;
      const manualVideo = params && typeof params === "object" && !Array.isArray(params) && params.reference_video_url;
      if (operation.capability === "video.generate" && (videoInput || manualVideo) && !['seedance-video','kling-video','kling-flash'].includes(operation.requestAdapter ?? '')) throw new Error("当前视频模型适配器不支持 MP4 参考输入，未提交；请选择已支持参考视频的适配器。");
      if (operation.capability === 'chat.completions' && variables.capabilityId === 'code.video') {
        const prepared = dependencies.prepareCodeVideoInputs ? await dependencies.prepareCodeVideoInputs(variables) : variables;
        const inputs = prepared.inputs;
        const localImage = inputs && typeof inputs === 'object' && !Array.isArray(inputs) && Object.values(inputs).flatMap(value => Array.isArray(value) ? value : [value]).some(value => value && typeof value === 'object' && !Array.isArray(value) && value.kind === 'image' && typeof value.uri === 'string' && !/^(?:https:\/\/|data:image\/)/i.test(value.uri));
        if (localImage) throw new Error('代码视频的参考图片尚未转换为模型可访问地址，未提交；请重新选择本地图片或提供可访问的图片链接。');
        return prepared;
      }
      if(operation.responseAdapter==='liblib-media')
        return dependencies.prepareLiblibImages ? dependencies.prepareLiblibImages(variables) : variables;
      if (operation.capability === 'video.generate' && dependencies.prepareVideoReferences) return dependencies.prepareVideoReferences(variables, operation.requestAdapter);
      if (operation.requestAdapter === 'jimeng-image' && dependencies.prepareJimengImages) return dependencies.prepareJimengImages(variables);
      if (operation.id!=="codex.image" && !acceptsShotFrame(operation.requestAdapter) &&
          !["minimax-image", "seedream-image", "jimeng-image", "kling-image", "vidu-image"].includes(operation.requestAdapter ?? "")) return variables;
      const prepared = structuredClone(variables);
      const inputs = prepared.inputs;
      if (inputs && typeof inputs === "object" && !Array.isArray(inputs)) {
        for (const values of Object.values(inputs)) {
          for (const asset of Array.isArray(values) ? values : [values]) {
            if (asset && typeof asset === "object" && !Array.isArray(asset) && asset.kind === "image" && typeof asset.uri === "string") {
              asset.uri = await inlineGeneratedImage(asset.uri, dependencies.outputDirectory, String(variables.projectId),typeof asset.checksum==="string"?asset.checksum:undefined);
            }
          }
        }
      }
      return prepared;
    },
    saveJob: async job => {
      const write=writes.getStore();
      await dependencies.jobs.save(job,write);
      if(write){write.expected=structuredClone(job);delete write.observed;}
      receiptsDuringRestore?.set(job.id,job);
      scheduler.directReceipt(job);
      if (job.status === "submitting" && job.attempts > 0) {
        submissionReceipts.get(JSON.stringify([job.projectId, job.nodeId]))?.(cloneJob(job));
      }
      latestNodeJobs.set(JSON.stringify([job.projectId, job.nodeId]), job.id);
      await workflow?.observeJob(job);
      await autonomy?.observeJob(job);
    },
    resolveSecret: reference => dependencies.secrets.get(reference),
    ...(dependencies.createJobId ? { createJobId: dependencies.createJobId } : {}),
    ...(dependencies.now ? { now: dependencies.now } : {}),
    ...(dependencies.timeoutMs ? { timeoutMs: dependencies.timeoutMs } : {}),
    ...(dependencies.maxResponseBytes ? { maxResponseBytes: dependencies.maxResponseBytes } : {}),
    ...(dependencies.maxRetryAttempts !== undefined ? { maxRetryAttempts: dependencies.maxRetryAttempts } : {}),
    ...(dependencies.pollIntervalMs ? { pollIntervalMs: dependencies.pollIntervalMs } : {}),
    async persistInlineOutputs(input: PersistInlineOutputsInput) {
      const results: VideoStudioJobOutput[] = [];
      let totalBytes = 0;
      for (const [index, output] of input.outputs.entries()) {
        if (input.signal.aborted) throw new Error("Provider inline output persistence was aborted.");
        const {bytes,checksum:digest}=await decodeOutput(output.base64);
        input.signal.throwIfAborted();
        totalBytes += bytes.byteLength;
        if (totalBytes > input.maxResponseBytes) throw new Error("Provider inline output is too large.");
        results.push(await persistBytes(
          dependencies.outputDirectory,
          input.job,
          bytes,
          safeMimeType(output.mimeType),
          index,digest
        ));
      }
      return results;
    },
    async persistBinaryOutput(input: PersistBinaryOutputInput) {
      const bytes = await readBinaryResponse(input);
      return [await persistBytes(
        dependencies.outputDirectory,
        input.job,
        bytes,
        safeMimeType(input.response.headers.get("content-type")),
        0
      )];
    }
  });

  let scheduler:import('./canvas/workflow/workflowScheduler').WorkflowScheduler;
  let restoring:Promise<void>|undefined;
  let receiptsDuringRestore:Map<string,VideoStudioJob>|undefined;
  // A different host may have cancelled a restored standalone job. Refresh
  // only held IDs on entry and wake a waiting workflow on atomic replacement.
  async function refreshHolds(id?:string){
    if(!dependencies.jobs.watch)return;
    for(const held of scheduler.heldJobs()){
      if(id&&id!==held)continue;
      const job=await dependencies.jobs.load(held);
      if(job&&!isUnsettledJob(job))scheduler.directReceipt(job);
    }
  }
  function readyCapacity(){
    return restoring??=workflow.ready().then(async()=>{
      // A poll/cancel started before this scan may finish while the store
      // is still enumerating. Prefer its durable receipt to the older snapshot.
      const receipts=receiptsDuringRestore=new Map<string,VideoStudioJob>();
      try {
        const snapshot=await currentJobs();
        scheduler.restoreDirect(receipts.size
          ? [...snapshot.filter(job=>!receipts.has(job.id)),...receipts.values()]
          : snapshot);
      } finally { receiptsDuringRestore=undefined; }
    }).catch(error=>{restoring=undefined;throw error;});
  }
  async function submitNode(projectInput:VideoProject,nodeId:string,acknowledgedUnknownJobId?:string,background?:boolean,scheduled=false,signal?:AbortSignal) {
    const project = parseVideoProject(projectInput);
    const node = nodeFromProject(project, safeId(nodeId));
    if(node.capabilityId==='video.generate')await verifyAnchoredVideoFiles(project,node,dependencies.outputDirectory);
    if (node.capabilityId === "image.generate" && typeof node.params.endingFrameAssetId === "string") {
      const frame = project.assetIndex[node.params.endingFrameAssetId];
      const source = project.graph.nodes.find(item => item.id === node.params.endingFrameSourceNodeId);
      const sourceAssetId = node.params.endingFrameSourceAssetId;
      if (typeof sourceAssetId !== "string" || !frame?.provenance.parentAssetIds.includes(sourceAssetId)
        || !source?.outputAssetIds.includes(sourceAssetId) || !["succeeded", "cached"].includes(source.status)) throw new Error("尾帧来源视频已变化，请重新采样后再生成下一镜参考图。");
    }
    assertProductionNodeAllowed(project, node.id);
    const key = JSON.stringify([project.id, node.id]);
    if (pendingNodes.has(key)) throw new Error("该节点 Agent 正在处理执行请求，请勿重复提交。");
    pendingNodes.add(key);
    let dispatched = false;
    try {
      const observed=await currentJobs();
      const persisted=observed.filter(job=>job.projectId===project.id&&job.nodeId===node.id);
      if(persisted.some(job=>job.capabilityId==='video.generate'&&job.remoteTaskId&&isUnsettledJob(job)))
        throw Error('该节点仍有未结束或结果未知的视频任务，请先核对原任务。');
      const persistedLatest=persisted.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
      const previousId = latestNodeJobs.get(key) ?? persistedLatest?.id ?? node.jobId;
      const previous = previousId ? await dependencies.jobs.load(previousId) : undefined;
      const acknowledged = Boolean(acknowledgedUnknownJobId && previous?.id === acknowledgedUnknownJobId
        && previous.projectId === project.id && previous.nodeId === node.id
        && previous.status === "paused" && previous.pauseReason === "submission_outcome_unknown" && !previous.remoteTaskId);
      if (acknowledgedUnknownJobId && !acknowledged) throw new Error("重试确认已失效，请重新查询原任务。");
      if (previous && isUnsettledJob(previous) && !acknowledged) {
        throw new Error("该节点 Agent 已有未结束或结果未知的任务，请查询原任务，不要重复提交。");
      }
      const provider = providerForNode(await dependencies.providerStore.load(), node);
      if(!scheduled)validateVideoStudioNodeProvider(node,provider);
      const receipt = new Promise<VideoStudioJob>(resolve => submissionReceipts.set(key, resolve));
      const completion = (async () => {
        try {
          const submit=()=>writes.run({observed,signal,limit:dependencies.maxPerConnection,acknowledged:acknowledgedUnknownJobId},
            ()=>runner.submit(project,node,provider));
          const job = await executeAgent(project,node.id,()=>scheduled ? submit() :
            scheduler.directSubmit(project.id,node.id,node.providerBinding!.connectionId,submit,acknowledged?previous:undefined));
          // The runner already persisted the result. A cancel, poll or resume may
          // have advanced it while the Agent was finishing its trace.
          return await enqueueJob(job.id, async () => {
            const current = await requiredJob(dependencies.jobs, job.id);
            if (!job.agentRun || current.agentRun) return current;
            const traced = { ...current, agentRun: job.agentRun };
            await dependencies.jobs.save(traced,{expected:current});
            return traced;
          });
        } finally {
          pendingNodes.delete(key);
          submissionReceipts.delete(key);
        }
      })();
      dispatched = true;
      return await (background && (["image.generate", "image.edit"].includes(node.capabilityId)||node.providerBinding?.operationId==="libtv.video")
        ? Promise.race([completion, receipt]) : completion);
    } finally { if (!dispatched) pendingNodes.delete(key); }
  }
  async function withQuery(id:string,signal:AbortSignal|undefined,resumeOnly:boolean,
    run:(job:VideoStudioJob)=>Promise<VideoStudioJob>,scope?:{projectId:string;nodeId:string}){
    const before=shared?await requiredJob(dependencies.jobs,id):undefined;
    const perform=()=>enqueueJob(id,async()=>{
      signal?.throwIfAborted();
      const current=await requiredJob(dependencies.jobs,id);
      if(scope&&(current.projectId!==scope.projectId||current.nodeId!==scope.nodeId))throw Error('原任务不匹配。');
      if(before&&(current.attempts!==before.attempts||current.status!==before.status||
          current.remoteTaskId!==before.remoteTaskId))return current;
      return run(current);
    });
    if(!shared||!before||!isUnsettledJob(before)||(resumeOnly&&!before.remoteTaskId))return perform();
    return shared.query(before.connectionId,id,queryLimit,perform,signal);
  }
  function poll(jobId:string,signal?:AbortSignal){
    return withQuery(safeId(jobId),signal,false,async job=>{
      const provider=providerForJob(await dependencies.providerStore.load(),job);
      return writes.run({expected:job},()=>runner.poll(job,provider,{signal}));
    });
  }
  async function resume(jobId:string,projectInput:VideoProject,nodeId:string,signal?:AbortSignal) {
      const id = safeId(jobId);
      return withQuery(id,signal,true,async job=>{
        const project = parseVideoProject(projectInput);
        assertProductionNodeAllowed(project, nodeId);
        const node = nodeFromProject(project, safeId(nodeId));
        if(node.capabilityId==='video.generate'&&!job.remoteTaskId)await verifyAnchoredVideoFiles(project,node,dependencies.outputDirectory);
        if (job.projectId !== project.id || job.nodeId !== node.id) {
          throw new Error("Video Studio job does not match the requested project node.");
        }
        const provider = providerForNode(await dependencies.providerStore.load(), node);
        if (job.status === "retrying" && !job.remoteTaskId) {
          const write={expected:job,signal};
          const resumed = await executeAgent(project, node.id, () => writes.run(write,()=>runner.resume(job, project, node, provider)));
          await dependencies.jobs.save(resumed,write);
          return resumed;
        }
        return writes.run({expected:job},()=>runner.resume(job, project, node, provider, {signal}));
      },{projectId:projectInput.id,nodeId});
    }
  const execution: Omit<VideoStudioExecutionService, "checkOriginalVideo" | "assertProjectDeletable" | "deleteProjectHistory" | "otherProjectReferences" | "getShotContinuationContext" | "draftShotContinuation" | "analyzeShot" | "startWorkflow" | "getWorkflow" | "stopWorkflow" | "controlWorkflow" | "getWorkflowPerformance" | "subscribeWorkflow" | "startAutonomousNode" | "getAutonomousNode" | "listAutonomousNodes" | "stopAutonomousNode"> = {
    async validateNodeForExecution(projectInput, nodeId) {
      const project = parseVideoProject(projectInput), node = nodeFromProject(project, safeId(nodeId));
      if(node.capabilityId==='video.generate')await verifyAnchoredVideoFiles(project,node,dependencies.outputDirectory);
      assertProductionNodeAllowed(project, node.id);
      validateVideoStudioNodeProvider(node, providerForNode(await dependencies.providerStore.load(), node));
    },
    submitNode,

    pollJob:poll,

    recoverLibTVJob(jobId,projectInput,nodeId) {
      const id=safeId(jobId);
      return withQuery(id,undefined,false,async()=>{
        await workflow.ready();
        const project=parseVideoProject(projectInput),node=nodeFromProject(project,safeId(nodeId));
        if(workflow.isProjectActive(project.id)||pendingNodes.has(JSON.stringify([project.id,node.id])))
          throw Error("Project task still active");
        const job=await requiredJob(dependencies.jobs,id);
        if(job.projectId!==project.id||job.nodeId!==node.id||node.jobId!==job.id)throw Error("Mismatched job");
        const provider=providerForJob(await dependencies.providerStore.load(),job);
        return writes.run({expected:job},()=>runner.resume(job,project,node,provider,{recoverLibTVOnly:true}));
      },{projectId:projectInput.id,nodeId});
    },
    resumeNode:resume,

    cancelJob(jobId) {
      const id = safeId(jobId);
      return enqueueJob(id, async () => {
        const job = await requiredJob(dependencies.jobs, id);
        const provider = providerForJob(await dependencies.providerStore.load(), job);
        return writes.run({expected:job},()=>runner.cancel(job, provider));
      });
    },

    async listJobs(projectId?: string) {
      if(!dependencies.jobs.list) throw new Error('当前任务存储不支持日志列表。');
      return (await dependencies.jobs.list()).filter(job => !projectId || job.projectId === projectId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,100);
    },
    getJob(jobId) {
      const id = safeId(jobId);
      return enqueueJob(id, async () => {
        const job = await dependencies.jobs.load(id);
        return job ? cloneJob(job) : undefined;
      });
    }
  };
  // All nodes in a preflight share a parsed project and a single catalog
  // snapshot. Submission still checks live provider settings and job state.
  async function readBatch(project:VideoProject){
    const [catalog,jobs]=await Promise.all([dependencies.providerStore.load(),currentJobs()]);
    const latest=new Map<string,VideoStudioJob>();
    const unresolvedVideos=new Set<string>();
    for(const job of jobs){
      if(job.projectId!==project.id)continue;
      if(job.capabilityId==='video.generate'&&job.remoteTaskId&&isUnsettledJob(job))unresolvedVideos.add(job.nodeId);
      const previous=latest.get(job.nodeId);
      if(!previous || previous.createdAt<job.createdAt)latest.set(job.nodeId,job);
    }
    return {catalog,latest,unresolvedVideos,nodes:new Map(project.graph.nodes.map(n=>[n.id,n]))};
  }
  const batches=new WeakMap<VideoProject,ReturnType<typeof readBatch>>();
  workflow = createCanvasWorkflowService({
    onScheduler:value=>{
      scheduler=value;
      scheduler.feedback.shared=shared;
      if(dependencies.jobs.watch)scheduler.watchHolds=()=>{
        if(!scheduler.heldJobs().length)return ()=>{};
        const close=dependencies.jobs.watch!(id=>{void refreshHolds(id).catch(()=>{});});
        void refreshHolds().catch(()=>{});
        return close;
      };
    },
    execution:{...execution,pollJob:poll, resumeNode:resume,
      submitNode:(project,nodeId,signal)=>submitNode(project,nodeId,undefined,false,true,signal)},
    scheduling:dependencies.maxPerConnection===undefined ? undefined : {maxPerConnection:dependencies.maxPerConnection},
    extractTail:(projectId,source,signal)=>extractShotTail(dependencies.outputDirectory,projectId,source,signal),
    store: dependencies.workflows, loadJob: id => dependencies.jobs.load(id), async validateNode(project, nodeId) {
      let batch=batches.get(project);
      if(!batch){batch=readBatch(project);batches.set(project,batch);}
      const {nodes,latest,catalog,unresolvedVideos}=await batch;
      if(unresolvedVideos.has(nodeId))throw Error('该节点有未结束或结果未知的视频任务，请先核对原任务。');
      const node=nodes.get(safeId(nodeId));
      if(!node)throw Error('流程节点不存在。');
      const key=JSON.stringify([project.id,nodeId]);
      if (pendingNodes.has(key)) throw new Error("节点仍在处理另一个提交请求。");
      const persisted=latest.get(nodeId);
      const previousId=latestNodeJobs.get(key) ?? persisted?.id ?? node.jobId;
      const previous=previousId===persisted?.id ? persisted : previousId ? await dependencies.jobs.load(previousId) : undefined;
      if (previous && isUnsettledJob(previous)) throw new Error(`Agent ${nodeId} 存在未结束或结果未知的任务。`);
      assertProductionNodeAllowed(project,nodeId);
      const adapter=validateVideoStudioNodeProvider(node,providerForNode(catalog,node)).operation.requestAdapter;
      const start=shotStart(project,node);
      if(adapter==='liblib-video' && start && !dependencies.prepareLiblibImages &&
         (start.kind==='tail'||!start.asset.uri.startsWith('https://')))
        throw new LiblibInputError('LiblibAI 接续本地尾帧需要先配置公网签名地址，或关闭自动接续并使用公网首帧。未提交本批任务。');
      if (start && !acceptsShotFrame(adapter))
        throw Error('该模型无法直接接收本地尾帧，请改用逐镜首帧或支持本地图片的视频模型。');
    } });
  autonomy = createAutonomousNodeService({
    store: createAutonomousRunStore(path.join(dependencies.outputDirectory, "autonomous-nodes.json")),
    isProjectBusy: projectId => workflow.isProjectActive(projectId) || workflow.hasUnresolvedProject(projectId)
      || [...pendingNodes].some(key => JSON.parse(key)[0] === projectId),
    async prepare(input) {
      const catalog = await dependencies.providerStore.load();
      const node = nodeFromProject(input.project, input.nodeId);
      const previousId = latestNodeJobs.get(JSON.stringify([input.project.id, node.id])) ?? node.jobId;
      const previous = previousId ? await dependencies.jobs.load(previousId) : undefined;
      if (previous && isUnsettledJob(previous)) throw new Error("节点存在未结束或未知任务，不能开始新的自主规划。");
      const tools = [...new Set(input.modelIds)].map((modelId, index) => {
        const model = catalog.models.find(item => item.connectionId === node.providerBinding!.connectionId && item.remoteId === modelId);
        const capability = model?.capabilities.find(item => item.id === node.capabilityId && item.verified && item.status !== "rejected" && item.operationId);
        if (!capability) throw new Error("自主工具必须与节点能力一致且经过验证。");
        const candidate = { ...node, providerBinding: { ...node.providerBinding!, modelId, operationId: capability.operationId! } };
        validateVideoStudioNodeProvider(candidate, providerForNode(catalog, candidate));
        return { id: `tool_${index}`, modelId, capabilityId: node.capabilityId };
      });
      const controller = await createAutonomousController({ ...input.controller, evaluateImages: input.evaluateImages, outputDirectory: dependencies.outputDirectory,
        providers: dependencies.providerStore, secrets: dependencies.secrets, fetchImpl: dependencies.fetchImpl });
      return { tools, controller };
    },
    async execute(input, tool, prompt, signal) {
      signal.throwIfAborted();
      const project = structuredClone(input.project); const node = nodeFromProject(project, input.nodeId);
      const catalog = await dependencies.providerStore.load();
      const model = catalog.models.find(item => item.connectionId === node.providerBinding!.connectionId && item.remoteId === tool.modelId);
      const capability = model?.capabilities.find(item => item.id === node.capabilityId && item.verified && item.status !== "rejected");
      if (!capability?.operationId) throw new Error("工具能力已撤销。");
      node.params = { ...node.params, prompt };
      node.providerBinding = { ...node.providerBinding!, modelId: tool.modelId, operationId: capability.operationId };
      await readyCapacity();
      let job = await execution.submitNode(project, node.id);
      while (["queued", "running", "retrying"].includes(job.status) && job.remoteTaskId && !signal.aborted) {
        const delay = Math.max(1000, (job.nextPollAt ? Date.parse(job.nextPollAt) - Date.now() : 0), dependencies.pollIntervalMs ?? 10000);
        await new Promise<void>(resolve => {
          const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
          const timer = setTimeout(finish, Math.min(delay, 60000)); signal.addEventListener("abort", finish, { once: true });
          if (signal.aborted) finish();
        });
        if (signal.aborted) break;
        job = await scheduler.directQuery(()=>poll(job.id, signal));
      }
      return job; // Never use resume to resubmit an unknown or failed generation.
    }
  });
  async function assertProjectDeletable(projectId: string) {
    safeId(projectId);
    await Promise.all([workflow.ready(), autonomy.ready()]);
    if (!dependencies.jobs.list || !dependencies.jobs.removeProject) throw new Error("当前任务存储不支持安全删除。");
    const jobs = (await dependencies.jobs.list()).filter(job => job.projectId === projectId);
    const unresolvedJobs = jobs.filter(job => pendingByJob.has(job.id) || isUnsettledJob(job));
    if (unresolvedJobs.length) throw new ProjectDeletionError(`项目仍有 ${unresolvedJobs.length} 条未结束或结果未知的任务，暂时无法删除。请先处理任务记录。`);
    if (workflow.isProjectActive(projectId) || workflow.hasUnresolvedProject(projectId) || autonomy.isProjectBusy(projectId)
      || [...pendingNodes].some(key => JSON.parse(key)[0] === projectId)) throw new ProjectDeletionError("项目仍有工作流正在执行或等待核对，暂时无法删除。");
  }
  return { ...execution, analyzeShot, draftShotContinuation,
    assertProjectDeletable,
    async otherProjectReferences(projectId) {
      if (!dependencies.jobs.list) throw new Error("当前任务存储不支持日志列表。");
      const references: string[] = [];
      JSON.stringify((await dependencies.jobs.list()).filter(job => job.projectId !== projectId), (_key, value) => { if (typeof value === "string") references.push(value); return value; });
      return [...references, ...await workflow.otherProjectReferences(projectId), ...await autonomy.otherProjectReferences(projectId)];
    },
    async deleteProjectHistory(projectId) {
      await assertProjectDeletable(projectId);
      await workflow.deleteProjectHistory(projectId);
      await autonomy.deleteProjectHistory(projectId);
      await dependencies.jobs.removeProject!(projectId);
      for (const key of latestNodeJobs.keys()) if (JSON.parse(key)[0] === projectId) latestNodeJobs.delete(key);
    },
 async getShotContinuationContext(input) { return getShotContinuationContext(input); },
    async startAutonomousNode(_input) { throw Error('NODE_AGENT_TASK_LEGACY_ENTRY_RETIRED'); },
    getAutonomousNode: autonomy.get, listAutonomousNodes: autonomy.list, stopAutonomousNode: autonomy.stop,
    subscribeWorkflow: workflow.subscribeWorkflow, async startWorkflow(input) {
      await autonomy.ready();
      if (autonomy.isProjectBusy(input.project.id)) throw new Error("项目有自主 Agent 正在运行或等待结果核对。");
      await readyCapacity();
      if ([...pendingNodes].some(key => JSON.parse(key)[0] === input.project.id)) throw Error("该项目仍有正在提交的节点任务。");
      return workflow.startWorkflow(input);
    }, getWorkflow: workflow.getWorkflow, stopWorkflow: workflow.stopWorkflow,
    async getWorkflowPerformance(input) {
      const query = workflowPerformanceInput(input);
      const { projectId } = query;
      try {
        if (await dependencies.canReadWorkflowPerformance?.(projectId) !== true) throw new Error();
        const report = await workflow.getWorkflowPerformance(query);
        if (shared && dependencies.workflowConnectionIds) {
          const bound = await dependencies.workflowConnectionIds(projectId);
          const ids = [...new Set(bound)].filter(id => safeSharedConnection(id)
            && (!query.connectionId || query.connectionId === id)).slice(0, 128);
          report.shared = ids.length ? shared.snapshot(ids).map(row => ({
            ...row, queryLimit: Math.min(4, queryLimit)
          })) : [];
        }
        return publicWorkflowPerformance(projectId, report);
      } catch { throw new Error("工作流统计不可用。"); }
    },
    async controlWorkflow(input) {
      if (!isWorkflowQueueCommand(input)) throw new Error("无效的队列控制参数。");
      const command = { ...input };
      const run = await workflow.getWorkflow(command.runId);
      if (!run || run.id !== command.runId || run.projectId !== command.projectId || run.project.id !== command.projectId
        || run.baseRevision !== command.baseRevision || (run.sequence ?? 0) !== command.sequence) {
        throw new Error("请刷新并核对项目与流程版本。");
      }
      return workflow.controlWorkflow(command);
    },
    checkOriginalVideo:createOriginalVideoCheck({
      async getJob(id){
        await (restoring??workflow.ready());
        const job=await execution.getJob(id);
        if(job&&(workflow.isProjectActive(job.projectId)||pendingNodes.has(JSON.stringify([job.projectId,job.nodeId]))))
          throw Error('请从运行中的队列查看。');
        return job;
      },
      pollJob:id=>scheduler.directPoll(id,()=>execution.pollJob(id))
    }),
    async recoverLibTVJob(id,project,nodeId) {
      await (restoring??workflow.ready());
      return scheduler.directQuery(()=>execution.recoverLibTVJob(id,project,nodeId));
    },
    async pollJob(id) { await (restoring??workflow.ready()); return scheduler.directPoll(id,()=>execution.pollJob(id)); },
    async cancelJob(id) { await (restoring??workflow.ready()); return execution.cancelJob(id); },
    async submitNode(project, nodeId, acknowledgedUnknownJobId, background) {
      await autonomy.ready();
      if (autonomy.isProjectBusy(project.id)) throw new Error("项目有自主 Agent 正在运行或等待结果核对。");
      await readyCapacity();
      await refreshHolds();
      if (workflow.isProjectActive(project.id)) return Promise.reject(new Error("整图执行期间不能另行提交该项目的节点。"));
      if (workflow.hasUnresolvedProject(project.id)) throw new Error("该项目存在未结束或结果未知的流程任务，请先查询原任务，不要重复提交。");
      return execution.submitNode(project, nodeId, acknowledgedUnknownJobId, background);
    },
    async resumeNode(id, project, nodeId) {
      await autonomy.ready();
      if (autonomy.isProjectBusy(project.id)) throw new Error("自主 Agent 任务请先停止并核对原任务；不能另行重提。");
      await workflow.ready();
      if (workflow.isProjectActive(project.id)) return Promise.reject(new Error("整图执行期间请通过流程面板查看任务。"));
      if (workflow.hasUnresolvedProject(project.id) && !(await dependencies.jobs.load(safeId(id)))?.remoteTaskId) throw new Error("恢复流程中没有可查询的远程任务 ID，禁止自动重新提交，请先核对供应商记录。");
      await readyCapacity();
      const job=await requiredJob(dependencies.jobs,safeId(id));
      if(job.projectId!==project.id||job.nodeId!==nodeId)throw Error("Video Studio job does not match the requested project node.");
      if(job.status==='retrying'&&!job.remoteTaskId)
        return scheduler.directSubmit(project.id,nodeId,job.connectionId,()=>execution.resumeNode(id,project,nodeId),job);
      return scheduler.directQuery(()=>execution.resumeNode(id,project,nodeId));
    }
  };
}
