import { z } from "zod";
import { capabilityKey } from "./graph";
import type { AssetKind, CapabilityDefinition, CapabilityPort } from "./model";

export type StudioCapabilityDefinition = CapabilityDefinition & { providerOperation?: string };
export type CapabilityApproval = { approver: string; approvedAt: string };
export type CapabilityRegistryRecord = {
  definition: StudioCapabilityDefinition;
  status: "built-in" | "draft" | "approved";
  proposedAt?: string;
  approval?: CapabilityApproval;
};
export type VideoStudioCapabilityRegistry = {
  get(id: string, version?: string): StudioCapabilityDefinition | undefined;
  list(options?: { includeDrafts?: boolean }): CapabilityRegistryRecord[];
  propose(definition: StudioCapabilityDefinition, proposedAt: string): CapabilityRegistryRecord;
  approve(id: string, version: string, approver: string, approvedAt: string): CapabilityRegistryRecord;
  isExecutable(id: string, version?: string): boolean;
  asValidationMap(): ReadonlyMap<string, CapabilityDefinition>;
};

const idSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const timestampSchema = z.string().datetime();
const assetKindSchema = z.enum(["image", "video", "audio", "caption", "text", "document", "brand", "model"]);
const portSchema = z.object({
  id: idSchema,
  assetKinds: z.array(assetKindSchema).min(1).max(8),
  multiple: z.boolean().optional(),
  required: z.boolean().optional()
}).strict();
const manualSchema = z.object({
  purpose: z.string().trim().min(1).max(500),
  input: z.string().trim().min(1).max(1_000),
  output: z.string().trim().min(1).max(1_000),
  wiring: z.string().trim().min(1).max(1_000),
  execution: z.string().trim().min(1).max(1_000)
}).strict();

const definitionSchema = z.object({
  id: idSchema,
  version: idSchema,
  title: z.string().trim().min(1).max(160),
  manual: manualSchema.optional(),
  inputPorts: z.array(portSchema).max(50),
  outputPorts: z.array(portSchema).max(50),
  permissions: z.array(idSchema).max(50),
  risk: z.enum(["low", "medium", "high"]),
  providerOperation: idSchema.optional()
}).strict().superRefine((definition, context) => {
  for (const [name, ports] of [["inputPorts", definition.inputPorts], ["outputPorts", definition.outputPorts]] as const) {
    const seen = new Set<string>();
    for (const [index, port] of ports.entries()) {
      if (seen.has(port.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [name, index, "id"],
          message: `Capability ${definition.id} has duplicate ${name} id ${port.id}.`
        });
      }
      seen.add(port.id);
    }
  }
  if (definition.permissions.some(permission => permission.startsWith("provider.")) && !definition.providerOperation) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["providerOperation"],
      message: `Capability ${definition.id} requires a providerOperation.`
    });
  }
});

function port(
  id: string,
  assetKinds: AssetKind[],
  options: Pick<CapabilityPort, "multiple" | "required"> = {}
): CapabilityPort {
  return { id, assetKinds, ...options };
}

