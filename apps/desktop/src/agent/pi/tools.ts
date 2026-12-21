import {continuousPreview,pictureToken} from '@jarvis/runtime/videoStudio/browser';
import {matchCuts} from '../../canvas/editing/matchCuts';
import {planEditing} from "../../canvas/editing/planEditing";
import {PiToolValidationError} from "../tools/errors";
import {libtvTools} from '../../libtv/tools';
import { buildCodeMotionDraft } from '../../canvas/drafts/codeMotionDraft';
import { getScriptPlanningProgress } from "../../scriptPlanningProgress";
import { z } from "zod";
import { autonomousRequestSchema } from "../autonomous/autonomousNodeService";
import { buildStudioCanvasDraft } from "../../canvas/drafts/studioCanvasDraft";
import { buildWebSceneDraft } from "../../canvas/drafts/webSceneDraft";
import { parseStudioSceneJson } from '../../canvas/scene/studioSceneValidation';
import { listStudioSkills, getStudioSkill } from "../skills/studioSkills";
import { buildScriptWorkflow } from "../../scriptWorkflow";
import { readScriptPage, validateScriptAnalysis } from "../../scriptAnalysis";
import { buildDirectorProposal, directorMethods, createVideoStudioCapabilityRegistry, OPERATION_CONTRACTS, planCanvasWorkflow, resolveCanvasAgentInputs, supportsNodeCapability, WEB_SCENE_MAX_SCALE, WEB_SCENE_SHAPES, fullBlenderSceneSchema } from "@jarvis/runtime/videoStudio/browser";
import { createPiSystemToolRegistry, type PiToolHandler, type PiToolContext } from "../tools/systemTools";
import { createPiToolApprovals } from "../tools/approvals";
import { createPiWorkspaceTools, getPiWorkspaceStatus } from "../tools/workspaceTools";
import type { createProjectDatabase } from "../../projectDatabase";
import type { createVideoStudioService } from "../../videoStudioService";
import type { createVideoStudioExecutionService } from "../../videoStudioExecutionService";
import type { DiscoveredModel } from "@jarvis/runtime/videoStudio/providerHub";
import { groupAgentTools } from "../tools/agentToolCatalog";

