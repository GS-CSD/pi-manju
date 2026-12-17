import { deliverSceneMovie, publishedSceneMovie } from './sceneMovieDelivery';
import { createHash, randomUUID } from 'node:crypto';
import { createNodeAgentTaskRuntime, nodeAgentTaskSafeError, nodeAgentTaskSchema, nodeAgentTaskStartSchema } from '../execution/nodeAgentTaskRuntime';
import type { NodeAgentTaskContext } from '../execution/nodeAgentTaskTypes';
import { z } from 'zod';
import { sceneBoardInput, applyProjectPatch, createVideoStudioCapabilityRegistry, fullBlenderSceneSchema, sceneReviewCanonical, sceneReviewContextKey, sceneReviewPlanKey, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { PiToolDescriptor } from '../../agent/tools/systemTools';
import type { FullSceneJob, FullSceneMovieJob, FullSceneRenderSettings, FullSceneTarget } from './fullSceneTypes';
import type { FullSceneAutomationLookup, FullSceneAutomationOptions, FullSceneAutomationStart, FullSceneAutomationTask } from './fullSceneAutomationTypes';
import { validateFullSceneProposalReply } from './fullSceneProposal';
import { blankSceneNode, fullSceneCreationContract, fullSceneCreationGoal, parseInitialSceneProgram } from './fullSceneCreation';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/).refine(s => s !== '.' && s !== '..');
const uuid = z.string().uuid();
const renderConstraints = z.object({engine:z.enum(['BLENDER_EEVEE','BLENDER_EEVEE_NEXT','CYCLES']),samples:z.number().int().min(1).max(4096),device:z.enum(['CPU','GPU']).optional()}).strict().refine(value=>value.engine!=='CYCLES'||value.device!==undefined,{path:['device'],message:'Cycles requires an explicitly authorized device'});
const normalizedEngine = (engine: string) => engine === 'BLENDER_EEVEE_NEXT' ? 'BLENDER_EEVEE' : engine;
function satisfiesSettings(settings: FullSceneRenderSettings, constraints: {engine:string;samples:number;device?:string}) {
  return normalizedEngine(settings.engine) === normalizedEngine(constraints.engine) && Number.isSafeInteger(settings.samples) && settings.samples! >= constraints.samples && (constraints.device === undefined || settings.device === constraints.device);
}
const referenceSchema=z.object({
  assetIds:z.array(id).min(1).max(27),
  images:z.array(z.string().max(420000).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/)).min(1).max(3)
}).strict();
const startBase = nodeAgentTaskStartSchema.extend({ storyboardImages:referenceSchema.optional(), publishToCanvas:z.literal(true).optional(), confirmedExecution: z.literal(true), confirmedImageInput: z.literal(true), confirmedAutoApply: z.literal(true) });
const existingStart = startBase.extend({ creationMode: z.literal('existing').optional(), planHash: z.string().regex(/^[a-f0-9]{64}$/) });
const startSchema = z.union([
  startBase.extend({ creationMode: z.literal('blank'), settingsMode: z.literal('agent') }).strict(),
  existingStart.extend({ settingsMode: z.literal('agent'), renderConstraints: renderConstraints.optional() }).strict(),
  existingStart.extend({ settingsMode: z.literal('explicit').optional(), renderConstraints }).strict()
]);
const phase = z.enum(['creating','rendering','repairing','reviewing','exporting','finished']);
const taskSchema = nodeAgentTaskSchema.extend({ kind: z.literal('blender'), phase, history: z.array(nodeAgentTaskSchema.shape.history.element.extend({ phase })).max(64), creationMode: z.enum(['blank','existing']).optional(), programCreated: z.boolean().optional(), renderConstraints: renderConstraints.optional(), settingsMode: z.enum(['agent','explicit']).optional(), outputAssetId:id.optional(), outputNodeId:id.optional(), lastRun: z.unknown().optional() }).strict();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const fingerprint = (project: VideoProject) => hash(sceneReviewCanonical(project));
const planOf = (project: VideoProject, nodeId: string) => {
  const node = project.graph.nodes.find(n => n.id === nodeId);
  if (node?.capabilityId !== 'model.generate') throw Error('FULL_SCENE_AUTOMATION_STALE');
  return fullBlenderSceneSchema.parse(node.params.modelingPlan);
};
const planHash = (project: VideoProject, nodeId: string) => hash(sceneReviewPlanKey(planOf(project, nodeId)));
function fail(suffix: string): never { throw Error(`FULL_SCENE_AUTOMATION_${suffix}`); }
const safeError = (error: unknown) => nodeAgentTaskSafeError(error, 'FULL_SCENE_AUTOMATION_');
const repairable = new Set(['SyntaxError','IndentationError','TabError','NameError','UnboundLocalError','TypeError','KeyError','AttributeError','IndexError','ValueError','ZeroDivisionError']);