const BUILT_INS: StudioCapabilityDefinition[] = [
  {
    id: "brief.input", version: "1", title: "Creative brief",
    inputPorts: [], outputPorts: [port("brief", ["text"])], permissions: [], risk: "low"
  },
  {
    id: "asset.import", version: "1", title: "Import assets",
    inputPorts: [], outputPorts: [port("asset", ["image", "video", "audio", "document", "brand"], { multiple: true })],
    permissions: [], risk: "low"
  },
  {
    id: "document.extract", version: "1", title: "Extract document",
    inputPorts: [port("document", ["document"], { required: true })], outputPorts: [port("text", ["text"])],
    permissions: [], risk: "low"
  },
  {
    id: "script.write", version: "1", title: "Write script",
    inputPorts: [port("brief", ["text"], { required: true })],
    outputPorts: [port("script", ["text"])], permissions: ["provider.responses"], risk: "medium",
    providerOperation: "responses"
  },
  {
    id: "character.design", version: "1", title: "Design character cards",
    inputPorts: [port("brief", ["text"], { required: true })],
    outputPorts: [port("card", ["text"], { multiple: true })], permissions: ["provider.responses"], risk: "medium",
    providerOperation: "responses"
  },
  {
    id: "scene.design", version: "1", title: "Design scene cards",
    inputPorts: [port("brief", ["text"], { required: true })],
    outputPorts: [port("card", ["text"], { multiple: true })], permissions: ["provider.responses"], risk: "medium",
    providerOperation: "responses"
  },
  {
    id:"storyboard.text",version:"1",title:"Shot text",
    inputPorts:[port("script",["text"],{required:true})],outputPorts:[port("text",["text"])],permissions:[],risk:"low"
  },
  {
    id:"storyboard.shot",version:"1",title:"Storyboard shot",
    inputPorts:[port("text",["text"],{required:true}),port("image",["image"]),port("characterCards",["text"],{multiple:true})],
    outputPorts:[port("shot",["text"])],permissions:[],risk:"low"
  },
  {
    id: "storyboard.plan", version: "1", title: "Plan storyboard",
    inputPorts: [
      port("brief", ["text"], { required: true }), port("reference", ["image"], { multiple: true }),
      // Existing canvases can still resolve their original inputs.
      port("script", ["text"]),port("shots",["text"],{multiple:true}),
      port("characterCards", ["text"], { multiple: true }), port("sceneCards", ["text"], { multiple: true }),
      port("brand", ["brand"])
    ],
    outputPorts: [port("storyboard", ["text"])], permissions: ["provider.responses"], risk: "medium",
    providerOperation: "responses"
  },
  {
    id: "image.generate", version: "1", title: "Generate images",
    inputPorts: [
      port("prompt", ["text"], { required: true }), port("characterCards", ["text"], { multiple: true }),
      port("sceneCards", ["text"], { multiple: true }), port("reference", ["image"], { multiple: true })
    ],
    outputPorts: [port("image", ["image"], { multiple: true })], permissions: ["provider.image"], risk: "medium",
    providerOperation: "image.generate"
  },
  {
    id: "image.edit", version: "1", title: "Edit images",
    inputPorts: [
      port("image", ["image"], { required: true }),
      port("prompt", ["text"], { required: true }),
      port("mask", ["image"])
    ],
    outputPorts: [port("image", ["image"], { multiple: true })], permissions: ["provider.image"], risk: "medium",
    providerOperation: "image.edit"
  },
  {
    id: "model.generate", version: "1", title: "Create editable 3D scene",
    inputPorts: [port("image", ["image"]), port("storyboard", ["text"])], outputPorts: [port("model", ["model"])],
    permissions: ["host.imageBlaster.generate"], risk: "high"
  },
  {
    id: "video.style", version: "1", title: "视频画风参考", inputPorts: [],
    outputPorts: [port("text", ["text"])], permissions: [], risk: "low"
  },
  {
    id: "code.video", version: "1", title: "Generate code video",
    inputPorts: [port("prompt", ["text"]), port("image", ["image"], { required: true })],
    outputPorts: [port("code", ["text"]), port("video", ["video"])],
    permissions: ["host.codeVideo.render"], risk: "high"
  },
  {
    id: "blender.render", version: "1", title: "Blender product reference frame",
    inputPorts: [], outputPorts: [port("image", ["image"])],
    permissions: ["local.blender.render"], risk: "high"
  },
  {
    id: "blender.video", version: "1", title: "3D modeling MP4 reference",
    inputPorts: [], outputPorts: [port("video", ["video"])],
    permissions: ["local.blender.render"], risk: "high"
  },
  {
    id: "video.generate", version: "1", title: "Generate video",
    inputPorts: [port("prompt", ["text"]), port("image", ["image"]), port("video", ["video"]), port("audio", ["audio"])],
    outputPorts: [port("video", ["video"], { multiple: true })], permissions: ["provider.video"], risk: "medium",
    providerOperation: "video.generate"
  },
  {
    id: "audio.tts", version: "1", title: "Generate voice",
    inputPorts: [port("text", ["text"], { required: true })], outputPorts: [port("audio", ["audio"])],
    permissions: ["provider.audio"], risk: "medium", providerOperation: "audio.tts"
  },
  {
    id: "subtitle.generate", version: "1", title: "Generate subtitles",
    inputPorts: [port("media", ["video", "audio"], { required: true })], outputPorts: [port("caption", ["caption"])],
    permissions: ["provider.responses"], risk: "medium", providerOperation: "responses"
  },
  {
    id: "audio.music", version: "1", title: "Generate music",
    inputPorts: [port("prompt", ["text"], { required: true })],
    outputPorts: [port("audio", ["audio"], { multiple: true })], permissions: ["provider.audio"], risk: "medium",
    providerOperation: "audio.music"
  },
  {
    id: "quality.evaluate", version: "1", title: "Evaluate quality",
    inputPorts: [port("asset", ["image", "video", "audio"], { required: true })], outputPorts: [port("report", ["text"])],
    permissions: ["provider.responses"], risk: "medium", providerOperation: "responses"
  },
  {
    id: "timeline.compose", version: "1", title: "Compose timeline",
    inputPorts: [port("media", ["image", "video", "audio", "caption"], { multiple: true })],
    outputPorts: [port("timeline", ["text"]), port("video", ["video"])], permissions: [], risk: "low"
  },
  {
    id: "preview.local", version: "1", title: "Preview locally",
    inputPorts: [port("timeline", ["text"], { required: true })], outputPorts: [port("video", ["video"])],
    permissions: [], risk: "low"
  },
  {
    id: "render.remote", version: "1", title: "Render remotely",
    inputPorts: [port("timeline", ["text"], { required: true })], outputPorts: [port("video", ["video"])],
    permissions: ["provider.render"], risk: "high", providerOperation: "render.remote"
  }
];