export function createPiStudioTools(services: {
  projects: ReturnType<typeof createProjectDatabase>;
  providers: ReturnType<typeof createVideoStudioService>;
  execution: ReturnType<typeof createVideoStudioExecutionService>;
  libtv?:import('../../libtv/client').LibTVClient;
  getVideoTail?:import('../../videoStudioBridge').VideoStudioBridge['getVideoTail'];
  editingOutputs?:string;
  workspaceRoot?: string;
  workspaceExcludedRoots?: string[];
  blenderGatewayStatus?: () => Promise<import('../../canvas/scene/blenderGatewayTypes').BlenderGatewayStatus>;
  modelingCapabilities?: () => Promise<{ available: boolean; formats: string[]; version?: string }>;
  fullSceneCapabilities?: () => Promise<{ available: boolean; reason?: string }>; 
  runtimeModels?: () => Promise<Array<{ provider: string; id: string; name: string; version?: string; contextWindow?: number; reasoning?: boolean }> >;
}, systemHandlers: Partial<Record<string, PiToolHandler>> = {}) {
  const approvals = createPiToolApprovals();
  // A request owns its AbortSignal. Share only its read-only capability probe,
  // never the authorization or the execution-time sandbox checks.
  const probes = new WeakMap<AbortSignal, { requestId: string; result: ReturnType<typeof probeScene> }>();
  function probeScene() {
    return Promise.all([
      services.modelingCapabilities?.().catch(() => undefined),
      services.fullSceneCapabilities?.().catch(() => undefined)
    ] as const);
  }
  // Registry first approves the exact relative path/query. The reader then rechecks
  // root, symlinks and file identity; do not request a duplicate nested approval.
  const workspace = services.workspaceRoot ? createPiWorkspaceTools({ root: services.workspaceRoot, excludedRoots: services.workspaceExcludedRoots, authorize: async (_capability, _target, context, operation) => { context.signal.throwIfAborted(); return operation(); } }) : {};
  const scoped = (value: { projectId: string } | undefined, projectId: string) => value?.projectId === projectId ? value : { status: "not_found_in_current_project" };
  const owned = (value: { projectId: string } | undefined, context: PiToolContext) => {
    if (!value || value.projectId !== context.project.id || context.signal.aborted) throw new Error("Target unavailable in current project");
  };
  const currentProject = async (context: PiToolContext) => {
    const stored = await services.projects.get(context.project.id);
    if (stored && stored.project.headRevision !== context.project.headRevision) throw new Error("Project revision changed");
    context.signal.throwIfAborted();
  };
  const approvedNode = async (nodeId: string, context: PiToolContext) => {
    await currentProject(context);
    const node = context.project.graph.nodes.find(n => n.id === nodeId);
    if (!node || node.approval !== "approved" || context.signal.aborted) throw new Error("Node must be approved in the current project");
  };
  const allModels = async () => {
    const providerModels = (await Promise.all((await services.providers.listProviderConnections()).map(provider => services.providers.listModels(provider.id)))).flat();
    const runtimeModels = await services.runtimeModels?.() ?? [];
    const runtimeDiscovered = runtimeModels.map(model => ({ connectionId: `pi:${model.provider}`, remoteId: model.id, displayName: model.name, rawMetadata: { source: "pi-runtime", provider: model.provider }, discoveredAt: new Date().toISOString(), capabilities: [{ id: "chat.completions" as const, operationId: "chat.completions", verified: true, status: "confirmed" as const, source: "manual" as const }] })) as DiscoveredModel[];
    return [...providerModels, ...runtimeDiscovered];
  };
  function workflowScope(input:Record<string,string>,context:PiToolContext) {
    const ids = z.array(z.string().min(1).max(200)).min(1).max(500).parse(JSON.parse(input.nodeIdsJson));
    const plan = planCanvasWorkflow(context.project,undefined,undefined,input.targetNodeId);
    const scope = new Set(ids);
    if (plan.blockers.length || ids.length!==plan.executeNodeIds.length || scope.size!==ids.length ||
        plan.executeNodeIds.some(id=>!scope.has(id))) {
      throw new PiToolValidationError([{path:"nodeIdsJson",code:"workflow_scope",
        message:plan.blockers.length ? "工作流有阻塞项，请先用 studio_workflow_plan 核对并处理。" : "节点清单与当前工作流计划不一致。"}],"workflow_not_ready");
    }
    return ids;
  }
  let registry: ReturnType<typeof createPiSystemToolRegistry>;
  const skillCli: PiToolHandler = async (input, context) => {
    const skill = getStudioSkill(input.skillId, registry.list());
    if (!skill.requiredTools.includes(input.command as never)) throw new Error(`Skill ${input.skillId} does not expose ${input.command}.`);
    let args: unknown;
    try { args = JSON.parse(input.argsJson); } catch { throw new Error("Skill CLI 参数必须是 JSON 对象。"); }
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Skill CLI 参数必须是 JSON 对象。");
    return registry.execute(input.command, args, context);
  };
  registry = createPiSystemToolRegistry({
    ...systemHandlers,
    studio_skill_cli: skillCli,
    ...(services.libtv?libtvTools(services.libtv,services.execution,currentProject):{}),
    ...workspace,
    system_workspace_get: async () => services.workspaceRoot ? getPiWorkspaceStatus(services.workspaceRoot, true) : getPiWorkspaceStatus(undefined, false),
    studio_capabilities: async () => {
      const models = await allModels();
      return {
        libtv:services.libtv?{skill:'libtv-cli',catalog:'studio_libtv_models',binding:'将型号详情中的 binding 原样交给 bindProvider，图片用 libtv.image，视频用 libtv.video。',generate:'studio_libtv_generate',requiresApproval:true}:undefined,
        nodes: createVideoStudioCapabilityRegistry().list().map(({ definition }) => ({
          id: definition.id, title: definition.title, manual: definition.manual, inputPorts: definition.inputPorts, outputPorts: definition.outputPorts,
          executionMode: definition.id === "model.generate" ? "reviewed_scene_editor_and_isolated_blender" : ["asset.import", "timeline.compose", "preview.local"].includes(definition.id) ? "browser_action" : ["document.extract", "subtitle.generate", "quality.evaluate", "blender.render", "blender.video"].includes(definition.id) ? "manual_or_legacy_only" : "confirmed_model_required",
          models: models.flatMap(model => model.capabilities.filter(capability => capability.verified && capability.status !== "rejected" && capability.operationId && supportsNodeCapability(definition.id, capability.id))
            .map(capability => ({ connectionId: model.connectionId, modelId: model.remoteId, operationId: capability.operationId })))
        })),
        codeMotion: { tool: 'studio_code_motion_draft', contract: { title: 'string', durationSeconds: 'sum of scenes, <=96', scenes: [{version:1,kind:'canvas-motion',title:'string',durationSeconds:'1..8, decimal allowed',html:'self-contained HTML Canvas; window.renderFrame(timeSeconds), absolute seconds, no own animation loop or network'}] }, maxScenes:12, sourceOnly:true, export:'code.video page starts durable headless task → FFmpeg MP4 → project assets; page visibility not required' },
        editing: { skill: "studio-editing", prepare:"studio_editing_prepare", export:"studio_editing_export", tool: "studio_canvas_draft", contracts: OPERATION_CONTRACTS, reviewRequired: true, unavailableOperations: ["upsertAsset（必须来自真实上传或任务产物）"] },
        workflow: { inspect: "studio_workflow_plan", start: "studio_workflow_start", approvalRequired: true },
        tools: registry.list().filter(tool => ["ready", "approval_ready"].includes(tool.availability)).map(({ name, label, availability }) => ({ name, label, availability })),
        toolGroups: groupAgentTools(registry.list().filter(tool => ["ready", "approval_ready"].includes(tool.availability))),
        pageActions: [
          { action: "import", entry: "素材库 → 上传文件", reason: "本地文件选择由用户完成" },
          { action: "scenePreview", entry: "建模节点 → 打开 3D 场景 → 播放", reason: "Three.js / Rapier 在浏览器运行" },
          { action: "export", entry: "建模或剪辑节点 → 导出 MP4", reason: "studio_editing_export 可发起浏览器编排和导出，用户确认后执行" },
          { action: "productionApproval", entry: "项目操作 → 生产看板", reason: "用户确认内容、预算与生产阶段" },
          { action: "credentials", entry: "项目操作 → 模型与中转配置", reason: "用户管理凭据和模型能力确认" },
          { action: "autonomous", entry: "节点 → 自主 Agent", reason: "也可用 studio_autonomous_start 提交明确目标、模型与预算后逐次审批" }
        ],
        limits: ["模型目录和端口存在不代表已完成真实模型调用", "无自动 ASR、视频理解、外部网格重建后端，不将人工描述或元数据当识别结果", "导出和上传必须看到页面实际结果后才能称完成"]
      };
    },
    studio_canvas_draft: async (input, context) => {
      await currentProject(context);
      return buildStudioCanvasDraft(context.project, context.sourceRequest ?? "", input.proposalJson, await allModels());
    },
    studio_node_get: async (input, context) => {
      const node = context.project.graph.nodes.find(item => item.id === input.nodeId);
      if (!node) return { status: "not_found_in_current_project" };
      let inputs;
      let inputStatus = "ready";
      try { inputs = resolveCanvasAgentInputs(context.project, node.id); }
      catch { inputStatus = "upstream_not_ready"; }
      return { node, inputs, inputStatus, edges: context.project.graph.edges.filter(edge => edge.sourceNodeId === node.id || edge.targetNodeId === node.id) };
    },
    studio_workflow_plan: async (input, context) => {
      const plan=planCanvasWorkflow(context.project,undefined,undefined,input.targetNodeId);
      const picturePlans=context.project.graph.nodes.flatMap(node=>{
        if(!node.params.continuousBoardId||node.capabilityId!=='video.generate'||
          (input.targetNodeId&&input.targetNodeId!==node.id&&!plan.executeNodeIds.includes(node.id)))return [];
        try{
          const {pictures,prompt,limit,issues}=continuousPreview(context.project,node);
          return [{nodeId:node.id,limit,issues,prompt,pictures:pictures.map(p=>({placeholder:pictureToken(p.number),
            status:p.asset?'ready':'pending',assetId:p.asset?.id,uses:p.uses}))}];
        }catch{return [];}
      });
      const result=picturePlans.length?{...plan,picturePlans}:plan;
      if(!input.targetNodeId)return result;
      const byId=new Map(context.project.graph.nodes.map(node=>[node.id,node]));
      return {...result,targetNodeId:input.targetNodeId,steps:plan.executeNodeIds.map(id=>{
        const n=byId.get(id)!;
        return {id,title:n.title,model:n.providerBinding?.modelId,capability:n.capabilityId,duration:n.params.duration};
      })};
    },
    ...(services.editingOutputs?{studio_editing_match:async(input:Record<string,string>,context:PiToolContext)=>{
      await currentProject(context);
      const ids=input.clipIdsJson===undefined?undefined:z.array(z.string().min(1).max(200)).min(2).max(12).parse(JSON.parse(input.clipIdsJson));
      const sheets=await matchCuts(services.editingOutputs!,context.project,ids,context.signal);
      await currentProject(context);
      return sheets;
    }}:{}),
    ...(services.getVideoTail?{studio_video_tail:async(input:Record<string,string>,context:PiToolContext)=>{
      const node=context.project.graph.nodes.find(n=>n.id===input.nodeId && n.capabilityId==='video.generate');
      const ids=node?.outputAssetIds.filter(id=>context.project.assetIndex[id]?.kind==='video');
      if(!node || ids?.length!==1)throw new PiToolValidationError([{path:'nodeId',code:'missing_video',message:'请选择有唯一已完成视频的节点。'}],'tool_input_invalid');
      const projectId=context.project.id,nodeId=node.id;
      const tail=await services.getVideoTail!({projectId,nodeId,assetId:ids[0],refresh:true});
      return {projectId,nodeId,id:tail.id,sourceAssetId:ids[0],checksum:tail.checksum,...tail.provenance.params,
        message:'原片末帧已提取，在视频节点查看。本次只获取本机元数据，未将图片发给模型。'};
    }}:{}),
    studio_editing_prepare: async (input, context) => {
      await currentProject(context);
      return planEditing(context.project,input,false);
    },
    studio_editing_export: async (input, context) => {
      await currentProject(context);
      return planEditing(context.project,input,true);
    },
    studio_workflow_start: async (input, context) => {
      await currentProject(context);
      const ids=workflowScope(input,context);
      const run=await services.execution.startWorkflow({project:context.project,approvedNodeIds:ids,
        ...(input.targetNodeId && {targetNodeId:input.targetNodeId})});
      return input.targetNodeId ? {id:run.id,projectId:run.projectId,status:run.status,targetNodeId:input.targetNodeId,
        executeNodeIds:ids,message:'Studio 已登记分支任务，请以工作流实际进度为准，不要重复提交。'} : run;
    },
    studio_autonomous_start: async (input, context) => {
      const config = autonomousRequestSchema.omit({ project: true, approved: true }).parse(JSON.parse(input.configJson));
      await approvedNode(config.nodeId, context);
      return services.execution.startAutonomousNode({ ...config, project: context.project, approved: true });
    },
    studio_models_discover: async input => {
      if (!(await services.providers.listProviderConnections()).some(provider => provider.id === input.connectionId)) throw new Error("Provider unavailable");
      return services.providers.discoverModels(input.connectionId);
    },
    studio_code_motion_draft: async (input, context) => {
      await currentProject(context);
      const selected = context.project.graph.nodes.find(node => node.id === context.selectedNodeId && node.capabilityId === 'code.video');
      return buildCodeMotionDraft(context.project, context.sourceRequest ?? '', input.planJson, input.nodeId || selected?.id);
    },
    studio_web_scene_draft: async (input,context) => buildWebSceneDraft(context.project,context.sourceRequest??'',parseStudioSceneJson(input.planJson),input.nodeId || context.selectedNodeId),
    studio_blender_scene_draft: async (input, context) => {
      await currentProject(context);
      return buildWebSceneDraft(context.project, context.sourceRequest ?? '', fullBlenderSceneSchema.parse(parseStudioSceneJson(input.planJson)));
    },
    studio_skills_list: async () => listStudioSkills(registry.list()),
    studio_skill_get: async input => getStudioSkill(input.id, registry.list()),
    ...(services.blenderGatewayStatus ? { studio_blender_gateway_status: async () => services.blenderGatewayStatus!() } : {}),
    studio_3d_capabilities: async (_input, context) => {
      let probe = probes.get(context.signal);
      if (!probe || probe.requestId !== context.requestId) {
        probe = { requestId: context.requestId, result: probeScene() };
        probes.set(context.signal, probe);
      }
      const [local, fullScene] = await probe.result;
      return {
      fullScene: {
        available: Boolean(fullScene?.available), version: 2, kind: 'blender-program', draftTool: 'studio_blender_scene_draft',
        execution: 'reviewed_source_in_os_sandbox', approval: 'explicit_page_confirmation_bound_to_source_hash',
        defaultAuthoring: 'single_native_agent_from_blank_through_render_review_and_revision',
        automaticTask: { entry: '对话区 → 应用并授权自动创作，已有空白场景可直接授权自动创作', initialNode: 'model.generate_without_modelingPlan', initialProgramTool: 'studio_scene_create_program', toolScope: 'only_when_host_supplies_authorized_scoped_tools', approval: 'explicit_fixed_model_goal_execution_images_and_auto_apply', routeReadiness: 'selected_route_preflight_required', source: 'agent_authored_full_python_no_host_artistic_seed', delivery: 'complete_requires_verified_mp4_not_just_keyframes' },
        scene: 'full_blender_meshes_materials_lights_and_animation', workspace: 'original_model_generate_node',
        contract: { required: ['version', 'kind', 'title', 'script'], version: 2, kind: 'blender-program',
          script: '完整顶层 Blender Python 建模程序；创建几何/材质/灯光/当前相机及动画，明确设置原始renderer及对应samples、fps、frame_start/end和画幅（与plan一致）。宿主原样保留，不自动换成CPU或降低采样；超预算或设备不可用会失败。宿主负责保存工程和独立渲染，不要在脚本中执行渲染或写任意宿主路径。不得下载素材或安装包。',
          maxScriptCharacters: 96000, maxScriptUtf8Bytes: 192000,
          optional: { durationSeconds: '1..120整数，默认8', fps: '24或30，默认24', output: { aspectRatio: ['16:9','9:16','1:1'], resolution: ['720p','1080p'] } } },
        output: ['editable_blend', 'three_camera_and_beauty_frame_pairs', 'bound_manifest'],
        hostPreview: {settingsPolicy:'preserve_authored_blend',enginePolicy:'no_fallback',samplesPolicy:'no_silent_reduction',creativeSettings:'author_renderer_samples_device_denoise_color_and_transparency',framePolicy:'original_scene_frame_start_middle_end',scope:'sampled_frames_not_full_animation',comparison:'left_camera_without_compositing_right_authored_beauty',externalBlenderPreferences:'not_imported'}, 
        budgets: {stageTimeoutSeconds:300,maxRssGiB:4,maxJobMiB:384,maxFileMiB:256,resourceEnforcement:'host_watchdog_not_kernel_quota'},
        review: 'explicit_consent_sends_actual_rendered_frames_to_selected_model_then_returns_same_node_draft',
        acceptance: 'not_assessed', reason: fullScene?.available ? undefined : fullScene?.reason ?? '完整场景后端未就绪；不得降级为无隔离执行'
      },
      renderBackends: {
        browser: { engine: 'threejs-code', available: true, execution: 'sandbox_page_action',
          program: {version:3,kind:'three-program',tool:'studio_web_scene_draft',required:['version','kind','title','script'],
            inputs:['THREE','renderer','width','height'],returns:'{scene: THREE.Scene, camera: THREE.Camera, update(timeSeconds), dispose?()}',
            durationSeconds:'1–120',fps:[24,30,60],output:{resolution:['720p','1080p'],aspectRatio:['16:9','9:16','1:1']},
            runtime:'local bundled Three.js, no imports or CDN; source is a function body returning scene/camera/update; update uses absolute time',
            networking:false,sourceEditing:true,preview:true,mp4:true} },
        blender: { available: Boolean(local?.available && local.formats.includes('mp4')), detected: local?.available ?? false, formats: local?.formats ?? [], ...(local?.version ? { version: local.version } : {}), execution: 'page_action', input: 'validated_scene_plan', arbitraryPython: false },
        realtime: { connected: false, execution: services.blenderGatewayStatus ? 'explicit_read_only_probe' : 'not_connected', probeTool: services.blenderGatewayStatus ? 'studio_blender_gateway_status' : null, arbitraryPython: false, sourceBinding: 'external_scene_unverified', sceneFingerprint: 'unavailable', cameraSample: 'explicit_camera_and_expected_frame_no_seek', timeSeconds: 'unavailable_without_fps', reason: '实时状态须显式查询；实时画面未绑定 Studio 场景指纹，不可验收当前计划。' }
      },
      evidence: { sceneVersion: 'sha256_of_validated_plan', blenderOutput: 'validated_h264_mp4_with_render_evidence', visualAcceptance: 'requires_current_render_review', metadataIsVisualReview: false },
      appearance: {
        configurable: ['objects[].color', 'objects[].roughness', 'background'],
        objectPromptExecution: 'intent_only_not_shader_or_mesh',
        lighting: { mode: 'renderer_preset', customLights: false },
        unsupported: ['textures', 'metallic', 'emission', 'transparency', 'customLights', 'volumetrics', 'customMeshes'],
        delivery: { draftIsRendered: false, renderExecution: 'explicit_page_action', reference: 'references/render-delivery.md' }
      },
      status: { engine: "threejs-rapier", localWebEditor: true, externalMeshGeneration: false, imageReconstruction: {configured:false,submittable:false,preparation:'原建模节点可关联本项目图片；未上传，需接入真实重建后端后单独审批'} },
      planContract: {
        required: ['version', 'objects'], version: 1,
        optional: ['title', 'background', 'physics', 'camera', 'cameras', 'activeCameraId', 'durationSeconds', 'output', 'events', 'objectMotions'],
        objects: { minItems: 1, required: ['name', 'shape'], shapes: WEB_SCENE_SHAPES, scale: { min: .01, max: WEB_SCENE_MAX_SCALE }, location: { min: -20, max: 20 }, optional: ['location', 'scale', 'rotation', 'color', 'roughness', 'bodyGroup', 'bodyType', 'friction', 'restitution', 'hidden', 'locked', 'characterCardId', 'prompt'], prompt: '可选的角色绑定与镜头提示词；characterCardId 必须来自当前 brief.characterCards.id' },
        camera: { fields: ['position', 'target', 'fov'], motionFields: ['end', 'easing', 'follow', 'waypoints'], follow: 'objectIndex 是 objects 中可见主体的从 0 开始索引；连续跟拍使用 motion.follow，不切换机位' },
        objectMotions: { fields: ['bodyGroup', 'easing', 'keyframes'], keyframes: 'at 从 0 到 1 递增，location 为对象组世界坐标；用于需要连续对象运动的通用场景' },
        planningSkill: 'studio-modeling', correction: '按 issues 修正数据契约；创作规划与复核方法从 Skill 读取。'
      },
      sourceImages: Object.values(context.project.assetIndex).filter(a => a.kind === "image").slice(0, 50).map(a => ({ id: a.id, name: a.name })),
      characterCards: (context.project.brief.characterCards ?? []).map(card => ({ id: card.id, label: card.label, description: card.description, visualAnchors: card.visualAnchors })),
      planningSkill: 'studio-modeling'
    };
    },
    studio_script_workflow: async (input, context) => {
      if (!context.sourceRequest) throw Error("Missing trusted current user request");
      const plan=JSON.parse(input.planJson);
      return {proposal:buildScriptWorkflow(context.project,input.nodeId,context.selectedNodeId,plan,context.sourceRequest),reviewOnly:true,applied:false,executed:false};
    },
    studio_script_progress: async (input,context)=>{if(input.nodeId!==context.selectedNodeId)throw Error('请先选中原剧本节点');return getScriptPlanningProgress(context.project,input.nodeId,services.projects)},
    studio_script_read: async (input, context) => readScriptPage(context.project,input.nodeId,context.selectedNodeId,Number(input.startLine)),
    studio_script_validate: async (input, context) => validateScriptAnalysis(context.project,input.nodeId,context.selectedNodeId,JSON.parse(input.analysisJson)),
    studio_director_methods: async () => ({ methods: directorMethods, instructions: "用于当前画布导演规划。先读取节点/输入/任务，构造草案后仅返回待审阅方案，不应用或执行。自动拉片、ASR、角色像素编辑、3D场景与深度重拍未接入，不得伪称已分析或执行。" }),
    studio_director_draft: async (input, context) => {
      if (!context.selectedNodeId || input.nodeId !== context.selectedNodeId) throw new Error("Director draft must target the host-selected current canvas node");
      const method = directorMethods.find(item => item.id === input.methodId);
      if (!method) throw new Error("Unknown director method");
      const shot = JSON.parse(input.shotJson);
      const proposal = buildDirectorProposal(context.project, { method: method.guidance, shots: [shot], targetNodeIds: [input.nodeId], prefix: "agent_director" });
      if (!context.sourceRequest) throw new Error("Missing current user request");
      return buildStudioCanvasDraft(context.project, context.sourceRequest, JSON.stringify({ ...proposal,
        operations: [{ type: "setBrief", sourceRequest: context.sourceRequest, brief: { ...context.project.brief,
          objective: context.project.brief.objective ?? context.sourceRequest, constraints: context.project.brief.constraints ?? [],
          acceptanceCriteria: context.project.brief.acceptanceCriteria ?? [], characterCards: context.project.brief.characterCards ?? [], sceneCards: context.project.brief.sceneCards ?? [] } }, ...proposal.operations],
        affectedNodeIds: [input.nodeId], missingInputs: []
      }), []);
    },
    studio_project_library: async () => (await services.projects.load({})).projects.map(row => ({ id: row.project.id, title: row.project.title, updatedAt: row.project.updatedAt, version: row.version, nodes: row.project.graph.nodes.length, assets: Object.keys(row.project.assetIndex).length })),
    studio_project_get: async (_input, context) => services.projects.get(context.project.id),
    studio_providers_list: async () => services.providers.listProviderConnections(),
    studio_models_list: async input => (await allModels()).filter(model => model.connectionId === input.connectionId).map(model => ({ connectionId: model.connectionId, remoteId: model.remoteId, displayName: model.displayName, capabilities: model.capabilities })),
    studio_node_history_list: async (_input, context) => services.projects.loadNodeHistory({ projectId: context.project.id, limit: 20 }),
    studio_node_history_get: async (input, context) => services.projects.loadNodeHistory({ projectId: context.project.id, nodeId: input.nodeId, limit: 20 }),
    studio_jobs_list: async (_input, context) => {
      const jobs = await services.execution.listJobs(context.project.id);
      return { total: jobs.length, statuses: jobs.reduce<Record<string, number>>((counts, job) => { counts[job.status] = (counts[job.status] ?? 0) + 1; return counts; }, {}), jobs: jobs.slice(0, 100).map(job => ({
        id: job.id, nodeId: job.nodeId, status: job.status,
        ...(job.progress !== undefined ? { progress: job.progress } : {}),
        ...(job.remoteTaskId ? { remoteTaskId: job.remoteTaskId } : {}),
        ...(job.nextPollAt ? { nextPollAt: job.nextPollAt } : {}),
        outputCount: job.outputs.length,
        ...(job.error ? { error: job.error } : {})
      })), listed: Math.min(jobs.length, 100), truncated: jobs.length > 100 };
    },
    studio_job_get: async (input, context) => scoped(await services.execution.getJob(input.id), context.project.id),
    studio_workflow_get: async (input, context) => scoped(await services.execution.getWorkflow(input.id), context.project.id),
    studio_autonomous_list: async (_input, context) => services.execution.listAutonomousNodes(context.project.id),
    studio_autonomous_get: async (input, context) => scoped(await services.execution.getAutonomousNode(input.id), context.project.id),
    studio_assets_list: async (_input, context) => Object.values(context.project.assetIndex).map(({ id, kind, name, width, height, durationSeconds, mimeType, checksum, localVideoUri }) => ({ id, kind, name, width, height, durationSeconds, mimeType, checksum, ...(localVideoUri ? { hasLocalVideo: true } : {}) })),
    studio_asset_get: async (input, context) => {
      const asset = Object.hasOwn(context.project.assetIndex, input.id) ? context.project.assetIndex[input.id] : undefined;
      return asset ? { id: asset.id, kind: asset.kind, name: asset.name, width: asset.width, height: asset.height, durationSeconds: asset.durationSeconds, mimeType: asset.mimeType, checksum: asset.checksum, ...(asset.provenance.params?.frameQuality && {frameQuality:asset.provenance.params.frameQuality}), ...(asset.localVideoUri ? { hasLocalVideo: true } : {}) } : { status: "not_found_in_current_project" };
    },
    studio_timeline_get: async (_input, context) => context.project.timeline,
    studio_node_submit: async (input, context) => {
      await approvedNode(input.nodeId, context);
      return services.execution.submitNode(context.project, input.nodeId, undefined, true);
    },
    studio_node_resume: async (input, context) => {
      const job = await services.execution.getJob(input.jobId); owned(job, context);
      if (job!.nodeId !== input.nodeId) throw new Error("Job does not belong to node");
      await approvedNode(input.nodeId, context);
      return services.execution.resumeNode(input.jobId, context.project, input.nodeId);
    },
    studio_job_poll: async (input, context) => { owned(await services.execution.getJob(input.id), context); return services.execution.pollJob(input.id); },
    studio_job_cancel: async (input, context) => { owned(await services.execution.getJob(input.id), context); return services.execution.cancelJob(input.id); },
    studio_workflow_stop: async (input, context) => { owned(await services.execution.getWorkflow(input.id), context); return services.execution.stopWorkflow(input.id); },
    studio_autonomous_stop: async (input, context) => { owned(await services.execution.getAutonomousNode(input.id), context); return services.execution.stopAutonomousNode(input.id); },
  }, { archive: services.projects?.archiveToolCall, approve: (name, label, input, context) => {
    // Validate before showing a billable request, then again at dispatch.
    if(name==="studio_workflow_start")workflowScope(input,context);
    return approvals.request(name,label,input,context);
  } });
  return Object.assign(registry, { approvals });
}