const legacyMix = /['"]CompositorNodeMixRGB['"]/;
const mixHint = "Blender 5.2 的合成器已移除 CompositorNodeMixRGB。请将使用它的节点改为 ShaderNodeMix，设置 data_type='RGBA'，使用已启用的 Factor、A、B 和 Result 插槽，保留原有混合模式、连线、颜色和关键帧。";
function isSourceFailure(r: Runtime, job: FullSceneJob) {
  const diagnostic = job.diagnostic;
  if (!diagnostic || !['FULL_SCENE_FAILED','FULL_SCENE_PROCESS_FAILED'].includes(job.error ?? '')) return false;
  if (repairable.has(diagnostic.exception)) return true;
  // RuntimeError also covers hardware and sandbox faults. Only admit this
  // known build-time API incompatibility against the validated source revision.
  if (diagnostic.stage !== 'build' || diagnostic.exception !== 'RuntimeError' || !diagnostic.line) return false;
  const line=planOf(r.stored.project,r.task.nodeId).script.split(/\r?\n/)[diagnostic.line-1];
  return !!line && legacyMix.test(line);
}

const labels: Record<string, string> = {
  studio_scene_inspect: '读取本任务目标、当前节点、完整源码或空白创作契约、brief、版本及可信渲染基线',
  studio_scene_create_program: '仅空白创作任务首次写入完整v2 Blender程序；沿原节点CAS保存，不替用户创作艺术源码、不消耗修复次数',
  studio_scene_configure: '仅Agent设置模式且首次执行预留前，按实际源码选择渲染验收约束；不改权限或宿主预算',
  studio_scene_edit_source: '按当前源码唯一精确匹配修改，保留输出与原项目',
  studio_scene_apply_draft: '严格校验并应用本节点受信草案',
  studio_scene_execute: '提交当前源码的原隔离Blender执行（不重复提交）',
  studio_scene_wait: '在本工具内等待当前渲染或电影的真实终态、用户停止或既有任务期限，不提交新任务或反复回模型轮询',
  studio_scene_capture: '发送当前成功渲染的三张实际图像供模型复核',
  studio_scene_accept: '明确接受当前已发送三帧的抽样视觉，不代表全片验收',
  studio_scene_export: '将当前已接受工程交原电影导出服务',
  studio_scene_complete: '仅真实MP4成功后完成交付'
};
const empty = z.object({}).strict();
const schemas: Record<string, z.AnyZodObject> = {
  studio_scene_inspect: empty,
  studio_scene_create_program: z.object({ programJson: z.string().min(2).max(256_000) }).strict(),
  studio_scene_configure: z.object({ renderConstraintsJson: z.string().min(2).max(2000) }).strict(),
  studio_scene_edit_source: z.object({ planHash: z.string().regex(/^[a-f0-9]{64}$/), editsJson: z.string().max(512_000) }).strict(),
  studio_scene_apply_draft: z.object({ proposalJson: z.string().min(2).max(256_000) }).strict(),
  studio_scene_execute: empty, studio_scene_wait: empty, studio_scene_capture: empty,
  studio_scene_accept: z.object({ note: z.string().trim().min(1).max(1000) }).strict(),
  studio_scene_export: empty, studio_scene_complete: empty
};
export const fullSceneAutomationTools: PiToolDescriptor[] = Object.entries(labels).map(([name,label]) => ({ name, label, policy: 'read', availability: 'ready', parameters: { type: 'object', properties: Object.fromEntries(Object.keys(schemas[name].shape).map(key => [key, { type: 'string' }])), required: Object.keys(schemas[name].shape), additionalProperties: false } }));
const requestRoot = '如有分镜图片，必须用图片对照 inspect 返回的 storyboard 指引，逐镜匹配 SHOT 编号，以图中主体、结构、颜色和比例建模，不可忽略图片。在已授权的唯一建模节点内完成完整创作与交付，全程保持同一个原生Agent会话。先studio_scene_inspect读取实际目标、节点、brief及creationMode。blank任务是空白创作：没有宿主艺术种子，不先另开会话生成草案；由你从零设计并编写完整Blender Python，把几何、材质节点、灯光、大气、真实动作及连续相机全部落实到程序。跨尺度运镜需核查近远裁剪、地表接缝与道路碰撞，按景别分配细节。需要柔光时先检查合成节点输入，支持 Type 插口的 Blender 版本用该插口选择 Fog Glow，旧版才设置 glare_type，避免误留默认星芒。按creationContract的输出和时长要求，用studio_scene_create_program的programJson提交完整version:2、kind:blender-program计划，首稿不算修复。未提交首稿不得configure或execute；首稿只能创建一次，随后用原编辑工具修订。existing任务才是继续当前已有源码。不要把新创作缩成补几个基础形体。局部修订用studio_scene_edit_source，editsJson为[{oldText,newText}]，每项必须唯一匹配；完整草案仅studio_scene_apply_draft，sourceRequest必须逐字等于本请求。不得更改brief、其他参数、输出规格、授权或宿主预算。inspect返回settingsMode、可信baseline与可决策范围；agent模式必须先读取完整实际源码与已有基线，再用studio_scene_configure的renderConstraintsJson选择engine/samples/device验收约束（Cycles必须明确CPU或GPU），不得臆造默认采样值或暗降已有基线质量。configure只记录约束、不改宿主渲染参数；如源码不满足须用原修复工具修改源码。仅首次execute预留前允许configure；显式模式保持原约束，不换引擎设备或降低采样。未配置不能execute，SETTINGS_REQUIRED时先configure；执行后约束锁定。studio_scene_execute提交，studio_scene_wait等待；仅明确源码异常可修复，基础设施/超时/权限错误停止。成功后studio_scene_capture读取真实三图，必须等图像工具结果反馈到下一模型轮再评价，不得同批次capture和accept。若需修正先改再执行再取图；无待修视觉问题才studio_scene_accept。三帧仅抽样非全片验收。studio_scene_export导出并wait，真实MP4成功才studio_scene_complete。最终文本不能代替工具完成。模型请求上限为工具上限加一，真实请求开始前由宿主持久预留；工具次数/修复次数/总耗时有界，不承诺金额封顶。';

type SceneState = { deliveryReady?: boolean; programCreated: boolean; inspected?: boolean; configured?: boolean; run?: FullSceneJob; movie?: FullSceneMovieJob; captured?: string; captureRound?: number; accepted?: string; baseline?: FullSceneRenderSettings; executed: Set<string> };
type SceneTask = FullSceneAutomationTask & { kind: 'blender' };
type Runtime = NodeAgentTaskContext<FullSceneAutomationStart, SceneTask, SceneState>;
export function createFullSceneAutomation(options: FullSceneAutomationOptions) {
  const core = options.sharedRuntime ?? createNodeAgentTaskRuntime(options);
  const current = (r: Runtime, signal?: AbortSignal) => r.current(signal);
  const live = (r: Runtime, signal?: AbortSignal) => r.live(signal);
  const event = (r: Runtime, code: string, phase = r.task.phase) => r.event(code, phase);
  const stopEffects = (r: Runtime) => r.stopEffects();
  const target = (r: Runtime): FullSceneTarget => {
    if (!r.state.run) return fail('NO_RUN');
    return { projectId: r.task.projectId, nodeId: r.task.nodeId, runId: r.state.run.id };
  };
  function checkJob(r: Runtime, job: FullSceneJob) {
    if (job.projectId !== r.task.projectId || job.nodeId !== r.task.nodeId || job.baseRevision !== r.task.currentRevision || job.planHash !== planHash(r.stored.project, r.task.nodeId) || job.contextKey !== sceneReviewContextKey(r.stored.project, r.task.nodeId)) fail('STALE');
  }
  function checkMovie(r: Runtime, movie: FullSceneMovieJob) {
    const t = target(r); if (movie.projectId !== t.projectId || movie.nodeId !== t.nodeId || movie.runId !== t.runId) fail('STALE');
  }
  function rememberMovie(r: Runtime, movie: FullSceneMovieJob) {
    checkMovie(r,movie); r.state.movie = movie;
    if (r.task.lastRun) {
      const { error: _error, ...safe } = movie;
      r.task.lastRun.movie = { ...safe, ...(movie.error ? { error: safeError(Error(movie.error)) } : {}) };
    }
  }
  function remember(r: Runtime, job: FullSceneJob) {
    checkJob(r, job); if (r.state.run && r.state.run.id !== job.id) fail('STALE'); r.state.run = job;
    // Never persist arbitrary stderr, review text, model URLs or raw exceptions.
    const { review: _review, error: _error, ...rest } = job;
    r.task.lastRun = { ...rest, ...(job.error ? { error: safeError(Error(job.error)) } : {}) };
    if (job.status === 'succeeded') {
      const settings = job.renderSettings; if (!settings) fail('RENDER_SETTINGS_CHANGED');
      if (!r.task.renderConstraints || !satisfiesSettings(settings,r.task.renderConstraints)) fail('RENDER_SETTINGS_CHANGED');
      if (r.state.baseline && (normalizedEngine(r.state.baseline.engine) !== normalizedEngine(settings.engine) || r.state.baseline.device !== settings.device || r.state.baseline.samples !== undefined && (settings.samples === undefined || settings.samples < r.state.baseline.samples) || r.state.baseline.width !== settings.width || r.state.baseline.height !== settings.height)) fail('RENDER_SETTINGS_CHANGED');
      if (!r.state.baseline || (settings.samples ?? 0) > (r.state.baseline.samples ?? 0)) r.state.baseline = structuredClone(settings);
    }
    if (job.status === 'cancelled') fail('SCENE_CANCELLED');
    if (job.status === 'failed' && !isSourceFailure(r,job)) fail('EXECUTION_STOPPED');
  }
  function metadata(r: Runtime) {
    const job = r.state.run;
    return job && { id: job.id, status: job.status, baseRevision: job.baseRevision, planHash: job.planHash, ...(job.diagnostic && isSourceFailure(r,job) ? { ...(job.diagnostic.exception==='RuntimeError'?{compatibility:mixHint}:{}), diagnostic: { stage: job.diagnostic.stage, exception: job.diagnostic.exception, ...(Number.isSafeInteger(job.diagnostic.line) && job.diagnostic.line! > 0 && job.diagnostic.line! <= 96000 ? { line: job.diagnostic.line } : {}) } } : {}), renderSettings: job.renderSettings, files: job.files, movie: r.state.movie && { status: r.state.movie.status, video: r.state.movie.video, evidence: r.state.movie.evidence } };
  }
  async function apply(r: Runtime, proposal: Parameters<typeof applyProjectPatch>[1], signal: AbortSignal, initial = false) {
    await current(r, signal);
    if (r.state.run?.status === 'running' || r.state.movie) fail('EXECUTION_ACTIVE');
    if (!initial && r.task.repairs >= r.task.policy.maxRepairs) fail('REPAIR_BUDGET');
    const proposedProject = applyProjectPatch(r.stored.project, proposal, createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: randomUUID(), now: new Date().toISOString() }).project;
    if (r.state.executed.has(hash(planOf(proposedProject,r.task.nodeId).script))) fail('DUPLICATE_EXECUTION');
    if (!initial) r.task.repairs++;
    await event(r, initial ? 'FULL_SCENE_AUTOMATION_PROGRAM_RESERVED' : 'FULL_SCENE_AUTOMATION_REPAIR_RESERVED', initial ? 'creating' : 'repairing');
    const stored = await current(r, signal);
    const patched = applyProjectPatch(stored.project, proposal, createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: randomUUID(), now: new Date().toISOString() }).project;
    live(r, signal);
    const saved = await options.saveProject({ project: patched, expectedVersion: stored.version });
    // A successful CAS is an accepted effect, even if cancellation won the race
    // against its reply. Record its exact committed facts before checking liveness.
    if (saved.project.id !== stored.project.id || fingerprint(saved.project) !== fingerprint(patched)) fail('STALE');
    r.updateStored(saved);
    r.state.programCreated = true; r.task.programCreated = true;
    r.state.run = undefined; r.state.movie = undefined; r.state.captured = undefined; r.state.captureRound = undefined; r.state.accepted = undefined; delete r.task.lastRun;
    await event(r, initial ? 'FULL_SCENE_AUTOMATION_PROGRAM_CREATED' : 'FULL_SCENE_AUTOMATION_REPAIR_APPLIED');
    await current(r, signal);
    return { currentRevision: r.task.currentRevision, planHash: planHash(saved.project, r.task.nodeId) };
  }
  async function waitTick(r: Runtime, signal: AbortSignal) {
    await new Promise<void>((resolveTick, reject) => {
      const done = () => { clearTimeout(timer); r.controller.signal.removeEventListener('abort', abort); signal.removeEventListener('abort', abort); };
      const abort = () => { done(); reject(Error('FULL_SCENE_AUTOMATION_CANCELLED')); };
      const timer = setTimeout(() => { done(); resolveTick(); }, 50);
      r.controller.signal.addEventListener('abort', abort, { once: true }); signal.addEventListener('abort', abort, { once: true });
      if (r.controller.signal.aborted || signal.aborted) abort();
    });
  }
  async function execute(r: Runtime, name: string, raw: Record<string,string>, signal: AbortSignal, context: {modelRound:number}): Promise<unknown> {
    if(r.state.deliveryReady) return {status:'completed',message:'视频已验证，请结束本轮并返回摘要。'};
    const args = schemas[name].parse(raw) as Record<string,string>;
    await current(r, signal);
      const project = r.stored.project, nodeId = r.task.nodeId, currentHash = r.state.programCreated ? planHash(project, nodeId) : undefined;
      if (!r.state.programCreated && !['studio_scene_inspect','studio_scene_create_program'].includes(name)) fail('PROGRAM_REQUIRED');
      let result: unknown;
      switch (name) {
        case 'studio_scene_inspect': {
          r.state.inspected = true;
          result = { storyboard:sceneBoardInput(project,nodeId)?.text, ...(r.state.programCreated && legacyMix.test(planOf(project,nodeId).script)?{compatibility:mixHint}:{}), creationMode:r.task.creationMode ?? 'existing', programCreated:r.state.programCreated, ...(!r.state.programCreated ? {goal:fullSceneCreationGoal(project,nodeId),creationContract:fullSceneCreationContract(project,nodeId)} : {}), settingsMode:r.task.settingsMode ?? 'explicit', renderConstraints:r.task.renderConstraints, baseline:r.state.baseline, settingsDecision:{ canConfigure:r.state.programCreated && r.task.settingsMode === 'agent' && r.state.executed.size === 0, engines:['BLENDER_EEVEE','BLENDER_EEVEE_NEXT','CYCLES'], samples:{min:1,max:4096}, devices:['CPU','GPU'], cyclesRequiresDevice:true, source:'根据本节点完整实际源码与可信baseline选择；不改授权、预算或宿主渲染参数，不得降低已有基线质量。' }, budget:{...r.task.policy,modelCalls:r.task.modelCalls,toolCalls:r.task.toolCalls,repairs:r.task.repairs}, node: project.graph.nodes.find(n => n.id === nodeId), brief: project.brief, baseRevision: project.headRevision, planHash: currentHash, sourceRequest: requestRoot }; break;
        }
        case 'studio_scene_create_program': {
          if (r.task.creationMode !== 'blank') fail('CREATION_NOT_AUTHORIZED');
          if (r.state.programCreated) fail('PROGRAM_ALREADY_CREATED');
          if (!r.state.inspected) fail('INSPECT_REQUIRED');
          const plan = parseInitialSceneProgram(project,nodeId,args.programJson);
          const node = blankSceneNode(project,nodeId);
          result = await apply(r, { baseRevision:project.headRevision, summary:'Agent 从空白创作完整 Blender 场景程序', operations:[{type:'setNodeParams',nodeId,params:{...node.params,modelingPlan:JSON.parse(JSON.stringify(plan))}}] }, signal, true);
          break;
        }
        case 'studio_scene_configure': {
          if (r.task.settingsMode !== 'agent') fail('SETTINGS_FIXED');
          if (r.state.executed.size > 0) fail('SETTINGS_LOCKED');
          if (!r.state.inspected) fail('INSPECT_REQUIRED');
          const selected = renderConstraints.parse(JSON.parse(args.renderConstraintsJson));
          const baseline = r.state.baseline;
          if (baseline && (normalizedEngine(baseline.engine) !== normalizedEngine(selected.engine) || selected.device !== undefined && baseline.device !== selected.device || baseline.samples !== undefined && selected.samples < baseline.samples)) fail('SETTINGS_BASELINE_REQUIRED');
          r.task.renderConstraints = selected; r.state.configured = true;
          await event(r,'FULL_SCENE_AUTOMATION_SETTINGS_SELECTED');
          result = { renderConstraints:r.task.renderConstraints, settingsMode:r.task.settingsMode, scope:'仅记录验收约束；未修改源码、宿主渲染参数、授权或预算。' }; break;
        }
        case 'studio_scene_edit_source': {
          if (args.planHash !== currentHash) fail('STALE');
          const edits = z.array(z.object({ oldText: z.string().min(1).max(96_000), newText: z.string().max(96_000) }).strict()).min(1).max(32).parse(JSON.parse(args.editsJson));
          const plan = planOf(project,nodeId); const spans = edits.map(edit => { const start = plan.script.indexOf(edit.oldText); if (start < 0 || plan.script.indexOf(edit.oldText,start + 1) >= 0) fail('EDIT_NOT_UNIQUE'); return { ...edit, start, end: start + edit.oldText.length }; }).sort((a,b) => a.start-b.start);
          if (spans.some((span,i) => i > 0 && span.start < spans[i-1].end)) fail('EDIT_OVERLAP');
          let script = plan.script; for (const span of [...spans].reverse()) script = script.slice(0,span.start)+span.newText+script.slice(span.end);
          const node = project.graph.nodes.find(n=>n.id===nodeId)!;
          const nextPlan = fullBlenderSceneSchema.parse({ ...plan, script });
          if (sceneReviewCanonical(nextPlan) === sceneReviewCanonical(plan)) fail('NO_CHANGE');
          // The host constructs this single-node patch; no model-supplied operation or brief is trusted here.
          result = await apply(r, { baseRevision: project.headRevision, summary: '修复当前完整 Blender 场景源码', operations: [{ type: 'setNodeParams', nodeId, params: { ...node.params, modelingPlan: JSON.parse(JSON.stringify(nextPlan)) } }] }, signal); break;
        }
        case 'studio_scene_apply_draft': {
          const validated = validateFullSceneProposalReply(project, { nodeId, baseRevision: project.headRevision, contextKey: sceneReviewContextKey(project,nodeId), request: requestRoot, text: args.proposalJson });
          if (validated.kind !== 'proposal') fail('INVALID_PROPOSAL');
          result = await apply(r,validated.proposal,signal); break;
        }
        case 'studio_scene_execute': {
          if (!r.task.renderConstraints || r.task.settingsMode === 'agent' && !r.state.configured) fail('SETTINGS_REQUIRED');
          const sourceHash = hash(planOf(project,nodeId).script);
          if (r.state.executed.has(sourceHash)) fail('DUPLICATE_EXECUTION');
          if (r.state.movie || r.state.run?.status === 'running') fail('EXECUTION_ACTIVE');
          r.state.executed.add(sourceHash); r.state.captured = undefined; r.state.captureRound = undefined; r.state.accepted = undefined;
          await event(r,'FULL_SCENE_AUTOMATION_EXECUTION_RESERVED','rendering'); await current(r,signal);
          const job = await options.scenes.start({ projectId: project.id, nodeId, baseRevision: project.headRevision, planHash: currentHash!, confirmedExecution: true });
          // Capture identity before cancellation checks so late submissions can still be cancelled.
          r.state.run = job;
          try { await current(r,signal); remember(r,job); } catch (e) { await stopEffects(r); throw e; }
          result = metadata(r); break;
        }
        case 'studio_scene_wait': {
          do {
            await current(r,signal);
            if (r.state.movie) { const movie = await options.scenes.getMovie(target(r)); await current(r,signal); if (!movie) fail('MOVIE_MISSING'); if (movie.status !== 'running' && options.scenes.isBusy?.()) { await waitTick(r,signal); continue; } rememberMovie(r,movie); if (movie.status === 'failed' || movie.status === 'cancelled') fail('MOVIE_FAILED'); if (movie.status !== 'running' && !options.scenes.isBusy?.()) break; }
            else { const job = await options.scenes.get(target(r)); await current(r,signal); if (!job) fail('RUN_MISSING'); if (job.status !== 'running' && options.scenes.isBusy?.()) { await waitTick(r,signal); continue; } remember(r,job); if (job.status !== 'running' && !options.scenes.isBusy?.()) break; }
            await waitTick(r,signal);
          } while (Date.now()<r.deadline);
          live(r,signal);
          result = metadata(r); break;
        }
        case 'studio_scene_capture': {
          if (r.state.run?.status !== 'succeeded' || r.state.movie) fail('NOT_RENDERED');
          await event(r,'FULL_SCENE_AUTOMATION_CAPTURE','reviewing');
          const expectedRun = r.state.run.id;
          const captured = await options.scenes.capture(target(r)); await current(r,signal); remember(r,captured.job);
          if (captured.job.status !== 'succeeded' || captured.job.id !== expectedRun || captured.imageDataUrls.length !== 3 || captured.imageDataUrls.some(image => typeof image !== 'string' || image.length > 500_000 || !/^data:image\/(jpeg|png);base64,/.test(image))) fail('INVALID_IMAGES');
          r.state.captured = `${r.state.run.id}/${r.task.currentRevision}`; r.state.captureRound = context.modelRound;
          result = { data: metadata(r), imageDataUrls: captured.imageDataUrls }; break;
        }
        case 'studio_scene_accept': {
          if (!r.state.run || r.state.run.status !== 'succeeded' || r.state.captured !== `${r.state.run.id}/${r.task.currentRevision}`) fail('NOT_REVIEWED');
          if (r.state.captureRound === undefined || context.modelRound <= r.state.captureRound) fail('REVIEW_ROUND_REQUIRED');
          r.state.accepted = r.state.captured; await event(r,'FULL_SCENE_AUTOMATION_KEYFRAMES_ACCEPTED','reviewing'); result = { accepted: true, scope: '仅三张实际关键帧抽样视觉，非全片独立视觉验收或音频验收' }; break;
        }
        case 'studio_scene_export': {
          if (!r.state.run || !r.state.accepted || r.state.accepted !== `${r.state.run.id}/${r.task.currentRevision}` || r.state.movie) fail('NOT_ACCEPTED');
          await event(r,'FULL_SCENE_AUTOMATION_MOVIE_RESERVED','exporting'); await current(r,signal);
          const movie = await options.scenes.startMovie({ ...target(r), confirmedExecution: true }); r.state.movie = movie;
          try { await current(r,signal); rememberMovie(r,movie); } catch(e) { await stopEffects(r); throw e; }
          if (movie.status === 'failed' || movie.status === 'cancelled') fail('MOVIE_FAILED');
          result = metadata(r); break;
        }
        case 'studio_scene_complete': {
          if (!r.state.movie || !r.state.accepted) fail('NO_MOVIE');
          const movie = await options.scenes.getMovie(target(r)); await current(r,signal);
          if (!movie) fail('MOVIE_MISSING'); rememberMovie(r,movie);
          if (movie.status !== 'succeeded' || !movie.video) fail('NO_MOVIE');
          // A native tool result still needs its bounded final model turn.
          // Keep that turn on the original route, with further scene effects closed.
          if (r.input.publishToCanvas) r.state.deliveryReady=true;
          else r.task.status = 'completed';
          r.task.message = '真实 MP4 已导出；关键帧抽样复核不等于全片独立视觉验收或音频完成。';
          await event(r,'FULL_SCENE_AUTOMATION_COMPLETED','finished'); return { status: 'completed', video: movie.video, scope: r.task.message };
        }
      }
      await current(r,signal); return result;
  }
  async function drainSceneEffects(r: Runtime) {
    // Original cancellation only aborts and records a receipt; process exit and
    // final manifest writes remain owned by FullSceneService.isBusy().
    while (options.scenes.isBusy?.()) await new Promise<void>(resolve=>setTimeout(resolve,25));
    if (!r.state.run) return;
    const t = target(r);
    let sceneVerified = false, movieVerified = false;
    try {
      const job = await options.scenes.get(t);
      if (job) {
        checkJob(r,job); if (job.id !== t.runId) fail('STALE');
        const {review:_review,error:_error,...safe} = job;
        r.state.run = job;
        r.task.lastRun = {...safe,...(job.error ? {error:safeError(Error(job.error))} : {})};
        sceneVerified = job.status === 'succeeded' && Boolean(job.renderSettings && r.task.renderConstraints && satisfiesSettings(job.renderSettings,r.task.renderConstraints));
      }
    } catch { /* Unreadable facts stay unknown; never invent a cancelled result. */ }
    try {
      const movie = await options.scenes.getMovie(t);
      if (movie) { rememberMovie(r,movie); movieVerified = movie.status === 'succeeded' && Boolean(movie.video); }
    } catch { /* Preserve the last verified receipt if the service cannot be read. */ }
    if (r.task.status === 'completed' && (!sceneVerified || !movieVerified)) {
      r.task.status = 'needs_attention'; r.task.phase = 'finished'; r.task.error = 'FULL_SCENE_AUTOMATION_EVIDENCE_CHANGED';
    }
  }
  core.register<FullSceneAutomationStart, SceneTask, SceneState>({
    kind: 'blender', errorPrefix: 'FULL_SCENE_AUTOMATION_',
    parseStart: raw => startSchema.parse(raw), taskSchema: taskSchema.transform(task => task as SceneTask), tools: fullSceneAutomationTools, request: requestRoot, fingerprint,
    validateCurrent(r) { if (r.state.programCreated) planOf(r.stored.project, r.task.nodeId); else blankSceneNode(r.stored.project, r.task.nodeId); },
    initialImages: r=>r.input.storyboardImages?.images,
    async prepare(input, stored) {
      const board=sceneBoardInput(stored.project,input.nodeId);
      if(board?.missing.length)fail('FRAMES_REQUIRED');
      const expected=board?.frames.map(frame=>frame.asset.id)??[];
      if (JSON.stringify(expected)!==JSON.stringify(input.storyboardImages?.assetIds??[]) ||
          (expected.length && input.storyboardImages?.images.length!==Math.ceil(expected.length/Math.ceil(expected.length/3))))
        fail('REFERENCE_CHANGED');
      if (input.creationMode === 'blank') {
        fullSceneCreationContract(stored.project,input.nodeId);
        return {state:{programCreated:false,executed:new Set<string>()},task:{creationMode:'blank',programCreated:false,settingsMode:'agent',phase:'creating'}};
      }
      if (planHash(stored.project,input.nodeId) !== input.planHash) fail('STALE');
      const existing = await options.scenes.get({projectId:input.projectId,nodeId:input.nodeId});
      // Old CPU-preview records may have host-overridden settings. They are not
      // evidence of the author's renderer and must never steer a new Agent plan.
      const settings = existing?.renderSettings;
      const originalSettingsRecorded = Boolean(settings?.inputBlendHash && settings.original?.['render.engine'] === settings.engine);
      const baseline = originalSettingsRecorded && existing?.status === 'succeeded' && existing.projectId === input.projectId && existing.nodeId === input.nodeId && existing.baseRevision === stored.project.headRevision && existing.planHash === input.planHash && existing.contextKey === sceneReviewContextKey(stored.project,input.nodeId) ? settings : undefined;
      return { state: { programCreated:true, executed: new Set<string>(), ...(baseline ? {baseline:structuredClone(baseline)} : {}) }, task: {creationMode:'existing',programCreated:true,renderConstraints: input.renderConstraints, settingsMode: input.settingsMode ?? 'explicit'} };
    },
    execute,
    async stopEffects(r) {
      if (!r.state.run) return;
      const t = target(r);
      await Promise.allSettled([Promise.resolve().then(()=>options.scenes.cancel(t)), Promise.resolve().then(()=>options.scenes.cancelMovie(t))]);
      await drainSceneEffects(r);
      await r.persist();
    },
    drainEffects:drainSceneEffects,
    deliveryReady: r => r.state.deliveryReady === true,
    async publish(r) {
      if (!r.input.publishToCanvas) return;
      const {run, movie, accepted}=r.state;
      if (!run || !movie || accepted!==`${run.id}/${r.task.currentRevision}`) return fail('NOT_ACCEPTED');
      const stored=await r.getProject(r.task.projectId);
      if (!stored || stored.version!==r.stored.version || fingerprint(stored.project)!==r.fingerprint) return fail('STALE');
      const delivery=deliverSceneMovie(stored.project,run,movie,r.task.id);
      if (r.controller.signal.aborted) return fail('CANCELLED');
      const saved=await r.saveProject({project:delivery.project,expectedVersion:stored.version});
      if (fingerprint(saved.project)!==fingerprint(delivery.project)) return fail('STALE');
      r.updateStored(saved);
      r.task.outputAssetId=delivery.outputAssetId;
      r.task.outputNodeId=delivery.outputNodeId;
      r.task.message='MP4 已回填画布，已复核三张关键帧。';
      await event(r,'FULL_SCENE_AUTOMATION_PUBLISHED','finished');
    },
    async recover(task) {
      // Journal data is only an identity hint; all evidence is read through the original service.
      const hint = z.object({ id: uuid, projectId: id, nodeId: id, baseRevision: z.string() }).safeParse(task.lastRun);
      const runId = hint.success && hint.data.projectId === task.projectId && hint.data.nodeId === task.nodeId && (task.outputAssetId || hint.data.baseRevision === task.currentRevision) ? hint.data.id : undefined;
      delete task.lastRun;
      if (runId) {
        try {
          const target = { projectId: task.projectId, nodeId: task.nodeId, runId };
          const job = await options.scenes.get(target);
          if (!job || job.id !== runId || job.projectId !== task.projectId || job.nodeId !== task.nodeId || job.baseRevision !== hint.data?.baseRevision) fail('STALE');
          const { review: _review, error: _error, ...safe } = job;
          task.lastRun = { ...safe, ...(job.error ? { error: safeError(Error(job.error)) } : {}) };
          const movie = await options.scenes.getMovie(target);
          if (movie) {
            if (movie.runId !== runId || movie.projectId !== task.projectId || movie.nodeId !== task.nodeId) fail('STALE');
            const {error:_movieError,...safeMovie} = movie;
            task.lastRun.movie = {...safeMovie,...(movie.error ? {error:safeError(Error(movie.error))} : {})};
          }
          if (task.outputAssetId || task.outputNodeId) {
            const stored=await options.getProject(task.projectId);
            const asset=stored && movie && publishedSceneMovie(stored.project,job,movie);
            if (!asset || asset.id!==task.outputAssetId || asset.provenance.nodeId!==task.outputNodeId ||
                asset.provenance.params?.taskId!==task.id) fail('STALE');
          }
          if (task.status === 'completed') {
            if (task.settingsMode === 'agent' && !task.renderConstraints) fail('SETTINGS_REQUIRED');
            if (task.renderConstraints && (!job.renderSettings || !satisfiesSettings(job.renderSettings,task.renderConstraints))) fail('RENDER_SETTINGS_CHANGED');
            if (job.status !== 'succeeded' || !movie || movie.status !== 'succeeded' || !movie.video || movie.runId !== runId || movie.projectId !== task.projectId || movie.nodeId !== task.nodeId) fail('NO_MOVIE');
          }
        } catch {
          delete task.lastRun;
          if (task.status === 'completed') { task.status = 'needs_attention'; task.phase = 'finished'; task.error = 'FULL_SCENE_AUTOMATION_EVIDENCE_CHANGED'; }
        }
      } else if (task.status === 'completed') { task.status = 'needs_attention'; task.phase = 'finished'; task.error = 'FULL_SCENE_AUTOMATION_EVIDENCE_CHANGED'; }
    }
  });
  return {
    isBusy: core.isBusy,
    async start(input: FullSceneAutomationStart) { return await core.start('blender',input) as FullSceneAutomationTask; },
    async get(input: FullSceneAutomationLookup) { const task = await core.get(input); return task?.kind === 'blender' ? task as FullSceneAutomationTask : undefined; },
    async cancel(input: FullSceneAutomationLookup & {nodeId:string;taskId:string}) {
      const task = await core.get(input);
      if (task && task.kind !== 'blender') fail('INVALID_TARGET');
      return await core.cancel(input) as FullSceneAutomationTask | undefined;
    }
  };
}