const CAPABILITY_MANUALS: Record<string, NonNullable<StudioCapabilityDefinition["manual"]>> = {
  "brief.input": { purpose: "统一创作需求入口", input: "主题、时长、比例、风格和限制", output: "结构化文本需求", wiring: "连接到剧本、角色、场景和分镜节点", execution: "本地文本节点，不调用模型" },
  "script.write": { purpose: "编写可制作的剧本正文", input: "创作简报和原始剧本约束", output: "场次、动作、对白和镜头提示文本", wiring: "连接到分镜、配音或其他文本节点", execution: "需要已确认的文本模型，输出后人工审阅" },
  "character.design": { purpose: "建立角色视觉一致性卡", input: "原剧本或创作简报", output: "角色身份、服装与外观锚点", wiring: "连接分镜总表、出场子镜和首帧的 characterCards", execution: "剧本分析生成的文字卡可直接复用。定妆图由独立图片节点经确认后生成" },
  "scene.design": { purpose: "建立场景视觉一致性卡", input: "创作简报", output: "地点、光线、色彩和空间锚点", wiring: "连接到分镜和图片节点的 sceneCards", execution: "需要文本模型，不能直接生成视频" },
  "storyboard.text": { purpose:"单镜文本",input:"剧本节点的 script",output:"该镜画面描述",wiring:"text 连接对应分镜子节点的 text",execution:"本地编辑，不调用模型" },
  "storyboard.shot": { purpose:"分镜子节点",input:"同镜文本和图片",output:"单镜图文与时间信息",wiring:"shot 连接总分镜表的 shots",execution:"按编号本地合并，不调用模型" },
  "storyboard.plan": { purpose: "把剧本拆成可执行镜头", input: "文本节点提供故事或剧本，图片节点提供视觉参考；有图片时使用支持图片输入的文本模型", output: "六列分镜表：编号、时长、景别、运镜、画面、镜头分析", wiring: "可逐镜或批量文生图，不需要视频模型。剧本分别连接每镜文本与图片，汇入分镜子节点后按编号接入总表 shots。提交视频时按时长自动切分，复用对应首帧", execution: "需要文本模型，每镜必须保留原文或来源证据" },
  "image.generate": { purpose: "为镜头生成视觉参考图", input: "画面提示词、角色卡、场景卡和可选参考图", output: "图片素材", wiring: "图片输出连接到视频 image 或剪辑 media", execution: "需要已确认图片模型，生成前需批准" },
  "image.edit": { purpose: "基于已有图片进行修改", input: "原图、编辑提示词和可选遮罩", output: "修改后的图片", wiring: "图片输入来自上游图片节点，输出可进入视频或剪辑", execution: "需要已确认图片编辑模型，不能凭空创建原图" },
  "video.generate": { purpose: "把镜头描述和参考素材变成视频", input: "镜头提示词、图片/视频/音频参考", output: "视频素材", wiring: "视频输出必须连接最终剪辑节点的 media", execution: "需要已确认视频模型，生成前需检查参考素材和连续性" },
  "audio.tts": { purpose: "把对白或旁白转为配音", input: "纯文本台词或旁白", output: "音频素材", wiring: "音频输出连接最终剪辑节点的 media", execution: "需要已确认语音模型，输入文本不会作为画面提示词" },
  "audio.music": { purpose: "生成独立配乐", input: "曲风、情绪、节奏和乐器描述", output: "音乐素材", wiring: "音乐输出连接最终剪辑节点的 media", execution: "需要已确认音乐模型，不能替代对白配音" },
  "quality.evaluate": { purpose: "检查媒体质量并给出返修建议", input: "图片、视频或音频素材", output: "文本质检报告", wiring: "作为旁路检查连接媒体节点，不能连接在最终剪辑节点之后", execution: "需要已确认文本/多模态模型，不生成媒体" },
  "timeline.compose": { purpose: "汇总全部产物并打开剪辑工作台", input: "图片、视频、配音、音乐和字幕素材", output: "时间线和可导出视频", wiring: "所有媒体产物连接到 media；它必须是工作流最终汇总节点", execution: "本地剪辑节点，不调用生成模型；点击后进入剪辑页面" },
  "asset.import": { purpose: "导入已有本地素材", input: "用户选择的文件", output: "项目素材", wiring: "素材可连接到图片、视频或最终剪辑", execution: "本地导入，不调用模型" },
  "document.extract": { purpose: "从文档提取文字", input: "用户导入的文档", output: "文本", wiring: "文本连接到简报或剧本节点", execution: "本地提取，不代表语义理解完成" },
  "model.generate": { purpose: "创建可编辑3D场景，完整建模使用Blender程序", input: "空白场景的创作目标与输出规格，或已有Blender程序（v2）/基础几何计划（v1）", output: "可编辑场景与真实渲染证据", wiring: "建模导出的视频或首帧连接到最终剪辑或视频节点", execution: "完整创作在统一节点任务中一次授权，由同一Agent从空节点编写完整Python、隔离执行、看实际图片并修改和导出；已有源码可继续修订，源码草案仍可单独审阅；基础几何仍可网页预演。不自动调用外部网格服务" },
  "video.style": { purpose: "从上传视频提取画风参考", input: "节点内上传 MP4", output: "配色、明暗与可选的视觉风格描述", wiring: "画风文本可连接生成节点的提示词，也可交给右侧 Agent 建模", execution: "本地抽帧分析，可按需发送关键帧给视觉模型" },
  "code.video": { purpose: "根据参考图片和提示词生成自包含程序化 HTML，并在沙箱中渲染为视频", input: "图片参考和视觉目标", output: "HTML 代码和本地视频", wiring: "代码视频输出连接最终剪辑节点 media；代码结果可下载复用", execution: "调用已连接的多模态模型生成代码；代码只在受限浏览器沙箱中运行，需预览和用户确认后录制" },
  "blender.render": { purpose: "从已有 GLB 渲染首帧", input: "已验证的 GLB 和渲染参数", output: "图片首帧", wiring: "首帧连接到视频节点 image", execution: "仅在已配置本地渲染并批准后执行" },
  "blender.video": { purpose: "从已有 GLB 渲染参考视频", input: "已验证的 GLB 和运镜参数", output: "视频参考素材", wiring: "视频输出连接视频节点或最终剪辑", execution: "仅在已配置本地渲染并批准后执行" },
  "subtitle.generate": { purpose: "从已有媒体生成字幕", input: "视频或音频素材", output: "字幕", wiring: "字幕连接最终剪辑节点 media", execution: "需要已确认文本/多模态模型，不修改原媒体" },
  "preview.local": { purpose: "预览已有时间线", input: "剪辑节点输出的时间线", output: "本地预览视频", wiring: "只接受剪辑节点 timeline 输出", execution: "本地预览，不生成新的媒体素材" },
  "render.remote": { purpose: "提交已有时间线进行远程渲染", input: "剪辑节点输出的时间线", output: "成片视频", wiring: "只接受剪辑节点 timeline 输出", execution: "需要远程渲染模型和用户审批" }
};

function parseDefinition(value: unknown): StudioCapabilityDefinition {
  return definitionSchema.parse(value) as StudioCapabilityDefinition;
}

function cloneRecord(record: CapabilityRegistryRecord): CapabilityRegistryRecord {
  return structuredClone(record);
}

export function createVideoStudioCapabilityRegistry(seed?: never): VideoStudioCapabilityRegistry {
  if (seed !== undefined) {
    throw new Error("Custom capabilities must be proposed and approved explicitly.");
  }
  const records = new Map<string, CapabilityRegistryRecord>();

  const register = (definition: StudioCapabilityDefinition, status: CapabilityRegistryRecord["status"]): void => {
    const parsed = parseDefinition({ ...definition, manual: definition.manual ?? CAPABILITY_MANUALS[definition.id] });
    const key = capabilityKey(parsed.id, parsed.version);
    if (records.has(key)) throw new Error(`Capability ${key} is already registered.`);
    records.set(key, { definition: structuredClone(parsed), status });
  };

  for (const definition of BUILT_INS) register(definition, "built-in");

  return {
    get(id, version = "1") {
      const definition = records.get(capabilityKey(id, version))?.definition;
      return definition ? structuredClone(definition) : undefined;
    },
    list(options = {}) {
      return [...records.values()]
        .filter(record => options.includeDrafts || record.status !== "draft")
        .map(cloneRecord)
        .sort((left, right) => capabilityKey(left.definition.id, left.definition.version)
          .localeCompare(capabilityKey(right.definition.id, right.definition.version)));
    },
    propose(definition, proposedAt) {
      const parsed = parseDefinition(definition);
      const key = capabilityKey(parsed.id, parsed.version);
      if (records.has(key)) throw new Error(`Capability ${key} is already registered.`);
      const record: CapabilityRegistryRecord = {
        definition: structuredClone(parsed),
        status: "draft",
        proposedAt: timestampSchema.parse(proposedAt)
      };
      records.set(key, record);
      return cloneRecord(record);
    },
    approve(id, version, approver, approvedAt) {
      const key = capabilityKey(idSchema.parse(id), idSchema.parse(version));
      const record = records.get(key);
      if (!record) throw new Error(`Capability ${key} was not found.`);
      if (record.status !== "draft") throw new Error(`Capability ${key} is not a draft.`);
      record.status = "approved";
      record.approval = {
        approver: z.string().trim().min(1).max(160).parse(approver),
        approvedAt: timestampSchema.parse(approvedAt)
      };
      return cloneRecord(record);
    },
    isExecutable(id, version = "1") {
      const status = records.get(capabilityKey(id, version))?.status;
      return status === "built-in" || status === "approved";
    },
    asValidationMap() {
      return new Map(
        [...records.entries()]
          .filter(([, record]) => record.status === "built-in" || record.status === "approved")
          .map(([key, record]) => [key, structuredClone(record.definition) as CapabilityDefinition])
      );
    }
  };
}
