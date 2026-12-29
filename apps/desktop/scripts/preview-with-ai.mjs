import http from "node:http";
import {handleTimelineExport} from "../src/canvas/editing/offlineTimeline.ts";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadLocalEnvFiles } from "./load-local-env.mjs";
import { readBody, sendJson } from "./server/http.mjs";
import { createProgressChannels } from "./server/progress.mjs";
import { handleModelDiscoveryRequest } from "./model-discovery-api.mjs";
import { createPreviewStudioBridge, handleStudioPreviewRequest, handleBlenderProductionArtifact, storeBrowserPlayback, serveStudioLocalMedia, createReferenceMediaGateway } from "../src/videoStudioPreview.ts";
import { createProjectDatabase, projectDatabaseInitMessage } from "../src/projectDatabase.ts";
import { createSkillRegistryFromSnapshot } from "@jarvis/runtime/skills";
import { createSkillChainLedgerFromSnapshot } from "@jarvis/runtime/skillChain";
import {
  createSkillFederationBundle,
  importSkillFederationBundle
} from "@jarvis/runtime/skillFederation";
import { createMeetingAgentController } from "@jarvis/runtime/meetingAgent";
import { createMeetingAudioBridgeController } from "@jarvis/runtime/meetingAudioBridge";
import { createJarvisRuntime } from "@jarvis/runtime/createRuntime";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRoot = process.env.JARVIS_DESKTOP_ROOT
  ? path.resolve(process.env.JARVIS_DESKTOP_ROOT)
  : path.resolve(__dirname, "..");
const workspaceRoot = path.resolve(desktopRoot, "..", "..");
loadLocalEnvFiles(workspaceRoot);
loadLocalEnvFiles(desktopRoot);
const staticRoot = path.join(desktopRoot, "dist", "renderer");
const dataDirectory = process.env.JARVIS_DATA_DIR
  ? path.resolve(process.env.JARVIS_DATA_DIR)
  : path.join(desktopRoot, ".jarvis-video-studio-preview");
const modelConfigPath = path.join(dataDirectory, ".jarvis-model-config.json");
const publicReferenceMedia = createReferenceMediaGateway({ directory: path.join(dataDirectory, 'media-storage'), outputs: path.join(dataDirectory, 'outputs'), publicBaseUrl: process.env.JARVIS_PUBLIC_MEDIA_BASE_URL });
const skillStatsPath = path.join(dataDirectory, ".jarvis-skill-stats.json");
const skillsPath = path.join(dataDirectory, ".jarvis-skills.json");
const memoryPath = path.join(dataDirectory, ".jarvis-memory.json");
const meetingAgentPath = path.join(dataDirectory, ".jarvis-meeting-agent.json");
const meetingAudioPath = path.join(dataDirectory, ".jarvis-meeting-audio.json");
const port = Number(process.env.PORT ?? 60219);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("PORT must be a valid TCP port.");
// A published Docker port can differ from the listener. Otherwise follow the actual local port.
const publicPort = process.env.PUBLIC_PORT === undefined ? undefined : Number(process.env.PUBLIC_PORT);
if (publicPort !== undefined && (!Number.isInteger(publicPort) || publicPort < 1 || publicPort > 65_535)) throw new Error("PUBLIC_PORT must be a valid TCP port.");
const strictPort = process.argv.includes("--strict-port") || publicPort !== undefined;
const bindHost = process.env.HOST ?? "127.0.0.1";
const publicHost = process.env.PUBLIC_HOST ?? "127.0.0.1";
if (!["127.0.0.1", "localhost", "[::1]"].includes(publicHost)) throw new Error("PUBLIC_HOST must be a loopback host.");
if (!["127.0.0.1", "localhost", "::1", "0.0.0.0"].includes(bindHost)) throw new Error("HOST must be a loopback address or 0.0.0.0.");
const activeServers = new Set();
let meetingAgentController;
let meetingAudioBridgeController;
let previewAgentRuntime;
let previewStudioBridge;
const previewProjects = createProjectDatabase(path.join(dataDirectory, "projects.sqlite"));
let projectDatabaseInitError;
let projectDatabaseInitSafeMessage;
try {
  await previewProjects.initialize();
} catch (error) {
  projectDatabaseInitError = error;
  projectDatabaseInitSafeMessage = projectDatabaseInitMessage(error);
  console.error("[Studio] 项目数据库初始化失败：", error);
  console.error(`[Studio] 操作建议：${projectDatabaseInitSafeMessage}`);
}

function getPreviewAgentRuntime() {
  if (!previewAgentRuntime) {
    previewAgentRuntime = createJarvisRuntime();
  }
  return previewAgentRuntime;
}

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const ALIYUN_DASHSCOPE_TTS_URL = "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer";
const DEFAULT_ALIYUN_TTS_MODEL = "cosyvoice-v3-flash";
const DEFAULT_ALIYUN_TTS_VOICE = "longanyang";
const DEFAULT_ALIYUN_SAMPLE_RATE = 24000;
const MINIMAX_TTS_URL = "https://api.minimax.io/v1/t2a_v2";
const DEFAULT_MINIMAX_TTS_MODEL = "speech-2.8-turbo";
const DEFAULT_MINIMAX_TTS_VOICE = "Wise_Woman";
const DEFAULT_MINIMAX_SAMPLE_RATE = 32000;
const VOLCENGINE_TTS_URL = "https://openspeech.bytedance.com/api/v1/tts";
const DEFAULT_VOLCENGINE_TTS_CLUSTER = "volcano_tts";
const DEFAULT_VOLCENGINE_TTS_VOICE = "BV700_streaming";
const DEFAULT_VOLCENGINE_SAMPLE_RATE = 24000;
const JARVIS_PREVIEW_PORTS = new Set(["54643", "60218", "60219", "60223", "60243", "60244", "60444"]);
const PREVIEW_MODEL_TOOL_CALL_MARKER = "JARVIS_TOOL_CALL:";
const MAX_PREVIEW_CONTROLLED_MODEL_TOOL_CALLS = 2;
const PREVIEW_MEDIA_WORKFLOW_INTAKE_STEP_ID = "media_workflow_intake";
const PREVIEW_MEDIA_WORKFLOW_DESIGN_STEP_ID = "media_workflow_design";
const PREVIEW_MEDIA_WORKFLOW_REPAIR_STEP_ID = "media_workflow_repair";
const PREVIEW_WAN_VIDEO_TASKS = ["t2v-A14B", "i2v-A14B", "ti2v-5B", "s2v-14B", "animate-14B"];
const PREVIEW_WAN_TASK_GUIDE = {
  "t2v-A14B": "Text-to-video from a prompt; use when no reference image/audio/character motion source is required.",
  "i2v-A14B": "Image-to-video from a reference image plus optional prompt; output aspect follows the input image.",
  "ti2v-5B": "Hybrid text-image-to-video 5B model; efficient 720P path that can run as text-only or image-conditioned.",
  "s2v-14B": "Speech-to-video with reference image, audio or TTS text, and optional pose video.",
  "animate-14B": "Character animation or replacement from preprocessed source video and character/reference assets."
};
const PREVIEW_WAN_TASK_MODEL = {
  "t2v-A14B": "Wan2.2-T2V-A14B",
  "i2v-A14B": "Wan2.2-I2V-A14B",
  "ti2v-5B": "Wan2.2-TI2V-5B",
  "s2v-14B": "Wan2.2-S2V-14B",
  "animate-14B": "Wan2.2-Animate-14B"
};
const PREVIEW_WAN_TASK_SIZES = {
  "t2v-A14B": ["1280*720", "720*1280", "832*480", "480*832"],
  "i2v-A14B": ["1280*720", "720*1280", "832*480", "480*832"],
  "ti2v-5B": ["1280*704", "704*1280"],
  "s2v-14B": ["1024*704", "704*1024", "1280*720", "720*1280", "832*480", "480*832", "1280*704", "704*1280"],
  "animate-14B": ["1280*720", "720*1280"]
};
const PREVIEW_WAN_S2V_HINTS = ["\u8bed\u97f3", "\u97f3\u9891", "\u8bf4\u8bdd", "\u5531\u6b4c", "\u914d\u97f3", "\u53e3\u64ad"];
const PREVIEW_WAN_ANIMATE_HINTS = ["\u89d2\u8272\u52a8\u753b", "\u4eba\u7269\u66ff\u6362", "\u52a8\u4f5c\u8fc1\u79fb", "\u59ff\u6001\u9a71\u52a8"];
const PREVIEW_WAN_TI2V_HINTS = ["\u6587\u56fe\u751f\u89c6\u9891", "\u56fe\u6587\u751f\u89c6\u9891", "\u6d88\u8d39\u7ea7\u663e\u5361"];
const PREVIEW_WAN_I2V_HINTS = ["\u56fe\u751f\u89c6\u9891", "\u53c2\u8003\u56fe", "\u9996\u5e27", "\u5c3e\u5e27"];
const EMPTY_SKILLS = {
  registry: {
    records: []
  },
  chain: []
};
const APP_ALIASES = new Map([
  ["\u8bb0\u4e8b\u672c", "notepad.exe"],
  ["notepad", "notepad.exe"],
  ["\u8ba1\u7b97\u5668", "calc.exe"],
  ["calculator", "calc.exe"],
  ["\u8d44\u6e90\u7ba1\u7406\u5668", "explorer.exe"],
  ["\u6587\u4ef6\u7ba1\u7406\u5668", "explorer.exe"],
  ["explorer", "explorer.exe"],
  ["\u6d4f\u89c8\u5668", "msedge"],
  ["edge", "msedge"],
  ["microsoft edge", "msedge"],
  ["chrome", "chrome"],
  ["\u8c37\u6b4c\u6d4f\u89c8\u5668", "chrome"],
  ["vscode", "code"],
  ["vs code", "code"],
  ["visual studio code", "code"],
  ["dingtalk", "dingtalk"],
  ["ding talk", "dingtalk"],
  ["\u9489\u9489", "dingtalk"],
  ["open_dingtalk", "dingtalk"],
  ["_dingtalk", "dingtalk"]
]);
const DESTRUCTIVE_PREFIXES = ["鍒犻櫎", "绉诲姩", "澶嶅埗", "鍏抽棴", "delete", "remove", "move", "copy", "close", "鎵ц", "execute"];
const MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".ico", "image/x-icon"]
]);

const {
  sendStudioWorkflowEvent, handleAgentProgressUpgrade, sendAgentProgress, handleAgentProgress
} = createProgressChannels();

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function firstDefinedString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return undefined;
}

function numberFromUnknown(value, fallback) {
  const numericValue = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(numericValue) ? numericValue : fallback;
}

function mimeTypeForAudioFormat(format) {
  switch (format) {
    case "wav":
      return "audio/wav";
    case "pcm":
      return "audio/L16";
    case "opus":
    case "ogg_opus":
      return "audio/ogg";
    case "mp3":
    default:
      return "audio/mpeg";
  }
}

function base64AudioDataUrl(value, format) {
  return value.startsWith("data:") ? value : `data:${mimeTypeForAudioFormat(format)};base64,${value}`;
}

function hexAudioDataUrl(value, format) {
  return base64AudioDataUrl(Buffer.from(value, "hex").toString("base64"), format);
}

function minimaxPitchFromRatio(pitch) {
  return Math.max(-12, Math.min(12, Math.round((pitch - 1) * 12)));
}

function minimaxAudioFormat(format) {
  return format === "wav" || format === "pcm" ? format : "mp3";
}

function volcengineAudioEncoding(format) {
  return format === "opus" ? "ogg_opus" : format;
}

function createRequestId() {
  return globalThis.crypto?.randomUUID?.() ?? `jarvis_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function aspectRatioFromUnknown(value) {
  return value === "9:16" || value === "1:1" ? value : "16:9";
}

function recordFromUnknown(value) {
  return value && typeof value === "object" ? value : undefined;
}

function stringFromUnknown(value) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function providerErrorMessageFromBody(body, fallback = "") {
  const trimmedBody = body.trim();
  if (!trimmedBody) {
    return fallback;
  }

  try {
    const record = JSON.parse(trimmedBody);
    const source = record?.error && typeof record.error === "object" ? record.error : record;
    const message = firstDefinedString(source?.message, source?.error_description);
    const type = firstDefinedString(source?.type);
    const code = firstDefinedString(source?.code);
    const metadata = [type ? `type: ${type}` : "", code ? `code: ${code}` : ""].filter(Boolean).join(", ");

    if (message) {
      return metadata ? `${message} (${metadata})` : message;
    }
  } catch {
    // Keep the raw body below; many relays return plain text errors.
  }

  return trimmedBody;
}

function isUpstreamAuthenticationFailure(status, message) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("upstream authentication failed") ||
    normalized.includes("upstream auth failed") ||
    (normalized.includes("upstream_error") && normalized.includes("auth")) ||
    ((status === 401 || status === 403) && normalized.includes("authentication"))
  );
}

function isInsufficientBalanceFailure(status, message) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("insufficient account balance") ||
    normalized.includes("insufficient_account_balance") ||
    normalized.includes("insufficient balance") ||
    normalized.includes("insufficient_balance") ||
    normalized.includes("insufficient_quota") ||
    normalized.includes("insufficient quota") ||
    normalized.includes("quota exceeded") ||
    normalized.includes("quota_exceeded") ||
    normalized.includes("浣欓涓嶈冻") ||
    normalized.includes("璐︽埛浣欓") ||
    (status === 403 && (normalized.includes("billing") || normalized.includes("balance") || normalized.includes("quota")))
  );
}

function formatProviderErrorResponseText(status, statusText, body, locale) {
  void locale;
  const message = providerErrorMessageFromBody(body, statusText ?? "");
  const statusLabel = typeof status === "number" ? ` ${status}` : "";

  if (isInsufficientBalanceFailure(status, message)) {
    return `AI service returned${statusLabel}: ${message || "provider_error"}. The relay or upstream model account has insufficient balance. Recharge the account, switch to another API Key/account, or choose a provider with available quota.`;
  }

  if (isUpstreamAuthenticationFailure(status, message)) {
    return `AI service returned${statusLabel}: ${message || "provider_error"}. The relay accepted the request, but upstream model authentication failed. Check the relay account/API Key, upstream provider credentials, model/channel availability, or contact the relay administrator.`;
  }

  return `AI service returned${statusLabel}: ${message || "provider_error"}`;
}
function previewShouldForceMediaWorkflow(request) {
  const message = String(request?.message ?? "").trim();
  return (
    /(?:\u751f\u6210|\u521b\u5efa|\u8bbe\u8ba1|\u7f16\u6392).{0,20}(?:\u5de5\u4f5c\u6d41|\u6d41\u7a0b)/u.test(message) ||
    /(?:\u89c6\u9891|\u77ed\u7247|\u5f71\u7247|\u5a92\u4f53).{0,40}(?:\u5de5\u4f5c\u6d41|\u6d41\u7a0b|\u751f\u6210|\u521b\u4f5c|\u7f16\u6392)/u.test(message) ||
    /(?:鐢熸垚|鍒涘缓|鏂板缓|鎼缓|鐢粅璁捐|缂栨帓|瑙勫垝).{0,24}(?:宸ヤ綔娴亅娴佺▼)/u.test(message) ||
    /(?:宸ヤ綔娴亅娴佺▼).{0,24}(?:鐢熸垚|鍒涘缓|鏂板缓|鎼缓|鐢粅璁捐|缂栨帓|瑙勫垝)/u.test(message) ||
    /\b(?:generate|create|build|draft|draw|orchestrate|plan)\b.{0,48}\b(?:workflow|pipeline)\b/i.test(message) ||
    /\b(?:workflow|pipeline)\b.{0,48}\b(?:generate|create|build|draft|draw|orchestrate|plan)\b/i.test(message)
  );
}

function previewDispatchKindForNeeds({ needsMediaWorkflow, needsTerminal, needsSearch }) {
  if (needsMediaWorkflow) {
    return "media_workflow";
  }

  if (needsTerminal) {
    return "terminal_action";
  }


  if (needsSearch) {
    return "research_then_answer";
  }

  return "direct_answer";
}

function previewDispatchReason(kind) {
  switch (kind) {
    case "media_workflow":
      return "The request is a complete media/video workflow goal, so the root model should run the backend agent loop.";
    case "terminal_action":
      return "The request is an explicit safe shell/development command.";
    case "research_then_answer":
      return "The answer depends on current or external information, so gather context before responding.";
    case "direct_answer":
    default:
      return "No external action is required; answer directly with the main model.";
  }
}

function previewDispatchDecision(request) {
  const message = String(request?.message ?? "");
  const needsMediaWorkflow = previewShouldForceMediaWorkflow(request);
  const terminalCommand = terminalCommandFromMessage(message);
  const needsTerminal = shouldUseTerminalCommand(message) && Boolean(terminalCommand);
  const needsSearch = !needsMediaWorkflow && !needsTerminal && shouldSearchWeb(message);
  const kind = previewDispatchKindForNeeds({
    needsMediaWorkflow,
    needsTerminal,
    needsSearch
  });

  return {
    kind,
    title: message,
    reason: previewDispatchReason(kind),
    needsMediaWorkflow,
    needsTerminal,
    needsSearch,
    terminalCommand: needsTerminal ? terminalCommand : null,
    mediaInput: needsMediaWorkflow ? previewMediaWorkflowInputFromRequest(request) : null
  };
}

function previewMediaWorkflowInputFromRequest(request) {
  const prompt = String(request?.message ?? "").trim() || "Untitled media workflow";
  const wanTaskHint = previewWanVideoTaskHintFromText(prompt);
  return {
    goal: {
      prompt,
      durationSeconds: 6,
      aspectRatio: "16:9",
      maxAttempts: 2,
      budgetCents: 200,
      wanTaskHint
    }
  };
}

function previewWanVideoTaskHintFromText(value) {
  const text = String(value ?? "").toLowerCase();
  const hasHint = hints => hints.some(hint => text.includes(hint));
  if (/\b(speech|voice|audio|talking|singing|tts)\b/u.test(text) || hasHint(PREVIEW_WAN_S2V_HINTS)) {
    return "s2v-14B";
  }
  if (/\b(animate|animation|replace character|character replacement|pose driven|motion transfer)\b/u.test(text) || hasHint(PREVIEW_WAN_ANIMATE_HINTS)) {
    return "animate-14B";
  }
  if (/\b(ti2v|text-image-to-video|text image to video|hybrid|4090|consumer gpu)\b/u.test(text) || hasHint(PREVIEW_WAN_TI2V_HINTS)) {
    return "ti2v-5B";
  }
  if (/\b(i2v|image-to-video|image to video|reference image|first frame|last frame)\b/u.test(text) || hasHint(PREVIEW_WAN_I2V_HINTS)) {
    return "i2v-A14B";
  }
  return "t2v-A14B";
}

function previewWanSizeHint(task, aspectRatio) {
  if (task === "ti2v-5B") {
    return aspectRatio === "9:16" ? "704*1280" : "1280*704";
  }
  if (task === "s2v-14B") {
    return aspectRatio === "9:16" ? "704*1024" : "1024*704";
  }
  if (aspectRatio === "9:16") {
    return "720*1280";
  }
  if (aspectRatio === "1:1") {
    return task === "animate-14B" ? "1280*720" : "832*480";
  }
  return "1280*720";
}

function previewWanCanonicalSpec(mediaInput) {
  const goal = recordFromUnknown(mediaInput?.goal) ?? {};
  const task = stringFromUnknown(goal.wanTaskHint) ?? previewWanVideoTaskHintFromText(goal.prompt);
  return {
    family: "Wan2.2",
    task,
    model: PREVIEW_WAN_TASK_MODEL[task] ?? PREVIEW_WAN_TASK_MODEL["t2v-A14B"],
    sizeHint: previewWanSizeHint(task, goal.aspectRatio),
    supportedTasks: PREVIEW_WAN_VIDEO_TASKS,
    supportedSizes: PREVIEW_WAN_TASK_SIZES[task] ?? PREVIEW_WAN_TASK_SIZES["t2v-A14B"],
    inputs: {
      prompt: stringFromUnknown(goal.prompt) ?? "",
      requiredByTask:
        task === "t2v-A14B"
          ? ["prompt"]
          : task === "i2v-A14B"
            ? ["image"]
            : task === "ti2v-5B"
              ? ["prompt", "optional image"]
              : task === "s2v-14B"
                ? ["image", "audio or tts_text"]
                : ["preprocessed src_root_path"]
    },
    generation: {
      durationSeconds: goal.durationSeconds,
      aspectRatio: goal.aspectRatio,
      style: goal.style,
      maxAttempts: goal.maxAttempts,
      budgetCents: goal.budgetCents
    }
  };
}

function previewWanCapabilityPolicyLines(mediaInput) {
  return [
    "Wan2.2 capability contract:",
    `Available Wan tasks: ${PREVIEW_WAN_VIDEO_TASKS.join(", ")}.`,
    ...PREVIEW_WAN_VIDEO_TASKS.map(task => `- ${task}: ${PREVIEW_WAN_TASK_GUIDE[task]} Supported sizes: ${PREVIEW_WAN_TASK_SIZES[task].join(", ")}.`),
    "You must choose exactly one Wan task based on the user's actual inputs and missing inputs; do not blindly choose t2v when an image, audio, pose, or character replacement intent is present.",
    "Include a top-level `wan` object in Structured output. It is an execution spec, not a fixed workflow template.",
    "The `wan` object must include: family, task, model, size, inputs, promptExtend, inference, commandPreview, missingInputs[], and rationale.",
    "Use Wan argument names where relevant: ckpt_dir, prompt, image, audio, pose_video, src_root_path, size, frame_num, sample_steps, sample_shift, sample_guide_scale, base_seed, offload_model, convert_model_dtype, t5_cpu, dit_fsdp, t5_fsdp, ulysses_size.",
    "Set commandPreview to a safe dry command string that mirrors Wan2.2 generate.py usage, but do not execute it.",
    "Still design workflow.nodes and workflow.edges yourself. Wan task selection is a capability decision, not a node template.",
    mediaInput ? `Wan canonical hints: ${JSON.stringify(previewWanCanonicalSpec(mediaInput))}` : ""
  ].filter(Boolean);
}

function previewWanStructuredOutputContractLines() {
  return [
    "Structured output shape:",
    "{",
    '  "workflow": { "id": "...", "title": "...", "goal": {...}, "nodes": [...], "edges": [...], "wan": {...} },',
    '  "wan": { "family": "Wan2.2", "task": "t2v-A14B|i2v-A14B|ti2v-5B|s2v-14B|animate-14B", "model": "...", "size": "...", "inputs": {...}, "promptExtend": {...}, "inference": {...}, "commandPreview": "...", "missingInputs": [], "rationale": "..." },',
    '  "attempts": [], "artifacts": [], "totalCostCents": 0, "stopReason": "drafted"',
    "}",
    "If required Wan inputs are missing, still return workflow.nodes and set wan.missingInputs with the exact missing assets instead of inventing local file paths."
  ];
}

function createPreviewAgentPlan(request, dispatch = previewDispatchDecision(request)) {
  const steps = [];

  if (dispatch.needsTerminal) {
    steps.push({
      id: "terminal_run",
      agentId: "code_agent",
      toolName: "terminal.run",
      requiredCapabilities: ["code"],
      input: {
        command: dispatch.terminalCommand ?? terminalCommandFromMessage(request.message)
      }
    });
  }

  if (dispatch.needsSearch) {
    steps.push({
      id: "web_search",
      agentId: "research_agent",
      toolName: "web_search",
      requiredCapabilities: ["research"],
      input: {
        query: request.message,
        locale: request.locale
      }
    });
  }

  if (dispatch.kind === "media_workflow") {
    steps.push({
      id: PREVIEW_MEDIA_WORKFLOW_INTAKE_STEP_ID,
      agentId: "root_agent",
      toolName: "ask_model",
      requiredCapabilities: ["chat", "synthesis"],
      input: request
    });
  } else if (dispatch.kind === "direct_answer" || dispatch.kind === "research_then_answer") {
    steps.push({
      id: "ask_model",
      agentId: "root_agent",
      toolName: "ask_model",
      requiredCapabilities: ["chat", "synthesis"],
      input: request
    });
  }

  return {
    intent: "agent_conversation_task",
    title: dispatch.title,
    requiredCapabilities: ["chat", "synthesis"],
    complexity: dispatch.kind === "direct_answer" ? "light" : "medium",
    steps,
    verification: {
      agentId: "verifier_agent",
      requiredCapabilities: ["verify"]
    }
  };
}

function formatWebSearchResultForModel(result) {
  if (!result) {
    return "";
  }

  const lines = [
    "Live search observation:",
    result.summary,
    ...(result.results ?? []).map((item, index) =>
      [
        `${index + 1}. ${item.title}`,
        `URL: ${item.url}`,
        item.source ? `Source: ${item.source}` : "",
        item.publishedAt ? `Published: ${item.publishedAt}` : "",
        item.snippet ? `Snippet: ${item.snippet}` : ""
      ]
        .filter(Boolean)
        .join("\n")
    )
  ].filter(Boolean);

  return lines.join("\n");
}

function requestWithPreviewObservationContext(request, observations) {
  const contextLines = observations
    .filter(observation => observation.toolName !== "ask_model")
    .map(observation =>
      [
        `Tool: ${observation.toolName}`,
        `Status: ${observation.ok ? "ok" : "failed"}`,
        observation.summary ? `Summary: ${observation.summary}` : "",
        observation.error ? `Error: ${observation.error}` : "",
        observation.output ? `Output: ${JSON.stringify(observation.output).slice(0, 4000)}` : ""
      ]
        .filter(Boolean)
        .join("\n")
    );

  if (contextLines.length === 0) {
    return request;
  }

  return {
    ...request,
    message: `${request.message}\n\nTool observations:\n${contextLines.join("\n\n")}\n\nUse the observations above to answer the user.`
  };
}

function requestWithPreviewMediaWorkflowGenerationPolicy(request, dispatch) {
  if (dispatch.kind !== "media_workflow") {
    return request;
  }

  return {
    ...request,
    message: [
      request.message,
      "Media workflow generation policy:",
      "Autonomously design the video workflow with the configured model. Do not call or simulate a media_workflow wrapper tool.",
      "Do not use, reuse, or infer any fixed template. There is no required stage list; choose the workflow nodes and edges yourself for this request.",
      "Do not default to any legacy linear video pipeline or add template/reuse nodes unless the user explicitly asks for those exact concepts.",
      ...previewWanCapabilityPolicyLines(dispatch.mediaInput),
      "Return a concise user-facing summary, then include a machine-readable JSON object after the exact label `Structured output:`.",
      "The JSON object must include workflow.id, workflow.title, workflow.goal, workflow.nodes[], and workflow.edges[]. Optional top-level fields: attempts[], artifacts[], totalCostCents, stopReason.",
      "Each workflow node must include id, title, kind, and may include detail, prompt, status, or metadata. Each edge must include from and to.",
      ...previewWanStructuredOutputContractLines(),
      dispatch.mediaInput ? `Canonical requirements: ${JSON.stringify(dispatch.mediaInput)}` : ""
    ]
      .filter(Boolean)
      .join("\n\n")
  };
}

function previewObservationText(observation) {
  const output = recordFromUnknown(observation?.output);
  return stringFromUnknown(output?.text) ?? String(observation?.summary ?? "");
}

function previewBalancedJsonFromText(text) {
  const value = String(text ?? "");
  const candidates = [];
  const starts = [...value.matchAll(/[{\[]/g)].map(match => match.index ?? -1).filter(index => index >= 0);

  for (const startIndex of starts) {
    const opener = value[startIndex];
    const closer = opener === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let index = startIndex; index < value.length; index += 1) {
      const char = value[index];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === "\"") {
          inString = false;
        }
        continue;
      }

      if (char === "\"") {
        inString = true;
      } else if (char === opener) {
        depth += 1;
      } else if (char === closer) {
        depth -= 1;
        if (depth === 0) {
          candidates.push(value.slice(startIndex, index + 1));
          break;
        }
      }
    }
  }

  return candidates;
}

function previewValueHasWorkflowNodes(value) {
  const record = recordFromUnknown(value);
  if (!record) {
    return false;
  }

  const workflow = recordFromUnknown(record.workflow);
  const output = recordFromUnknown(record.output);
  return (
    (Array.isArray(record.nodes) && record.nodes.length > 0) ||
    (Array.isArray(workflow?.nodes) && workflow.nodes.length > 0) ||
    previewValueHasWorkflowNodes(record.plan) ||
    previewValueHasWorkflowNodes(output?.workflow) ||
    previewValueHasWorkflowNodes(output?.plan)
  );
}

function previewMediaWorkflowTextHasNodes(text) {
  const value = String(text ?? "");
  if (!/"workflow"\s*:|"nodes"\s*:/i.test(value)) {
    return false;
  }

  for (const candidate of previewBalancedJsonFromText(value)) {
    try {
      if (previewValueHasWorkflowNodes(JSON.parse(candidate))) {
        return true;
      }
    } catch {
      // Keep scanning later JSON candidates.
    }
  }

  return false;
}

function formatPreviewMediaWorkflowObservations(observations) {
  const mediaObservations = observations.filter(observation =>
    [
      PREVIEW_MEDIA_WORKFLOW_INTAKE_STEP_ID,
      PREVIEW_MEDIA_WORKFLOW_DESIGN_STEP_ID,
      PREVIEW_MEDIA_WORKFLOW_REPAIR_STEP_ID
    ].includes(observation.stepId)
  );

  if (!mediaObservations.length) {
    return "";
  }

  return [
    "Previous media workflow observations:",
    ...mediaObservations.map((observation, index) =>
      [
        `${index + 1}. ${observation.stepId}`,
        `ok: ${observation.ok}`,
        `summary: ${observation.summary}`,
        observation.error ? `error: ${observation.error}` : "",
        `output: ${previewObservationText(observation).slice(0, 3000)}`
      ]
        .filter(Boolean)
        .join("\n")
    )
  ].join("\n\n");
}

function requestWithPreviewMediaWorkflowStepPolicy(request, dispatch, stepId, observations) {
  if (dispatch.kind !== "media_workflow") {
    return request;
  }

  const canonicalRequirements = dispatch.mediaInput ? `Canonical requirements: ${JSON.stringify(dispatch.mediaInput)}` : "";
  const previousObservations = formatPreviewMediaWorkflowObservations(observations);
  const baseRules = [
    "Do not use, reuse, or infer any fixed video template.",
    "Do not call or simulate a media_workflow wrapper tool.",
    "Do not output legacy script, shot-list, or template fields.",
    "Preserve the user's original intent; choose structure only from reasoning about this request.",
    ...previewWanCapabilityPolicyLines(dispatch.mediaInput)
  ];

  if (stepId === PREVIEW_MEDIA_WORKFLOW_INTAKE_STEP_ID) {
    return {
      ...request,
      message: [
        request.message,
        "Media workflow agent step: intake",
        "You are root_agent. Understand the user's one-line request before designing anything.",
        "Return a concise requirement analysis: goal, constraints, missing information if any, risks, and the most likely Wan task. Do not create workflow nodes in this step.",
        canonicalRequirements,
        ...baseRules
      ]
        .filter(Boolean)
        .join("\n\n")
    };
  }

  const repair = stepId === PREVIEW_MEDIA_WORKFLOW_REPAIR_STEP_ID;
  return {
    ...request,
    message: [
      request.message,
      `Media workflow agent step: ${repair ? "repair" : "design"}`,
      repair
        ? "The previous model output did not contain renderable workflow.nodes. Produce a corrected final workflow now."
        : "Use the intake observation to design the actual video workflow now.",
      previousObservations,
      "Return a concise user-facing summary, then include a machine-readable JSON object after the exact label `Structured output:`.",
      "The JSON object must include workflow.id, workflow.title, workflow.goal, workflow.nodes[], and workflow.edges[]. Optional top-level fields: attempts[], artifacts[], totalCostCents, stopReason.",
      "Each workflow node must include id, title, kind, and may include detail, prompt, status, or metadata. Each edge must include from and to.",
      ...previewWanStructuredOutputContractLines(),
      canonicalRequirements,
      ...baseRules
    ]
      .filter(Boolean)
      .join("\n\n")
  };
}

function parsePreviewControlledModelToolRequest(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed.startsWith(PREVIEW_MODEL_TOOL_CALL_MARKER)) {
    return {
      kind: "none"
    };
  }

  const payload = trimmed.slice(PREVIEW_MODEL_TOOL_CALL_MARKER.length).trim();
  if (!payload || /\r?\n/.test(payload)) {
    return {
      kind: "invalid",
      summary: "model tool request was blocked: control payload must be a single JSON object.",
      error: "model_tool_schema_invalid"
    };
  }

  try {
    const record = recordFromUnknown(JSON.parse(payload));
    if (!record) {
      return {
        kind: "invalid",
        summary: "model tool request was blocked: control payload must be an object.",
        error: "model_tool_schema_invalid"
      };
    }

    if (record.type !== undefined && record.type !== "tool_call") {
      return {
        kind: "invalid",
        summary: "model tool request was blocked: unsupported control payload type.",
        error: "model_tool_schema_invalid"
      };
    }

    const toolName = stringFromUnknown(record.toolName);
    const input = recordFromUnknown(record.input);
    if (!toolName || !input) {
      return {
        kind: "invalid",
        summary: "model tool request was blocked: toolName and input are required.",
        error: "model_tool_schema_invalid"
      };
    }

    return {
      kind: "valid",
      request: {
        toolName,
        input
      }
    };
  } catch {
    return {
      kind: "invalid",
      summary: "model tool request was blocked: control payload is not valid JSON.",
      error: "model_tool_schema_invalid"
    };
  }
}

function previewControlledModelToolsForDispatch(dispatch) {
  if (dispatch.kind === "research_then_answer") {
    return ["web_search"];
  }

  return [];
}

function requestWithPreviewControlledToolPolicy(request, dispatch, remainingToolCalls) {
  const allowedTools = previewControlledModelToolsForDispatch(dispatch);
  if (allowedTools.length === 0 || remainingToolCalls <= 0) {
    return request;
  }

  return {
    ...request,
    message: [
      request.message,
      "Runtime controlled tool policy:",
      `Available model-requested tools: ${allowedTools.join(", ")}.`,
      "If the current observations are insufficient, respond with exactly one control line and no other text:",
      `${PREVIEW_MODEL_TOOL_CALL_MARKER}{"toolName":"web_search","input":{"query":"search terms"}}`,
      `Use at most ${remainingToolCalls} more tool request(s); otherwise answer normally.`
    ].join("\n\n")
  };
}

function previewBlockedModelToolObservation(requestedToolName, summary, error = "model_tool_not_allowed") {
  return {
    toolName: "model_tool_request",
    summary,
    error,
    output: {
      requestedToolName
    }
  };
}

function previewControlledObservationToolResult(observation) {
  return previewAgentToolResult(
    `Controlled tool: ${observation.toolName}`,
    [
      observation.summary ? `Summary: ${observation.summary}` : "",
      observation.error ? `Error: ${observation.error}` : "",
      observation.output ? `Output:\n${fullPreviewJson(observation.output)}` : ""
    ]
      .filter(Boolean)
      .join("\n")
  );
}

function stripPreviewControlledToolPolicyLeak(text) {
  const policyIndex = String(text ?? "").indexOf("Runtime controlled tool policy:");
  if (policyIndex < 0) {
    return text;
  }

  return text.slice(0, policyIndex).trimEnd();
}

function responseWithPreviewControlledObservations(response, controlledObservations) {
  const cleanedResponse = {
    ...response,
    text: stripPreviewControlledToolPolicyLeak(response.text)
  };

  if (controlledObservations.length === 0) {
    return cleanedResponse;
  }

  return {
    ...cleanedResponse,
    toolResults: [
      ...controlledObservations.map(previewControlledObservationToolResult),
      ...(cleanedResponse.toolResults ?? [])
    ]
  };
}

function previewControlledToolStepId(toolName, index) {
  return `ask_model:controlled_tool:${toolName}:${index}`;
}

function isPreviewControlledToolStep(stepId) {
  return String(stepId ?? "").startsWith("ask_model:controlled_tool:");
}

function previewAskModelFollowUpStep(index, request) {
  return {
    id: `ask_model:follow_up:${index}`,
    agentId: "root_agent",
    toolName: "ask_model",
    requiredCapabilities: ["chat", "synthesis"],
    input: request
  };
}

function normalizePreviewControlledWebSearchInput(toolRequest, request) {
  const query = stringFromUnknown(toolRequest.input?.query);
  if (!query) {
    return null;
  }

  const locale = toolRequest.input?.locale === "zh" || toolRequest.input?.locale === "en" ? toolRequest.input.locale : request.locale;
  return {
    query: query.slice(0, 1000),
    locale
  };
}

function previewAgentToolResult(label, content, data) {
  return {
    label,
    content: typeof content === "string" ? content : JSON.stringify(content, null, 2),
    ...(data === undefined ? {} : { data })
  };
}

function compactPreviewJson(value, limit = 600) {
  const text = JSON.stringify(value, null, 2);
  return text.length > limit ? `${text.slice(0, limit)}\n...` : text;
}

function fullPreviewJson(value) {
  return JSON.stringify(value, null, 2);
}

function previewStepInputText(input) {
  if (typeof input === "string") {
    return input;
  }

  const record = recordFromUnknown(input);
  if (!record) {
    return input === undefined ? "" : String(input);
  }

  const goal = recordFromUnknown(record.goal);
  const parts = [
    stringFromUnknown(record.command) ? `command: ${stringFromUnknown(record.command)}` : "",
    stringFromUnknown(record.query) ? `query: ${stringFromUnknown(record.query)}` : "",
    stringFromUnknown(record.message) ? `message: ${stringFromUnknown(record.message)}` : "",
    stringFromUnknown(goal?.prompt) ? `goal: ${stringFromUnknown(goal?.prompt)}` : ""
  ].filter(Boolean);

  return parts.length > 0 ? parts.join("\n") : compactPreviewJson(input);
}

function previewPlanLine(step, index) {
  const inputText = previewStepInputText(step.input);
  return [
    `${index + 1}. ${step.agentId} -> ${step.toolName}${step.id ? ` (${step.id})` : ""}`,
    inputText ? `   Input: ${inputText.replace(/\n/g, "\n   ")}` : ""
  ]
    .filter(Boolean)
    .join("\n");
}

function formatPreviewObservationOutput(observation, step) {
  const output = observation.output;
  const outputRecord = recordFromUnknown(output);
  const stepInput = step ? previewStepInputText(step.input) : "";
  const lines = [
    step ? `Planned step: ${step.agentId} -> ${step.toolName}${step.id ? ` (${step.id})` : ""}` : "",
    stepInput ? `Requested input:\n${stepInput}` : "",
    observation.summary ? `Summary: ${observation.summary}` : "",
    observation.error ? `Error: ${observation.error}` : ""
  ];

  if (!outputRecord) {
    if (output !== undefined) {
      lines.push(`Output:\n${String(output)}`);
    }
    return lines.filter(Boolean).join("\n");
  }

  const stdout = stringFromUnknown(outputRecord.stdout) || stringFromUnknown(outputRecord.output);
  const stderr = stringFromUnknown(outputRecord.stderr);
  const message = stringFromUnknown(outputRecord.message);
  const action = stringFromUnknown(outputRecord.action);
  const target = stringFromUnknown(outputRecord.target);
  const command = stringFromUnknown(outputRecord.command);
  const cwd = stringFromUnknown(outputRecord.cwd);
  const status = stringFromUnknown(outputRecord.status);
  const text = stringFromUnknown(outputRecord.text);

  lines.push(
    status ? `Status: ${status}` : "",
    action ? `Action: ${action}` : "",
    target ? `Target:\n${target}` : "",
    command ? `Command:\n${command}` : "",
    cwd ? `CWD: ${cwd}` : "",
    message && message !== observation.summary ? `Message: ${message}` : "",
    typeof outputRecord.exitCode === "number" ? `Exit code: ${outputRecord.exitCode}` : "",
    stdout ? stdout : "",
    stderr ? `STDERR:\n${stderr}` : "",
    text && text !== observation.summary ? `Text:\n${text}` : ""
  );

  if (!action && !command && !stdout && !stderr && !text && !message) {
    lines.push(`Structured output:\n${fullPreviewJson(outputRecord)}`);
  }

  return lines.filter(Boolean).join("\n");
}

function previewToolResultsFromRun(plan, observations) {
  const stepById = new Map(plan.steps.map(step => [step.id, step]));
  return [
    previewAgentToolResult(
      "Agent plan",
      plan.steps.map((step, index) => previewPlanLine(step, index)).join("\n")
    ),
    ...observations.map(observation =>
      [
        PREVIEW_MEDIA_WORKFLOW_INTAKE_STEP_ID,
        PREVIEW_MEDIA_WORKFLOW_DESIGN_STEP_ID,
        PREVIEW_MEDIA_WORKFLOW_REPAIR_STEP_ID
      ].includes(observation.stepId)
        ? previewAgentToolResult(
            `Agent loop: ${observation.stepId}`,
            [
              `Agent: ${observation.agentId}`,
              `Tool: ${observation.toolName}`,
              `Status: ${observation.ok ? "completed" : "failed"}`,
              observation.stepId === PREVIEW_MEDIA_WORKFLOW_DESIGN_STEP_ID ||
              observation.stepId === PREVIEW_MEDIA_WORKFLOW_REPAIR_STEP_ID
                ? previewMediaWorkflowTextHasNodes(previewObservationText(observation))
                  ? "workflow.nodes detected"
                  : "workflow.nodes missing"
                : "",
              `Summary: ${observation.summary}`,
              observation.error ? `Error: ${observation.error}` : ""
            ]
              .filter(Boolean)
              .join("\n"),
            observation.output
          )
        : previewAgentToolResult(
            `${observation.toolName} ${observation.ok ? "completed" : "failed"}`,
            formatPreviewObservationOutput(observation, stepById.get(observation.stepId)),
            observation.output
          )
    )
  ];
}

function responseFromTerminalResult(result) {
  const output = [result.stdout ? `STDOUT:\n${result.stdout.trim()}` : "", result.stderr ? `STDERR:\n${result.stderr.trim()}` : ""]
    .filter(Boolean)
    .join("\n\n");
  return {
    text: [
      result.ok ? "Terminal command completed." : "Terminal command failed.",
      `Command: ${result.command}`,
      `CWD: ${result.cwd}`,
      typeof result.exitCode === "number" ? `Exit code: ${result.exitCode}` : "",
      output
    ]
      .filter(Boolean)
      .join("\n"),
    configured: true,
    ...(result.ok ? {} : { error: result.error ?? "terminal_error" })
  };
}

async function runPreviewAgentLoop(request) {
  const runtime = getPreviewAgentRuntime();
  const dispatch = previewDispatchDecision(request);
  const plan = await createPreviewAgentPlan(request, dispatch);
  const requestId = stringFromUnknown(request.agentRequestId);
  let modelResponse;
  let terminalResult;
  const controlledObservations = [];
  let controlledToolCallCount = 0;
  let controlledModelRequestCount = 0;
  let askModelFollowUpCount = 0;
  const loop = runtime.createAgentLoop({
    onEvent: requestId
      ? event => {
          sendAgentProgress({
            requestId,
            event
          });
        }
      : undefined,
    planner: () => plan,
    tools: {
      web_search: async ({ input, step }) => {
        const query = stringFromUnknown(recordFromUnknown(input)?.query) ?? request.message;
        const context = await fetchSearchContext(query, request.locale, { force: true });
        const result = context
          ? {
              ok: true,
              summary: context.content,
              results: [
                {
                  title: context.label,
                  url: "jarvis://preview-search"
                }
              ]
            }
          : {
              ok: false,
              summary: "Search returned no usable result.",
              error: "empty_search_result",
              retryable: true
            };
        if (isPreviewControlledToolStep(step.id)) {
          controlledToolCallCount += 1;
          controlledObservations.push({
            toolName: "web_search",
            summary: result.summary,
            output: result,
            error: result.error
          });
        }
        return {
          ok: result.ok,
          summary: result.summary,
          output: result,
          error: result.error,
          retryable: result.retryable
        };
      },
      "terminal.run": async ({ input }) => {
        const inputRecord = recordFromUnknown(input);
        terminalResult = await runTerminalCommand(dispatch.terminalCommand ?? stringFromUnknown(inputRecord?.command) ?? "", { cwd: workspaceRoot });
        return {
          ok: terminalResult.ok,
          summary: terminalResult.ok ? "Terminal command completed." : "Terminal command failed.",
          output: terminalResult,
          error: terminalResult.error ?? (terminalResult.ok ? undefined : "terminal_error"),
          retryable: terminalResult.error === "timeout" || terminalResult.error === "spawn_failed"
        };
      },
      ask_model: async ({ input, observations, step }) => {
        const inputRecord = recordFromUnknown(input);
        const stepRequest = {
          ...request,
          ...(inputRecord ? inputRecord : {}),
          message: stringFromUnknown(inputRecord?.message) ?? request.message
        };
        const baseRequest =
          dispatch.kind === "media_workflow"
            ? requestWithPreviewMediaWorkflowStepPolicy(stepRequest, dispatch, step.id, observations)
            : requestWithPreviewMediaWorkflowGenerationPolicy(stepRequest, dispatch);
        const remainingToolCalls = MAX_PREVIEW_CONTROLLED_MODEL_TOOL_CALLS - controlledToolCallCount;
        const modelRequest = requestWithPreviewControlledToolPolicy(
          requestWithPreviewObservationContext(baseRequest, [
            ...observations,
            ...controlledObservations.filter(observation => observation.toolName !== "web_search")
          ]),
          dispatch,
          remainingToolCalls
        );
        const rawModelResponse = await askConfiguredModel(modelRequest, {
          onDelta: requestId ? delta => sendAgentProgress({
            requestId, kind: "model.delta", stepId: step.id, delta
          }) : undefined
        });
        const toolRequest = parsePreviewControlledModelToolRequest(rawModelResponse.text);

        if (toolRequest.kind === "none") {
          modelResponse = responseWithPreviewControlledObservations(rawModelResponse, controlledObservations);
          return {
            ok: Boolean(modelResponse.configured) && !modelResponse.error,
            summary: modelResponse.text?.trim() || modelResponse.error || "Model returned an empty response.",
            output: {
              text: modelResponse.text,
              model: modelResponse.model,
              configured: modelResponse.configured,
              error: modelResponse.error,
              toolResults: modelResponse.toolResults,
            },
            error: modelResponse.error,
            retryable: modelResponse.error === "network_error"
          };
        }

        controlledModelRequestCount += 1;
        if (remainingToolCalls <= 0 || controlledModelRequestCount > MAX_PREVIEW_CONTROLLED_MODEL_TOOL_CALLS) {
          controlledObservations.push(
            previewBlockedModelToolObservation(
              toolRequest.kind === "valid" ? toolRequest.request.toolName : "unknown",
              "model tool request was blocked: controlled tool call limit reached.",
              "model_tool_call_limit"
            )
          );
          modelResponse = responseWithPreviewControlledObservations(
            {
              text: "Model reached the controlled tool call limit before producing a final answer.",
              configured: false,
              model: rawModelResponse.model,
              error: "model_tool_call_limit",
            },
            controlledObservations
          );
          return {
            ok: false,
            summary: modelResponse.text?.trim() || modelResponse.error || "Model returned an empty response.",
            output: {
              text: modelResponse.text,
              model: modelResponse.model,
              configured: modelResponse.configured,
              error: modelResponse.error,
              toolResults: modelResponse.toolResults,
            },
            error: modelResponse.error,
            retryable: false
          };
        }

        if (toolRequest.kind === "invalid") {
          const controlledObservation = {
            toolName: "model_tool_request",
            summary: toolRequest.summary,
            error: toolRequest.error,
            output: {
              rawText: String(rawModelResponse.text ?? "").slice(0, 1000)
            }
          };
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary || "Model tool request was blocked.",
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        const allowedTools = previewControlledModelToolsForDispatch(dispatch);
        if (!allowedTools.includes(toolRequest.request.toolName)) {
          const controlledObservation = previewBlockedModelToolObservation(
            toolRequest.request.toolName,
            `model tool request was blocked: ${toolRequest.request.toolName} is not allowed for ${dispatch.kind}.`
          );
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary || "Model tool request was blocked.",
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        if (toolRequest.request.toolName !== "web_search") {
          const controlledObservation = previewBlockedModelToolObservation(
            toolRequest.request.toolName,
            `model tool request was blocked: ${toolRequest.request.toolName} has no controlled executor.`
          );
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary || "Model tool request was blocked.",
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        const webSearchInput = normalizePreviewControlledWebSearchInput(toolRequest.request, baseRequest);
        if (!webSearchInput) {
          const controlledObservation = {
            toolName: "web_search",
            summary: "model tool request was blocked: web_search.input.query is required.",
            error: "model_tool_schema_invalid",
            output: toolRequest.request.input
          };
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary,
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        return {
          ok: true,
          summary: `Model requested controlled tool ${toolRequest.request.toolName}.`,
          output: {
            controlledToolRequest: {
              toolName: "web_search",
              input: webSearchInput
            }
          },
          retryable: false
        };
      }
    },
    controller: ({ lastObservation }) => {
      const output = recordFromUnknown(lastObservation.output);
      const controlledToolRequest = recordFromUnknown(output?.controlledToolRequest);
      if (dispatch.kind === "media_workflow" && !lastObservation.ok) {
        return { action: "proceed" };
      }

      if (dispatch.kind === "media_workflow" && lastObservation.stepId === PREVIEW_MEDIA_WORKFLOW_INTAKE_STEP_ID) {
        return {
          action: "continue",
          summary: "Root agent observed intake and will ask the model to design workflow.nodes.",
          step: {
            id: PREVIEW_MEDIA_WORKFLOW_DESIGN_STEP_ID,
            agentId: "root_agent",
            toolName: "ask_model",
            requiredCapabilities: ["chat", "synthesis"],
            input: request
          }
        };
      }

      if (dispatch.kind === "media_workflow" && lastObservation.stepId === PREVIEW_MEDIA_WORKFLOW_DESIGN_STEP_ID) {
        const modelText = previewObservationText(lastObservation);
        if (!previewMediaWorkflowTextHasNodes(modelText)) {
          return {
            action: "continue",
            summary: "Root agent observed missing workflow.nodes and will ask the model to repair the structured output.",
            step: {
              id: PREVIEW_MEDIA_WORKFLOW_REPAIR_STEP_ID,
              agentId: "root_agent",
              toolName: "ask_model",
              requiredCapabilities: ["chat", "synthesis"],
              input: request
            }
          };
        }
      }

      if (lastObservation.toolName === "ask_model" && controlledToolRequest) {
        const toolName = stringFromUnknown(controlledToolRequest.toolName);
        const inputRecord = recordFromUnknown(controlledToolRequest.input);
        if (toolName === "web_search" && inputRecord) {
          const nextControlledToolIndex = controlledToolCallCount + 1;
          return {
            action: "continue",
            step: {
              id: previewControlledToolStepId(toolName, nextControlledToolIndex),
              agentId: "research_agent",
              toolName,
              requiredCapabilities: ["research"],
              input: inputRecord
            }
          };
        }
      }

      if (
        (lastObservation.toolName === "ask_model" && recordFromUnknown(output?.controlledToolObservation)) ||
        isPreviewControlledToolStep(lastObservation.stepId)
      ) {
        askModelFollowUpCount += 1;
        return {
          action: "continue",
          step: previewAskModelFollowUpStep(askModelFollowUpCount, request)
        };
      }

      return { action: "proceed" };
    },
    responder: ({ observations }) => {
      const output = observations[observations.length - 1]?.output;
      if (output && typeof output === "object" && typeof output.text === "string") {
        return output.text;
      }

      return observations[observations.length - 1]?.summary ?? "";
    }
  });
  const result = await loop.run({
    message: request.message,
    createdBy: "operator",
    context: {
      locale: request.locale,
      model: request.config?.model
    }
  });
  const baseResponse =
    modelResponse ??
    (terminalResult ? responseFromTerminalResult(terminalResult) : undefined) ??
    {
      text: result.finalAnswer || "Agent loop did not produce a response.",
      configured: false,
      error: result.status === "failed" ? "agent_tool_error" : "empty_response"
    };
  const agentToolResults = previewToolResultsFromRun(result.plan, result.observations);

  return {
    ...baseResponse,
    toolResults: [...agentToolResults, ...(baseResponse.toolResults ?? [])],
    agent: {
      taskId: result.taskId,
      status: result.status,
      plan: result.plan,
      observations: result.observations
    }
  };
}

function terminalCommandFromMessage(message) {
  return String(message ?? "")
    .trim()
    .replace(/^(?:terminal|shell|cmd|powershell|run command|execute command|run|execute|鎵ц鍛戒护|杩愯鍛戒护|鎵ц|杩愯)\s*/i, "")
    .trim();
}

function looksLikeTerminalCommand(command) {
  return /^(?:pnpm|npm|yarn|node|python|py|git|npx|tsc|vitest|pytest|dir|ls|Get-ChildItem|cat|type|echo)\b/i.test(
    String(command ?? "").trim()
  );
}

function shouldUseTerminalCommand(command) {
  const trimmedCommand = String(command ?? "").trim();
  if (/^(?:terminal|shell|cmd|powershell|run command|execute command|鎵ц鍛戒护|杩愯鍛戒护)\s+/i.test(trimmedCommand)) {
    return true;
  }

  const commandMatch = /^(?:run|execute|鎵ц|杩愯)\s+([\s\S]+)$/i.exec(trimmedCommand);
  return commandMatch ? looksLikeTerminalCommand(commandMatch[1] ?? "") : false;
}

function jarvisStackLauncherCommand() {
  return [
    "$env:JARVIS_SKIP_PAUSE='1'",
    "Start-Process -WindowStyle Hidden -FilePath 'tools\\restart-jarvis-stack.cmd' -WorkingDirectory (Get-Location)",
    "'Jarvis stack restart launched.'"
  ].join("\n");
}

function projectStackCommandFromMessage(command) {
  const normalizedCommand = String(command ?? "").trim().toLowerCase();
  const hasStartIntent = /^(?:start|restart|run|open|launch)\b/i.test(normalizedCommand);
  const mentionsJarvisProject = /(?:web|preview|backend|frontend|stack|jarvis|service|project|app)/i.test(normalizedCommand);
  const genericJarvisLaunchRequest = /^(?:start|restart|run|open|launch)\s+(?:jarvis|app|project|stack)$/i.test(
    normalizedCommand
  );

  return hasStartIntent && (mentionsJarvisProject || genericJarvisLaunchRequest) ? jarvisStackLauncherCommand() : undefined;
}

const TERMINAL_DESTRUCTIVE_PATTERNS = [
  /\brm\s+-rf\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-fd\b/i,
  /\bformat\b/i,
  /\bshutdown\b/i,
  /\bdel\s+\/[sq]\b/i,
  /\brmdir\s+\/s\b/i,
  /\bRemove-Item\b[\s\S]*-Recurse\b/i,
  /\bRemove-Item\b[\s\S]*-Force\b/i
];

function validateTerminalCommand(command) {
  const trimmed = String(command ?? "").trim();
  if (!trimmed) {
    return { ok: false, error: "empty_command", reason: "Command is empty." };
  }

  if (TERMINAL_DESTRUCTIVE_PATTERNS.some(pattern => pattern.test(trimmed))) {
    return {
      ok: false,
      error: "destructive_command",
      reason: "This command looks destructive. Run it manually after reviewing it."
    };
  }

  return { ok: true };
}

function terminalShellInvocation(command) {
  return process.platform === "win32"
    ? {
        file: "powershell.exe",
        args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command]
      }
    : {
        file: "/bin/sh",
        args: ["-lc", command]
      };
}

function runTerminalCommand(command, options = {}) {
  const startedAt = Date.now();
  const normalizedCommand = String(command ?? "").trim();
  const validation = validateTerminalCommand(normalizedCommand);
  const cwd = options.cwd || workspaceRoot;

  if (!validation.ok) {
    return Promise.resolve({
      ok: false,
      command: normalizedCommand,
      cwd,
      stdout: "",
      stderr: validation.reason ?? validation.error ?? "Command rejected.",
      durationMs: Date.now() - startedAt,
      error: validation.error
    });
  }

  const invocation = terminalShellInvocation(normalizedCommand);
  const timeoutMs = options.timeoutMs ?? 20_000;
  return new Promise(resolve => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(invocation.file, invocation.args, {
      cwd,
      windowsHide: true
    });
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      child.kill();
      resolve({
        ok: false,
        command: normalizedCommand,
        cwd,
        exitCode: null,
        stdout,
        stderr: stderr || `Command timed out after ${timeoutMs}ms.`,
        durationMs: Date.now() - startedAt,
        error: "timeout"
      });
    }, timeoutMs);

    child.stdout?.on("data", chunk => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", chunk => {
      stderr += String(chunk);
    });
    child.on("error", error => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        command: normalizedCommand,
        cwd,
        stdout,
        stderr: error instanceof Error ? error.message : String(error),
        durationMs: Date.now() - startedAt,
        error: "spawn_failed"
      });
    });
    child.on("close", exitCode => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      resolve({
        ok: exitCode === 0,
        command: normalizedCommand,
        cwd,
        exitCode,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt
      });
    });
  });
}

function normalizeModelConfig(value) {
  if (!value || typeof value !== "object") {
    return {};
  }

  const config = {};

  if (typeof value.baseUrl === "string" && value.baseUrl.trim()) {
    config.baseUrl = value.baseUrl.trim();
  }

  if (typeof value.model === "string" && value.model.trim()) {
    config.model = value.model.trim();
  }

  if (typeof value.apiKey === "string" && value.apiKey.trim()) {
    config.apiKey = value.apiKey.trim();
  }

  return config;
}

function hasModelConfig(config) {
  return Boolean(config.baseUrl || config.model || config.apiKey);
}

async function readSavedModelConfig() {
  try {
    const content = await fs.readFile(modelConfigPath, "utf8");
    const config = normalizeModelConfig(JSON.parse(content));
    return hasModelConfig(config) ? config : undefined;
  } catch (error) {
    if (error?.code === "ENOENT") {
      return undefined;
    }

    return undefined;
  }
}

async function saveModelConfig(config) {
  const normalizedConfig = normalizeModelConfig(config);
  await fs.writeFile(modelConfigPath, `${JSON.stringify(normalizedConfig, null, 2)}\n`, "utf8");
  return normalizedConfig;
}

async function readSavedSkillStats() {
  try {
    const content = await fs.readFile(skillStatsPath, "utf8");
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {};
    }

    return {};
  }
}

async function saveSkillStats(stats) {
  const normalizedStats = stats && typeof stats === "object" ? stats : {};
  await fs.writeFile(skillStatsPath, `${JSON.stringify(normalizedStats, null, 2)}\n`, "utf8");
  return normalizedStats;
}

function normalizeSkills(value) {
  if (!value || typeof value !== "object") {
    return EMPTY_SKILLS;
  }

  const registry = value.registry && typeof value.registry === "object" ? value.registry : EMPTY_SKILLS.registry;
  return {
    registry: {
      records: Array.isArray(registry.records) ? registry.records : []
    },
    chain: Array.isArray(value.chain) ? value.chain : []
  };
}

async function readSavedSkills() {
  try {
    const content = await fs.readFile(skillsPath, "utf8");
    return normalizeSkills(JSON.parse(content));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return EMPTY_SKILLS;
    }

    return EMPTY_SKILLS;
  }
}

async function saveSkills(skills) {
  const normalizedSkills = normalizeSkills(skills);
  await fs.writeFile(skillsPath, `${JSON.stringify(normalizedSkills, null, 2)}\n`, "utf8");
  return normalizedSkills;
}

async function exportSavedSkillBundle(skillId) {
  const skills = await readSavedSkills();
  const record = skills.registry.records.find(item => item?.package?.id === skillId);

  if (!record) {
    throw new Error(`Skill ${skillId} is not registered.`);
  }

  return createSkillFederationBundle({
    skill: record.package,
    sourceNodeId: record.package.metadata.authorNodeId,
    exportedAt: new Date().toISOString()
  });
}

async function importSavedSkillBundle(bundle) {
  const skills = await readSavedSkills();
  const registry = createSkillRegistryFromSnapshot(skills.registry);
  const ledger = createSkillChainLedgerFromSnapshot(skills.chain);
  const result = await importSkillFederationBundle(bundle, {
    registry,
    ledger
  });
  const nextSkills = await saveSkills({
    registry: registry.snapshot(),
    chain: ledger.list()
  });

  return {
    ...result,
    skills: nextSkills
  };
}

function isMemoryEntry(value) {
  return (
    value &&
    typeof value === "object" &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.content === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function normalizeMemoryStore(value) {
  if (!value || typeof value !== "object") {
    return {
      memories: []
    };
  }

  return {
    memories: Array.isArray(value.memories) ? value.memories.filter(isMemoryEntry) : []
  };
}

async function readSavedMemory() {
  try {
    const content = await fs.readFile(memoryPath, "utf8");
    return normalizeMemoryStore(JSON.parse(content));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {
        memories: []
      };
    }

    return {
      memories: []
    };
  }
}

async function saveMemory(memory) {
  const normalizedMemory = normalizeMemoryStore(memory);
  await fs.writeFile(memoryPath, `${JSON.stringify(normalizedMemory, null, 2)}\n`, "utf8");
  return normalizedMemory;
}

function normalizeMeetingAgentSnapshot(value) {
  if (!value || typeof value !== "object") {
    return {
      sessions: [],
      decisions: []
    };
  }

  return {
    sessions: Array.isArray(value.sessions) ? value.sessions.filter(item => item && typeof item === "object") : [],
    decisions: Array.isArray(value.decisions) ? value.decisions.filter(item => item && typeof item === "object") : []
  };
}

async function readSavedMeetingAgentSnapshot() {
  try {
    const content = await fs.readFile(meetingAgentPath, "utf8");
    return normalizeMeetingAgentSnapshot(JSON.parse(content));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return normalizeMeetingAgentSnapshot();
    }

    return normalizeMeetingAgentSnapshot();
  }
}

async function saveMeetingAgentSnapshot(snapshot) {
  const normalizedSnapshot = normalizeMeetingAgentSnapshot(snapshot);
  await fs.writeFile(meetingAgentPath, `${JSON.stringify(normalizedSnapshot, null, 2)}\n`, "utf8");
  return normalizedSnapshot;
}

async function getPreviewMeetingAgentController() {
  if (!meetingAgentController) {
    meetingAgentController = createMeetingAgentController({
      snapshot: await readSavedMeetingAgentSnapshot()
    });
  }

  return meetingAgentController;
}

async function persistMeetingAgentController() {
  const controller = await getPreviewMeetingAgentController();
  return saveMeetingAgentSnapshot(controller.snapshot());
}

function normalizeMeetingAudioSnapshot(value) {
  if (!value || typeof value !== "object") {
    return {
      devices: [],
      bridges: [],
      events: []
    };
  }

  return {
    devices: Array.isArray(value.devices) ? value.devices.filter(item => item && typeof item === "object") : [],
    bridges: Array.isArray(value.bridges) ? value.bridges.filter(item => item && typeof item === "object") : [],
    events: Array.isArray(value.events) ? value.events.filter(item => item && typeof item === "object") : []
  };
}

async function readSavedMeetingAudioSnapshot() {
  try {
    const content = await fs.readFile(meetingAudioPath, "utf8");
    return normalizeMeetingAudioSnapshot(JSON.parse(content));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return normalizeMeetingAudioSnapshot();
    }

    return normalizeMeetingAudioSnapshot();
  }
}

async function saveMeetingAudioSnapshot(snapshot) {
  const normalizedSnapshot = normalizeMeetingAudioSnapshot(snapshot);
  await fs.writeFile(meetingAudioPath, `${JSON.stringify(normalizedSnapshot, null, 2)}\n`, "utf8");
  return normalizedSnapshot;
}

async function getPreviewMeetingAudioBridgeController() {
  if (!meetingAudioBridgeController) {
    meetingAudioBridgeController = createMeetingAudioBridgeController({
      snapshot: await readSavedMeetingAudioSnapshot()
    });
  }

  return meetingAudioBridgeController;
}

async function persistMeetingAudioBridgeController() {
  const controller = await getPreviewMeetingAudioBridgeController();
  return saveMeetingAudioSnapshot(controller.snapshot());
}

function mergeModelConfig(savedConfig, requestConfig) {
  const mergedConfig = {
    ...(savedConfig ?? {}),
    ...normalizeModelConfig(requestConfig)
  };

  return hasModelConfig(mergedConfig) ? mergedConfig : undefined;
}

function requestConfigFromBody(parsed) {
  const parsedConfig = typeof parsed.config === "object" && parsed.config ? parsed.config : undefined;

  if (!parsedConfig) {
    return undefined;
  }

  return normalizeModelConfig(parsedConfig);
}

async function modelConfig(requestConfig) {
  const persistedConfig = mergeModelConfig(await readSavedModelConfig(), requestConfig);
  const apiKey = firstDefinedString(persistedConfig?.apiKey, process.env.JARVIS_LLM_API_KEY, process.env.OPENAI_API_KEY);
  const model = firstDefinedString(persistedConfig?.model, process.env.JARVIS_LLM_MODEL, process.env.OPENAI_MODEL);
  const baseUrl =
    firstDefinedString(persistedConfig?.baseUrl, process.env.JARVIS_LLM_BASE_URL, process.env.OPENAI_BASE_URL) ??
    (apiKey || model ? DEFAULT_OPENAI_BASE_URL : undefined);

  return {
    apiKey,
    model,
    baseUrl: baseUrl?.replace(/\/+$/, "") ?? ""
  };
}

function completionUrl(baseUrl) {
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");

  try {
    const parsedUrl = new URL(normalizedBaseUrl);
    if (parsedUrl.pathname.replace(/\/+$/, "").endsWith("/chat/completions")) {
      return normalizedBaseUrl;
    }
  } catch {
    // Keep the legacy string behavior for non-standard local gateway values.
  }

  if (normalizedBaseUrl.endsWith("/chat/completions")) {
    return normalizedBaseUrl;
  }

  if (!normalizedBaseUrl.endsWith("/v1")) {
    return `${normalizedBaseUrl}/v1/chat/completions`;
  }

  return `${normalizedBaseUrl}/chat/completions`;
}

function responsesUrl(baseUrl) {
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");

  try {
    const parsedUrl = new URL(normalizedBaseUrl);
    if (parsedUrl.pathname.replace(/\/+$/, "").toLowerCase().endsWith("/responses")) {
      return normalizedBaseUrl;
    }
  } catch {
    // Keep the legacy string behavior for non-standard local gateway values.
  }

  if (normalizedBaseUrl.endsWith("/responses")) {
    return normalizedBaseUrl;
  }

  if (!normalizedBaseUrl.endsWith("/v1")) {
    return `${normalizedBaseUrl}/v1/responses`;
  }

  return `${normalizedBaseUrl}/responses`;
}

function imageGenerationUrl(baseUrl) {
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
  try {
    const parsedUrl = new URL(normalizedBaseUrl);
    const pathName = parsedUrl.pathname.replace(/\/+$/, "");
    const lowerPath = pathName.toLowerCase();
    if (lowerPath.endsWith("/images/generations") || lowerPath.endsWith("/image/generate") || lowerPath.endsWith("/generate")) {
      return normalizedBaseUrl;
    }
    if (!pathName || pathName === "/") {
      parsedUrl.pathname = "/v1/images/generations";
      return parsedUrl.toString();
    }
    if (lowerPath.endsWith("/v1")) {
      parsedUrl.pathname = `${pathName}/images/generations`;
      return parsedUrl.toString();
    }
    return `${normalizedBaseUrl}/v1/images/generations`;
  } catch {
    if (normalizedBaseUrl.endsWith("/images/generations")) return normalizedBaseUrl;
    if (normalizedBaseUrl.endsWith("/v1")) return `${normalizedBaseUrl}/images/generations`;
    return `${normalizedBaseUrl}/v1/images/generations`;
  }
}

function isImageGenerationRequest(message) {
  const normalizedMessage = message.trim().toLowerCase();
  if (!normalizedMessage) return false;
  return /(?:鐢熸垚|鐢粅缁樺埗|鍋殀缁欐垜|鏉ヤ竴寮爘鍑轰竴寮爘鍒涘缓).{0,20}(?:鍥剧墖|鍥惧儚|鍥緗鐓х墖|娴锋姤|鎻掔敾)/i.test(normalizedMessage) ||
    /(?:鍥剧墖|鍥惧儚|鐓х墖|娴锋姤|鎻掔敾).{0,20}(?:鐢熸垚|鐢粅缁樺埗|鍋殀鍒涘缓)/i.test(normalizedMessage) ||
    /\b(?:generate|create|draw|make)\b.{0,40}\b(?:image|picture|photo|poster|illustration)\b/i.test(normalizedMessage);
}

function isDedicatedImageGenerationModel(model) {
  const normalizedModel = (model ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!normalizedModel) return false;
  return (
    normalizedModel.includes("gpt-image") ||
    normalizedModel.includes("dall-e") ||
    normalizedModel.includes("imagen") ||
    normalizedModel.includes("flux") ||
    normalizedModel.includes("sdxl") ||
    normalizedModel.includes("stable-diffusion") ||
    normalizedModel.includes("midjourney") ||
    normalizedModel.includes("image-model")
  );
}

function shouldUseImageGenerationEndpoint(message, model) {
  return isImageGenerationRequest(message) && isDedicatedImageGenerationModel(model);
}

function shouldUseResponsesApi(model, baseUrl, requiresResponsesTool = false) {
  const normalizedModel = (model ?? "").trim().toLowerCase();
  if (!/^gpt-5(?:[.\-_]|$)/.test(normalizedModel)) return false;
  try {
    const parsedUrl = new URL((baseUrl ?? "").trim());
    const pathname = parsedUrl.pathname.replace(/\/+$/, "").toLowerCase();
    return pathname.endsWith("/responses") || parsedUrl.hostname.toLowerCase() === "api.openai.com" || requiresResponsesTool;
  } catch {
    return requiresResponsesTool;
  }
}

function imageResponseInstruction(locale) {
  return locale === "en"
    ? "If you generate or return an image, include a renderable Markdown image link, an https image URL, or a data:image base64 URL in the response."
    : "If you generate or return an image, include a renderable Markdown image link, an https image URL, or a data:image base64 URL in the response.";
}

function isJarvisPreviewUrl(baseUrl) {
  try {
    const parsedUrl = new URL(baseUrl.trim());
    const hostname = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const isLocalHost = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
    return isLocalHost && JARVIS_PREVIEW_PORTS.has(parsedUrl.port);
  } catch {
    return false;
  }
}

function setupMessage(locale) {
  if (locale === "en") {
    return "The real AI bridge is ready, but no model is configured yet. Set JARVIS_LLM_BASE_URL, JARVIS_LLM_MODEL, and optionally JARVIS_LLM_API_KEY, then restart Jarvis.";
  }

  return "The real AI bridge is ready, but no model is configured yet. Set JARVIS_LLM_BASE_URL, JARVIS_LLM_MODEL, and optionally JARVIS_LLM_API_KEY, then restart Jarvis.";
}

function systemPrompt(locale) {
  void locale;
  return [
    "You are J.A.R.V.I.S, a concise desktop AI assistant. Answer naturally and honestly. If asked to operate the computer, say that native execution requires the desktop executor and permission gate.",
  ].join("\n");
}

function toolEnhancedSystemPrompt(locale, toolContexts) {
  const basePrompt = systemPrompt(locale);

  if (toolContexts.length === 0) {
    return basePrompt;
  }

  const toolText = toolContexts.map(context => `銆?{context.label}銆慭n${context.content}`).join("\n\n");

  if (locale === "en") {
    return `${basePrompt}\n\nLive tool results are available below. Use them as current evidence, mention uncertainty when needed, and do not claim browsing beyond these results.\n\n${toolText}`;
  }

  return `${basePrompt}\n\n浠ヤ笅鏄疄鏃跺伐鍏风粨鏋溿€傝鎶婂畠浠綋浣滃綋鍓嶈瘉鎹潵鍥炵瓟锛涘鏋滀俊鎭湁闄愶紝璇疯鏄庝笉纭畾鎬э紝涓嶈澹扮О鎵ц浜嗚繖浜涚粨鏋滀箣澶栫殑鑱旂綉娴忚銆俓n\n${toolText}`;
}

function weatherCodeLabel(code, locale) {
  const zhLabels = {
    0: "Clear",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Slight showers",
    81: "Moderate showers",
    82: "Violent showers",
    95: "Thunderstorm"
  };
  const enLabels = {
    0: "Clear",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    95: "Thunderstorm"
  };

  if (typeof code !== "number") {
    return locale === "en" ? "Unknown" : "鏈煡";
  }

  return locale === "en" ? enLabels[code] ?? `Weather code ${code}` : zhLabels[code] ?? `澶╂皵浠ｇ爜 ${code}`;
}

function extractWeatherLocation(message) {
  const normalized = message.trim();

  if (!/(weather|temperature|rain)/i.test(normalized)) {
    return null;
  }

  const englishMatch =
    normalized.match(/(?:weather|temperature|rain)\s+(?:in|for)\s+([A-Za-z\s.-]{2,60})/i) ??
    normalized.match(/([A-Za-z\s.-]{2,60})\s+(?:weather|temperature|rain)/i);

  return englishMatch?.[1]?.trim() ?? null;
}

async function fetchWeatherContext(message, locale) {
  const location = extractWeatherLocation(message);

  if (!location) {
    return null;
  }

  const geocodeResponse = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=${locale === "en" ? "en" : "zh"}&format=json`,
    {
      method: "GET"
    }
  );

  if (!geocodeResponse.ok) {
    return {
      label: "Weather",
      content: `Location lookup failed: ${geocodeResponse.status} ${geocodeResponse.statusText}`
    };
  }

  const geocodeJson = await geocodeResponse.json();
  const place = geocodeJson.results?.[0];

  if (!place || typeof place.latitude !== "number" || typeof place.longitude !== "number") {
    return {
      label: "Weather",
      content: `No usable weather location was found for ${location}.`
    };
  }

  const forecastResponse = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m&timezone=auto`,
    {
      method: "GET"
    }
  );

  if (!forecastResponse.ok) {
    return {
      label: "澶╂皵鏌ヨ",
      content: `澶╂皵鏌ヨ澶辫触锛?{forecastResponse.status} ${forecastResponse.statusText}`
    };
  }

  const forecastJson = await forecastResponse.json();
  const current = forecastJson.current ?? {};
  const units = forecastJson.current_units ?? {};
  const placeName = [place.name, place.country].filter(Boolean).join(", ");

  return {
    label: "瀹炴椂澶╂皵",
    content: [
      `鏌ヨ鍦扮偣锛?{placeName || location}`,
      `澶╂皵锛?{weatherCodeLabel(current.weather_code, locale)}`,
      `娓╁害锛?{current.temperature_2m ?? "鏈煡"}${units.temperature_2m ?? ""}`,
      `浣撴劅锛?{current.apparent_temperature ?? "鏈煡"}${units.apparent_temperature ?? ""}`,
      `婀垮害锛?{current.relative_humidity_2m ?? "鏈煡"}${units.relative_humidity_2m ?? ""}`,
      `闄嶆按锛?{current.precipitation ?? "鏈煡"}${units.precipitation ?? ""}`,
      `椋庨€燂細${current.wind_speed_10m ?? "鏈煡"}${units.wind_speed_10m ?? ""}`,
      "鏉ユ簮锛歄pen-Meteo 瀹炴椂澶╂皵鎺ュ彛"
    ].join("\n")
  };
}

function shouldSearchWeb(message) {
  return /(鑱旂綉|鎼滅储|鎼滀竴涓媩鏌ヤ竴涓媩鏌ヨ|鏈€鏂皘浠婂ぉ|瀹炴椂|鏂伴椈|news|search|latest|current|today)/i.test(message);
}

function shouldSearchNews(message) {
  return /(鏂伴椈|璧勮|蹇|澶存潯|news|headlines?)/i.test(message);
}

function searchQueryFromMessage(message) {
  return message
    .replace(/^(璇穦甯垜|楹荤儲)?\s*(鑱旂綉)?\s*(鎼滅储涓€涓媩鎼滀竴涓媩鏌ヤ竴涓媩鎼滅储|鏌ヨ|鐪嬬湅)\s*/i, "")
    .replace(/^(please\s+)?(search|look up|find)\s+/i, "")
    .trim();
}

function newsQueryFromMessage(message) {
  const query = searchQueryFromMessage(message)
    .replace(/(浠婂ぉ|浠婃棩|鐜板湪|褰撳墠|瀹炴椂|鏈€鏂皘鏂伴椈|璧勮|蹇|澶存潯|娑堟伅|鍔ㄦ€亅today|current|latest|news|headlines?)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const fallbackQuery = searchQueryFromMessage(message) || message.trim();
  const normalizedQuery = query || fallbackQuery;

  if (/^ai$/i.test(normalizedQuery)) {
    return "artificial intelligence";
  }

  return normalizedQuery;
}

function formatGdeltSeenDate(value) {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }

  const match = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!match) {
    return value;
  }

  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]} UTC`;
}

function flattenRelatedTopics(topics, limit = 3) {
  const results = [];

  for (const topic of topics) {
    if (results.length >= limit) {
      break;
    }

    if (typeof topic?.Text === "string" && topic.Text.trim()) {
      results.push({
        text: topic.Text.trim(),
        url: typeof topic.FirstURL === "string" ? topic.FirstURL : undefined
      });
      continue;
    }

    if (Array.isArray(topic?.Topics)) {
      results.push(...flattenRelatedTopics(topic.Topics, limit - results.length));
    }
  }

  return results.slice(0, limit);
}

function decodeXmlText(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .trim();
}

function textFromXmlTag(xml, tagName) {
  const match = xml.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i"));
  return match ? decodeXmlText(match[1].replace(/<[^>]+>/g, " ")) : "";
}

function parseNewsRssItems(xml, limit = 5) {
  return Array.from(xml.matchAll(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi))
    .map(match => {
      const itemXml = match[0];

      return {
        title: textFromXmlTag(itemXml, "title"),
        url: textFromXmlTag(itemXml, "link"),
        source: textFromXmlTag(itemXml, "source"),
        published: textFromXmlTag(itemXml, "pubDate")
      };
    })
    .filter(item => item.title || item.url)
    .slice(0, limit);
}

function formatNewsSearchContext(query, sourceLabel, articles, locale) {
  void locale;
  if (articles.length === 0) {
    return null;
  }

  const lines = [`Query: ${query}`, `Source: ${sourceLabel}`];

  for (const [index, article] of articles.entries()) {
    const source = article.source || "Unknown source";
    const details = [source, article.published, article.language].filter(Boolean).join(" / ");
    lines.push(
      `${index + 1}. ${article.title || article.url}${details ? ` (${details})` : ""}${article.url ? `\n   URL: ${article.url}` : ""}`
    );
  }

  return {
    label: "News search",
    content: lines.join("\n")
  };
}
async function fetchNewsRssContext(query, locale) {
  const market = locale === "en" ? "en-US" : "zh-CN";
  const rssSources = [
    {
      label: "Bing News RSS",
      url: `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&mkt=${market}`
    },
    {
      label: "Google News RSS",
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${market}&gl=${locale === "en" ? "US" : "CN"}&ceid=${locale === "en" ? "US:en" : "CN:zh-Hans"}`
    }
  ];

  for (const source of rssSources) {
    try {
      const response = await fetch(source.url, {
        method: "GET"
      });

      if (!response.ok) {
        continue;
      }

      const xml = await response.text();
      const context = formatNewsSearchContext(query, source.label, parseNewsRssItems(xml), locale);
      if (context) {
        return context;
      }
    } catch {
      continue;
    }
  }

  return null;
}

async function fetchNewsSearchContext(message, locale) {
  if (!shouldSearchNews(message)) {
    return null;
  }

  const query = newsQueryFromMessage(message);
  let response;

  try {
    response = await fetch(
      `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&format=json&maxrecords=5&sort=datedesc`,
      {
        method: "GET"
      }
    );
  } catch {
    return fetchNewsRssContext(query, locale);
  }

  if (response.ok) {
    const contentType = response.headers?.get("content-type") ?? "";
    if (!contentType || contentType.toLowerCase().includes("json")) {
      let json;

      try {
        json = await response.json();
      } catch {
        json = {};
      }

      const articles = (json.articles ?? [])
        .map(article => {
          const sourceCountry =
            typeof article?.sourceCountry === "string"
              ? article.sourceCountry.trim()
              : typeof article?.sourcecountry === "string"
                ? article.sourcecountry.trim()
                : "";

          return {
            title: typeof article?.title === "string" ? article.title.trim() : "",
            url: typeof article?.url === "string" ? article.url.trim() : "",
            source:
              (typeof article?.source === "string" ? article.source.trim() : "") ||
              (typeof article?.domain === "string" ? article.domain.trim() : "") ||
              sourceCountry,
            published: formatGdeltSeenDate(article?.seendate),
            language: typeof article?.language === "string" ? article.language.trim() : ""
          };
        })
        .filter(article => article.title || article.url)
        .slice(0, 5);

      const context = formatNewsSearchContext(query, "GDELT Doc API news index", articles, locale);
      if (context) {
        return context;
      }
    }
  }

  return fetchNewsRssContext(query, locale);
}

async function fetchSearchContext(message, locale, options = {}) {
  if ((!options.force && !shouldSearchWeb(message)) || extractWeatherLocation(message)) {
    return null;
  }

  const newsContext = await fetchNewsSearchContext(message, locale);
  if (newsContext) {
    return newsContext;
  }

  const query = searchQueryFromMessage(message) || message;
  const response = await fetch(
    `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1&kl=${locale === "en" ? "us-en" : "cn-zh"}`,
    {
      method: "GET"
    }
  );

  if (!response.ok) {
    return {
      label: "缃戦〉鎼滅储",
      content: `鎼滅储澶辫触锛?{response.status} ${response.statusText}`
    };
  }

  const json = await response.json();
  const lines = [`鏌ヨ锛?{query}`];

  if (json.Heading) {
    lines.push(`鏍囬锛?{json.Heading}`);
  }

  if (json.AbstractText) {
    lines.push(`鎽樿锛?{json.AbstractText}`);
  }

  if (json.AbstractURL) {
    lines.push(`鏉ユ簮锛?{json.AbstractURL}`);
  }

  for (const [index, topic] of flattenRelatedTopics(json.RelatedTopics ?? []).entries()) {
    lines.push(`鐩稿叧缁撴灉 ${index + 1}锛?{topic.text}${topic.url ? ` (${topic.url})` : ""}`);
  }

  if (lines.length === 1) {
    lines.push("No clear summary was returned; explain that the search result is limited.");
  }

  return {
    label: "缃戦〉鎼滅储",
    content: lines.join("\n")
  };
}

async function gatherToolContexts(request) {
  if (request.skipToolContexts) {
    return [];
  }

  const weatherContext = await fetchWeatherContext(request.message, request.locale).catch(error => ({
    label: "澶╂皵鏌ヨ",
    content: `澶╂皵宸ュ叿璋冪敤澶辫触锛?{error instanceof Error ? error.message : String(error)}`
  }));

  const searchContext = await fetchSearchContext(request.message, request.locale).catch(error => ({
    label: "缃戦〉鎼滅储",
    content: `鎼滅储宸ュ叿璋冪敤澶辫触锛?{error instanceof Error ? error.message : String(error)}`
  }));

  return [weatherContext, searchContext].filter(Boolean);
}

function userMessageContent(request) {
  const imageDataUrls = [...(request.imageDataUrls ?? []), ...(request.imageDataUrl ? [request.imageDataUrl] : [])].filter(Boolean);
  const uniqueImageDataUrls = [...new Set(imageDataUrls)];

  if (uniqueImageDataUrls.length === 0) {
    return request.message;
  }

  return [
    {
      type: "text",
      text: request.message
    },
    ...uniqueImageDataUrls.map(url => ({
      type: "image_url",
      image_url: {
        url
      }
    }))
  ];
}

function chatMessages(request, toolContexts) {
  return [
    {
      role: "system",
      content: toolEnhancedSystemPrompt(request.locale, toolContexts)
    },
    {
      role: "user",
      content: userMessageContent(request)
    }
  ];
}

function responsesInputText(request, toolContexts) {
  const content = userMessageContent(request);
  if (typeof content !== "string") {
    return content;
  }

  if (toolContexts.length === 0) {
    return content;
  }

  const contextText = toolContexts.map(context => `${context.label}\n${context.content}`).join("\n\n");
  return `Context:\n${contextText}\n\nUser: ${content}`;
}

function invalidJsonMessage(locale) {
  if (locale === "en") {
    return "The model endpoint returned a web page instead of JSON. Check that Model URL points to an OpenAI-compatible API base URL, for example http://127.0.0.1:11434/v1, not the Jarvis preview page.";
  }

  return "The model endpoint returned HTML instead of JSON. Use an OpenAI-compatible API base URL, not the Jarvis preview page URL.";
}

function compactResponsePreview(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 1200);
}

function invalidProviderResponseMessage(locale, details = {}) {
  const lines = [invalidJsonMessage(locale)];
  const metadata = [
    typeof details.status === "number" ? `HTTP ${details.status}${details.statusText ? ` ${details.statusText}` : ""}` : "",
    details.contentType ? `Content-Type: ${details.contentType}` : ""
  ].filter(Boolean);

  if (metadata.length > 0) {
    lines.push("", "Upstream response:", metadata.join("\n"));
  }

  if (details.preview) {
    lines.push("", "Raw response preview:", details.preview);
  }

  return lines.join("\n");
}

async function responseTextPreview(response, consumeFallback = false) {
  if (typeof response.clone === "function") {
    return compactResponsePreview(await response.clone().text().catch(() => ""));
  }
  if (consumeFallback && typeof response.text === "function") {
    return compactResponsePreview(await response.text().catch(() => ""));
  }
  return "";
}

function invalidModelBaseUrlMessage(locale) {
  if (locale === "en") {
    return "The Model URL is pointing to the Jarvis preview page, not a model or relay API. Use an OpenAI-compatible relay URL such as https://relay.example.com/v1, a full chat completions endpoint with query parameters if your relay provides one, or a local endpoint such as http://127.0.0.1:11434/v1.";
  }

  return "The model endpoint currently points to the Jarvis preview page, not an OpenAI-compatible model API.";
}

async function readCompletionText(response, locale, onDelta) {
  const contentType = response.headers?.get("content-type") ?? "";
  const normalizedContentType = contentType.toLowerCase();

  if (normalizedContentType.includes("event-stream")) {
    if (!response.body?.getReader) {
      const text = await response.text();
      const resultText = responseTextFromText(text);
      if (resultText) onDelta?.(resultText);
      const artifacts = uniqueImageArtifacts(collectImageArtifactsFromText(text));
      return {
        text: resultText ?? (artifacts.length > 0 ? generatedMediaText(artifacts, locale) : null),
        toolResults: imageToolResultsFromArtifacts(artifacts, locale)
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const rawLines = [];
    const artifacts = [];
    let buffer = "";
    let streamedText = "";
    let finalText = null;
    const consumeLine = line => {
      const trimmedLine = line.trim();
      if (!trimmedLine.startsWith("data:")) return;
      const payload = trimmedLine.slice("data:".length).trim();
      if (!payload || payload === "[DONE]") return;
      rawLines.push(trimmedLine);
      try {
        const json = JSON.parse(payload);
        collectImageArtifacts(json, artifacts);
        const delta = responseDeltaFromJson(json);
        if (delta) {
          streamedText += delta;
          onDelta?.(delta);
        } else {
          finalText = responseTextFromJson(json) ?? finalText;
        }
      } catch {
        // Ignore non-JSON event metadata from relays.
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) consumeLine(line);
      if (done) break;
    }
    if (buffer.trim()) consumeLine(buffer);

    const uniqueArtifacts = uniqueImageArtifacts(artifacts);
    return {
      text:
        streamedText ||
        finalText ||
        responseTextFromText(rawLines.join("\n")) ||
        (uniqueArtifacts.length > 0 ? generatedMediaText(uniqueArtifacts, locale) : null),
      toolResults: imageToolResultsFromArtifacts(uniqueArtifacts, locale)
    };
  }

  if (normalizedContentType.startsWith("image/")) {
    const buffer = Buffer.from(await response.arrayBuffer());
    const dataUrl = `data:${imageMimeType(contentType)};base64,${buffer.toString("base64")}`;
    return {
      text: generatedImageText(locale),
      toolResults: imageToolResultsFromArtifacts([{ kind: "image", url: dataUrl }], locale)
    };
  }

  if (normalizedContentType.startsWith("video/")) {
    const buffer = Buffer.from(await response.arrayBuffer());
    const dataUrl = `data:${videoMimeType(contentType)};base64,${buffer.toString("base64")}`;
    const artifact = { kind: "video", url: dataUrl };
    return {
      text: generatedMediaText([artifact], locale),
      toolResults: imageToolResultsFromArtifacts([artifact], locale)
    };
  }

  if (contentType && !normalizedContentType.includes("json")) {
    const body = await responseTextPreview(response, true);
    return {
      text: invalidProviderResponseMessage(locale, {
        status: response.status,
        statusText: response.statusText,
        contentType,
        preview: body
      }),
      error: "invalid_provider_response"
    };
  }

  const rawPreview = await responseTextPreview(response);
  try {
    const data = await response.json();
    const artifacts = uniqueImageArtifacts(collectImageArtifacts(data));
    const text = responseTextFromJson(data);
    const textArtifacts = text ? uniqueImageArtifacts(collectImageArtifactsFromText(text)) : [];
    const allArtifacts = uniqueImageArtifacts([...artifacts, ...textArtifacts]);
    if (allArtifacts.length > 0) {
      return {
        text: text ?? generatedMediaText(allArtifacts, locale),
        toolResults: imageToolResultsFromArtifacts(allArtifacts, locale)
      };
    }
    return {
      text
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return {
        text: invalidProviderResponseMessage(locale, {
          status: response.status,
          statusText: response.statusText,
          contentType,
          preview: rawPreview
        }),
        error: "invalid_provider_response"
      };
    }

    throw error;
  }
}

function responseTextFromJson(data) {
  const providerError = providerErrorMessageFromJson(data);
  if (providerError) {
    return providerError;
  }

  const outputText = responseTextFromContent(data?.output_text);
  if (outputText) {
    return outputText;
  }

  if (Array.isArray(data?.output)) {
    const parts = data.output
      .map(item => {
        if (typeof item === "string") {
          return item;
        }

        if (!item || typeof item !== "object") {
          return "";
        }

        return responseTextFromContent(item.content) ?? responseTextFromContent(item.text) ?? responseTextFromContent(item.output_text);
      })
      .filter(Boolean);

    if (parts.length > 0) {
      return parts.join("\n").trim();
    }
  }

  const firstChoice = data?.choices?.[0];
  const text = firstChoice?.message?.content ?? firstChoice?.delta?.content ?? firstChoice?.text;
  return responseTextFromContent(text);
}

function responseDeltaFromJson(data) {
  if (!data || typeof data !== "object") return null;
  const type = stringFromUnknown(data.type)?.toLowerCase();
  if (type?.endsWith("output_text.delta")) {
    return typeof data.delta === "string" ? data.delta : null;
  }
  const content = data?.choices?.[0]?.delta?.content;
  return typeof content === "string" ? content : null;
}

function imageUrlFromContentPart(record) {
  const partType = firstDefinedString(record?.type)?.toLowerCase() ?? "";
  const mediaType = firstDefinedString(record?.media_type, record?.mediaType, record?.mime_type);
  const directUrl = firstDefinedString(
    record?.url,
    record?.image_url,
    record?.imageUrl,
    record?.src
  );
  const base64Image = firstDefinedString(
    record?.b64_json,
    record?.b64Json,
    record?.base64,
    partType.includes("image") || mediaType?.startsWith("image/") ? record?.data : undefined,
    partType.includes("image") ? record?.result : undefined
  );
  if (directUrl) {
    return directUrl;
  }
  if (base64Image) {
    return base64Image.startsWith("data:image/")
      ? base64Image
      : `data:${mediaType?.startsWith("image/") ? mediaType : "image/png"};base64,${base64Image}`;
  }

  const nestedImageUrl = record?.image_url ?? record?.imageUrl ?? record?.image ?? record?.source;
  if (nestedImageUrl && typeof nestedImageUrl === "object") {
    return imageUrlFromContentPart(nestedImageUrl);
  }

  return undefined;
}

function responseTextFromContent(content) {
  if (typeof content === "string" && content.trim()) {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return null;
  }

  const parts = content
    .map(part => {
      if (typeof part === "string") {
        return part;
      }

      if (!part || typeof part !== "object") {
        return "";
      }

      const text = firstDefinedString(part.text, part.content);
      const imageUrl = imageUrlFromContentPart(part);
      return [text, imageUrl ? `![generated image](${imageUrl})` : ""].filter(Boolean).join("\n");
    })
    .filter(Boolean);

  return parts.length > 0 ? parts.join("\n").trim() : null;
}

function generatedImageText(locale) {
  return "Image generated.";
}

function generatedImageLabel(locale, index) {
  const suffix = index > 1 ? ` #${index}` : "";
  return locale === "en" ? `Generated image${suffix}` : `鐢熸垚鍥剧墖${suffix}`;
}

function mediaKindFromHints(recordType, mediaType, url, fallback = "image") {
  if (recordType.includes("video") || mediaType?.startsWith("video/") || /^data:video\//i.test(url ?? "")) return "video";
  if (recordType.includes("image") || mediaType?.startsWith("image/") || /^data:image\//i.test(url ?? "")) return "image";
  if (url && /\.(?:mp4|webm|mov|m4v|m3u8)(?:[?#].*)?$/i.test(url)) return "video";
  return fallback;
}

function dataUrlFromBase64(value, mediaType, kind) {
  if (/^data:(?:image|video)\//i.test(value)) return value;
  const fallbackMime = kind === "video" ? "video/mp4" : "image/png";
  const mimeType = mediaType?.startsWith(`${kind}/`) ? mediaType : fallbackMime;
  return `data:${mimeType};base64,${value}`;
}

function sanitizeInlineSvg(svg) {
  return svg
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function svgArtifactFromText(svg) {
  const trimmedSvg = svg.trim();
  if (!/<svg\b/i.test(trimmedSvg) || !/<\/svg>/i.test(trimmedSvg)) return null;
  return {
    kind: "image",
    url: svgDataUrl(sanitizeInlineSvg(trimmedSvg)),
    prompt: "Inline SVG returned by model"
  };
}

function generatedMediaText(artifacts, locale) {
  const hasVideo = artifacts.some(artifact => artifact.kind === "video");
  const hasImage = artifacts.some(artifact => artifact.kind !== "video");
  if (hasVideo && !hasImage) return "Video generated.";
  if (hasVideo && hasImage) return "Media generated.";
  return generatedImageText(locale);
}

function generatedArtifactLabel(artifact, locale, index) {
  const suffix = index > 1 ? ` #${index}` : "";
  if (artifact.kind === "video") return locale === "en" ? `Generated video${suffix}` : `鐢熸垚瑙嗛${suffix}`;
  return generatedImageLabel(locale, index);
}

function imageMimeType(contentType) {
  const mimeType = contentType.split(";")[0]?.trim().toLowerCase();
  return mimeType && mimeType.startsWith("image/") ? mimeType : "image/png";
}

function videoMimeType(contentType) {
  const mimeType = contentType.split(";")[0]?.trim().toLowerCase();
  return mimeType && mimeType.startsWith("video/") ? mimeType : "video/mp4";
}

function trimTrailingUrlPunctuation(value) {
  return value.replace(/[;,.\uFF0C\u3002]+$/, "");
}

function artifactFromRecord(record) {
  const recordType = firstDefinedString(record.type)?.toLowerCase() ?? "";
  const mediaType = firstDefinedString(record.media_type, record.mediaType, record.mime_type);
  const url = firstDefinedString(
    record.url,
    record.uri,
    record.artifactUrl,
    record.video_url,
    record.videoUrl,
    record.media_url,
    record.mediaUrl,
    record.output_video,
    record.asset_url,
    record.download_url,
    record.image_url,
    record.imageUrl,
    record.src
  );
  const b64Json = firstDefinedString(
    record.b64_json,
    record.b64Json,
    record.base64,
    recordType.includes("image") || recordType.includes("video") || mediaType?.startsWith("image/") || mediaType?.startsWith("video/") ? record.data : undefined,
    recordType.includes("image") || recordType.includes("video") ? record.result : undefined
  );
  const prompt = firstDefinedString(record.revised_prompt, record.revisedPrompt, record.prompt);
  if (url) return { kind: mediaKindFromHints(recordType, mediaType, url), url, ...(prompt ? { prompt } : {}) };
  if (b64Json) return {
    kind: mediaKindFromHints(recordType, mediaType, b64Json),
    url: dataUrlFromBase64(b64Json, mediaType, mediaKindFromHints(recordType, mediaType, b64Json)),
    ...(prompt ? { prompt } : {})
  };
  const nestedImageUrl = record.video ?? record.video_url ?? record.videoUrl ?? record.media ?? record.source ?? record.image_url ?? record.imageUrl ?? record.image;
  if (nestedImageUrl && typeof nestedImageUrl === "object") {
    const nestedArtifact = artifactFromRecord(nestedImageUrl);
    return nestedArtifact && prompt && !nestedArtifact.prompt ? { ...nestedArtifact, prompt } : nestedArtifact;
  }
  return null;
}

function collectImageArtifacts(value, artifacts = [], depth = 0) {
  if (depth > 6 || !value) return artifacts;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^(https?:\/\/|data:(?:image|video)\/)/i.test(trimmed)) {
      artifacts.push({ kind: mediaKindFromHints("", undefined, trimmed), url: trimmed });
    }
    return artifacts;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectImageArtifacts(item, artifacts, depth + 1);
    return artifacts;
  }
  if (typeof value !== "object") return artifacts;
  const artifact = artifactFromRecord(value);
  if (artifact) artifacts.push(artifact);
  for (const key of ["data", "output", "outputs", "images", "image", "videos", "video", "media", "result", "artifact", "artifacts", "content", "source", "file", "files", "video_url", "videoUrl", "media_url", "mediaUrl", "output_video", "asset_url", "download_url", "image_url", "imageUrl"]) {
    collectImageArtifacts(value[key], artifacts, depth + 1);
  }
  return artifacts;
}

function uniqueImageArtifacts(artifacts) {
  const seen = new Set();
  return artifacts.filter(artifact => {
    const key = `${artifact.kind ?? "image"}:${artifact.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function collectImageArtifactsFromText(text) {
  const artifacts = [];
  try {
    collectImageArtifacts(JSON.parse(text), artifacts);
  } catch {
    // Continue with Server-Sent Events framing below.
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine.startsWith("data:")) continue;
    const payload = trimmedLine.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      collectImageArtifacts(JSON.parse(payload), artifacts);
    } catch {
      // Ignore non-JSON event metadata from relays.
    }
  }
  for (const match of text.matchAll(/!\[[^\]]*]\(([^)\s]+)\)/g)) {
    const url = match[1]?.trim();
    if (url) artifacts.push({ kind: mediaKindFromHints("", undefined, url), url });
  }
  for (const match of text.matchAll(/```(?:svg|xml)?\s*([\s\S]*?<svg\b[\s\S]*?<\/svg>)\s*```/gi)) {
    const artifact = svgArtifactFromText(match[1] ?? "");
    if (artifact) artifacts.push(artifact);
  }
  for (const match of text.matchAll(/<svg\b[\s\S]*?<\/svg>/gi)) {
    const artifact = svgArtifactFromText(match[0] ?? "");
    if (artifact) artifacts.push(artifact);
  }
  for (const match of text.matchAll(/(?:^|\n)\s*(?:Image|image_url|imageUrl)\s*[:：]\s*((?:https?:\/\/|data:image\/)[^\s)]+)/gi)) {
    const url = match[1] ? trimTrailingUrlPunctuation(match[1].trim()) : "";
    if (url) artifacts.push({ kind: "image", url });
  }
  const labeledVideoPattern = new RegExp(
    "(?:^|\\n)\\s*(?:Video|video_url|videoUrl|media_url|mediaUrl)\\s*[:：]\\s*((?:https?:\\/\\/|data:video\\/)[^\\s)]+)",
    "gi"
  );
  for (const match of text.matchAll(labeledVideoPattern)) {
    const url = match[1] ? trimTrailingUrlPunctuation(match[1].trim()) : "";
    if (url) artifacts.push({ kind: "video", url });
  }
  return artifacts;
}

function imageToolResultsFromArtifacts(artifacts, locale) {
  return artifacts.map((artifact, index) => {
    const prefix = artifact.kind === "video" ? "Video" : "Image";
    return {
      label: generatedArtifactLabel(artifact, locale, index + 1),
      content: [`${prefix}: ${artifact.url}`, artifact.prompt ? `Prompt: ${artifact.prompt}` : ""].filter(Boolean).join("\n")
    };
  });
}

function providerErrorMessageFromJson(data) {
  if (!data || typeof data !== "object") {
    return null;
  }

  const source = data.error && typeof data.error === "object" ? data.error : data;
  const message = firstDefinedString(source.message, source.error_description);
  const type = firstDefinedString(source.type);
  const code = firstDefinedString(source.code);
  const metadata = [type ? `type: ${type}` : "", code ? `code: ${code}` : ""].filter(Boolean).join(", ");

  if (!message) {
    return null;
  }

  return metadata ? `${message} (${metadata})` : message;
}

function shouldFallbackImageGenerationToChat(status, body) {
  const message = providerErrorMessageFromBody(body).toLowerCase();
  return (
    status === 400 &&
    (message.includes("requires an image model") ||
      message.includes("not an image model") ||
      message.includes("unsupported image model") ||
      message.includes("invalid_request_error"))
  );
}

async function callChatCompletionFallback(request, config, toolContexts, headers) {
  const response = await fetch(completionUrl(config.baseUrl), {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model,
      messages: [
        ...chatMessages(request, toolContexts),
        {
          role: "user",
          content: imageResponseInstruction(request.locale)
        }
      ],
      temperature: 0.7
    })
  });

  if (!response.ok) {
    return null;
  }

  const result = await readCompletionText(response, request.locale);
  const rawText = result.error === "invalid_provider_response" ? result.text : result.text ?? "AI service did not return displayable text.";
  const text =
    rawText ||
    (request.locale === "en"
      ? "AI returned no displayable text."
      : "AI 服务没有返回可显示的文本。");

  return {
    text,
    configured: true,
    model: config.model,
    error: result.error ?? (result.text ? undefined : "empty_response"),
    toolResults: [...toolContexts, ...(result.toolResults ?? [])]
  };
}

function responseTextFromText(text) {
  const trimmedText = text.trim();
  if (!trimmedText) {
    return null;
  }

  try {
    return responseTextFromJson(JSON.parse(trimmedText));
  } catch {
    // Continue with Server-Sent Events framing below.
  }

  const chunks = [];
  for (const line of trimmedText.split(/\r?\n/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine.startsWith("data:")) {
      continue;
    }

    const payload = trimmedLine.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") {
      continue;
    }

    try {
      const chunk = responseTextFromJson(JSON.parse(payload));
      if (chunk) {
        chunks.push(chunk);
      }
    } catch {
      // Ignore non-JSON event metadata from relays.
    }
  }

  return chunks.length > 0 ? chunks.join("") : null;
}

async function askConfiguredModel(request, options = {}) {
  const config = await modelConfig(request.config);
  const toolContexts = request.skipToolContexts ? [] : await gatherToolContexts(request);
  const isImageRequest = isImageGenerationRequest(request.message);
  const useImageEndpoint = shouldUseImageGenerationEndpoint(request.message, config.model);
  const useResponsesEndpoint =
    !useImageEndpoint && shouldUseResponsesApi(config.model, config.baseUrl, isImageRequest);

  if (!config.baseUrl || !config.model) {
    return {
      text: setupMessage(request.locale),
      configured: false,
      toolResults: toolContexts
    };
  }

  if (isJarvisPreviewUrl(config.baseUrl)) {
    return {
      text: invalidModelBaseUrlMessage(request.locale),
      configured: true,
      model: config.model,
      error: "invalid_model_base_url",
      toolResults: toolContexts
    };
  }

  const headers = {
    "Content-Type": "application/json"
  };

  if (config.apiKey) {
    headers.Authorization = `Bearer ${config.apiKey}`;
  }

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), 120_000);
  try {
    const response = await fetch(useImageEndpoint ? imageGenerationUrl(config.baseUrl) : useResponsesEndpoint ? responsesUrl(config.baseUrl) : completionUrl(config.baseUrl), {
      method: "POST",
      headers,
      signal: abortController.signal,
      body: JSON.stringify(
        useImageEndpoint
          ? {
              model: config.model,
              prompt: request.message,
              n: 1,
              size: "1024x1024"
            }
          : useResponsesEndpoint
            ? {
                model: config.model,
                input: responsesInputText(request, toolContexts),
                stream: true
              }
          : {
              model: config.model,
              messages: isImageRequest
                ? [
                    ...chatMessages(request, toolContexts),
                    {
                      role: "user",
                      content: imageResponseInstruction(request.locale)
                    }
                  ]
                : chatMessages(request, toolContexts),
              temperature: 0.7,
              stream: true
            }
      )
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (isImageRequest && shouldFallbackImageGenerationToChat(response.status, body)) {
        const fallback = await callChatCompletionFallback(request, config, toolContexts, headers);
        if (fallback) {
          return fallback;
        }
      }

      return {
        text: formatProviderErrorResponseText(response.status, response.statusText, body, request.locale),
        configured: true,
        model: config.model,
        error: "provider_error",
        toolResults: toolContexts
      };
    }

    const result = await readCompletionText(response, request.locale, options.onDelta);
    const rawText = result.error === "invalid_provider_response" ? result.text : result.text ?? "AI service did not return displayable text.";
    const text =
      rawText ||
      (request.locale === "en"
        ? "AI returned no displayable text."
        : "AI 服务没有返回可显示的文本。");

    return {
      text,
      configured: true,
      model: config.model,
      error: result.error ?? (result.text ? undefined : "empty_response"),
      toolResults: [...toolContexts, ...(result.toolResults ?? [])]
    };
  } catch (error) {
    const message = errorMessage(error);
    const timedOut = abortController.signal.aborted;
    return {
      text: timedOut ? "Model request timed out after 120 seconds. Check the relay or retry." : `AI service connection failed: ${message}`,
      configured: true,
      model: config.model,
      error: timedOut ? "timeout_error" : "network_error",
      message,
      toolResults: toolContexts
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function handleAskAi(request, response) {
  if (request.method !== "POST") {
    sendJson(response, 405, {
      text: "Method not allowed",
      configured: false,
      error: "method_not_allowed"
    });
    return;
  }

  const body = await readBody(request);
  const parsed = body ? JSON.parse(body) : {};
  const aiResponse = await runPreviewAgentLoop({
    message: String(parsed.message ?? ""),
    locale: parsed.locale === "en" ? "en" : "zh",
    imageDataUrl: typeof parsed.imageDataUrl === "string" ? parsed.imageDataUrl : undefined,
    imageDataUrls: Array.isArray(parsed.imageDataUrls)
      ? parsed.imageDataUrls.filter(value => typeof value === "string")
      : undefined,
    config: requestConfigFromBody(parsed),
    agentRequestId: typeof parsed.agentRequestId === "string" ? parsed.agentRequestId : undefined
  });

  sendJson(response, 200, aiResponse);
}

function normalizeTtsProviderRequest(value) {
  const source = value && typeof value === "object" ? value : {};
  const providerCandidate = firstDefinedString(source.provider, process.env.JARVIS_TTS_PROVIDER);
  const provider = [
    "openai",
    "custom",
    "azure",
    "aliyun",
    "tencent",
    "volcengine",
    "minimax",
    "elevenlabs"
  ].includes(providerCandidate)
    ? providerCandidate
    : "aliyun";
  const defaultSampleRate = provider === "minimax" ? DEFAULT_MINIMAX_SAMPLE_RATE : DEFAULT_ALIYUN_SAMPLE_RATE;

  return {
    provider,
    text: typeof source.text === "string" ? source.text : "",
    locale: source.locale === "en" ? "en" : "zh",
    packageId: ["steward", "assistant", "classic"].includes(source.packageId) ? source.packageId : "system",
    rate: numberFromUnknown(source.rate, 1),
    pitch: numberFromUnknown(source.pitch, 1),
    endpoint: firstDefinedString(source.endpoint),
    baseUrl: firstDefinedString(source.baseUrl, process.env.JARVIS_TTS_BASE_URL),
    apiKey: firstDefinedString(
      source.apiKey,
      provider === "aliyun" ? process.env.DASHSCOPE_API_KEY : undefined,
      provider === "aliyun" ? process.env.ALIYUN_DASHSCOPE_API_KEY : undefined,
      provider === "aliyun" ? process.env.ALIBABA_CLOUD_API_KEY : undefined,
      process.env.JARVIS_TTS_API_KEY
    ),
    appId: firstDefinedString(source.appId, process.env.JARVIS_TTS_APP_ID),
    model: firstDefinedString(source.model, process.env.JARVIS_TTS_MODEL),
    voice: firstDefinedString(source.voice, process.env.JARVIS_TTS_VOICE),
    format: ["mp3", "wav", "pcm", "opus"].includes(source.format) ? source.format : "mp3",
    sampleRate: numberFromUnknown(
      source.sampleRate,
      numberFromUnknown(process.env.JARVIS_TTS_SAMPLE_RATE, defaultSampleRate)
    )
  };
}

function openAiTtsUrl(ttsRequest) {
  const baseUrl = (firstDefinedString(ttsRequest.baseUrl, ttsRequest.endpoint, DEFAULT_OPENAI_BASE_URL) ?? DEFAULT_OPENAI_BASE_URL).replace(
    /\/+$/,
    ""
  );
  return baseUrl.endsWith("/audio/speech") ? baseUrl : `${baseUrl}/audio/speech`;
}

async function writeTtsProviderResponse(providerResponse, response, audioFormatHint) {
  const contentType = providerResponse.headers.get("content-type") ?? "audio/mpeg";

  if (!providerResponse.ok) {
    sendJson(response, providerResponse.status, {
      ok: false,
      error: await providerResponse.text().catch(() => providerResponse.statusText)
    });
    return;
  }

  if (contentType.toLowerCase().includes("application/json")) {
    const bodyText = await providerResponse.text();
    try {
      const parsed = JSON.parse(bodyText);
      const baseResp = parsed?.base_resp && typeof parsed.base_resp === "object" ? parsed.base_resp : undefined;
      if (typeof baseResp?.status_code === "number" && baseResp.status_code !== 0) {
        sendJson(response, 502, {
          ok: false,
          error: firstDefinedString(baseResp.status_msg, parsed?.error) ?? `TTS provider returned status ${baseResp.status_code}.`
        });
        return;
      }

      if (typeof parsed?.code === "number" && parsed.code !== 0 && parsed.code !== 3000) {
        sendJson(response, 502, {
          ok: false,
          error: firstDefinedString(parsed.message, parsed.error) ?? `TTS provider returned code ${parsed.code}.`
        });
        return;
      }

      const outputAudio = parsed?.output?.audio && typeof parsed.output.audio === "object" ? parsed.output.audio : undefined;
      const data = parsed?.data && typeof parsed.data === "object" ? parsed.data : undefined;
      const extraInfo = parsed?.extra_info && typeof parsed.extra_info === "object" ? parsed.extra_info : undefined;
      const audioFormat = firstDefinedString(extraInfo?.audio_format, audioFormatHint);
      const audioUrl = firstDefinedString(parsed?.audioUrl, outputAudio?.url);
      const directAudioDataUrl = firstDefinedString(parsed?.audioDataUrl);
      const outputAudioData = firstDefinedString(outputAudio?.data);
      const minimaxHexAudio = firstDefinedString(data?.audio);
      const topLevelBase64Audio = typeof parsed?.data === "string" ? parsed.data : undefined;
      const audioDataUrl =
        directAudioDataUrl ??
        (outputAudioData ? base64AudioDataUrl(outputAudioData, audioFormat) : undefined) ??
        (minimaxHexAudio ? hexAudioDataUrl(minimaxHexAudio, audioFormat) : undefined) ??
        (topLevelBase64Audio ? base64AudioDataUrl(topLevelBase64Audio, audioFormat) : undefined);
      if (audioUrl || audioDataUrl) {
        sendJson(response, 200, {
          ok: parsed?.ok !== false,
          ...(audioUrl ? { audioUrl } : {}),
          ...(audioDataUrl ? { audioDataUrl } : {})
        });
        return;
      }
    } catch {
      // Keep provider JSON unchanged if it is not a known TTS result envelope.
    }

    response.writeHead(200, {
      "Content-Type": contentType
    });
    response.end(bodyText);
    return;
  }

  response.writeHead(200, {
    "Content-Type": contentType
  });
  response.end(Buffer.from(await providerResponse.arrayBuffer()));
}

async function handleTtsProvider(request, response) {
  if (request.method !== "POST") {
    sendJson(response, 405, {
      ok: false,
      error: "method_not_allowed"
    });
    return;
  }

  const body = await readBody(request);
  const parsed = body ? JSON.parse(body) : {};
  if (firstDefinedString(parsed.provider, process.env.JARVIS_TTS_PROVIDER)?.toLowerCase() === "chattts") {
    sendJson(response, 410, { ok: false, error: "tts_provider_removed" });
    return;
  }
  const ttsRequest = normalizeTtsProviderRequest(parsed);

  if (!ttsRequest.text.trim()) {
    sendJson(response, 400, {
      ok: false,
      error: "text_required"
    });
    return;
  }

  const headers = {
    "Content-Type": "application/json"
  };
  if (ttsRequest.apiKey) {
    headers.Authorization = `Bearer ${ttsRequest.apiKey}`;
  }

  try {
    if (ttsRequest.provider === "openai") {
      const providerResponse = await fetch(openAiTtsUrl(ttsRequest), {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: ttsRequest.model || "gpt-4o-mini-tts",
          voice: ttsRequest.voice || "alloy",
          input: ttsRequest.text,
          response_format: ttsRequest.format
        })
      });
      await writeTtsProviderResponse(providerResponse, response, ttsRequest.format);
      return;
    }

    if (ttsRequest.provider === "aliyun") {
      const providerResponse = await fetch(ttsRequest.endpoint || ALIYUN_DASHSCOPE_TTS_URL, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: ttsRequest.model || DEFAULT_ALIYUN_TTS_MODEL,
          input: {
            text: ttsRequest.text,
            voice: ttsRequest.voice || DEFAULT_ALIYUN_TTS_VOICE,
            format: ttsRequest.format,
            sample_rate: ttsRequest.sampleRate,
            rate: ttsRequest.rate,
            pitch: ttsRequest.pitch
          }
        })
      });
      await writeTtsProviderResponse(providerResponse, response, ttsRequest.format);
      return;
    }

    if (ttsRequest.provider === "minimax") {
      if (!ttsRequest.apiKey) {
        sendJson(response, 400, {
          ok: false,
          error: "minimax_api_key_required"
        });
        return;
      }

      const providerResponse = await fetch(ttsRequest.endpoint || ttsRequest.baseUrl || MINIMAX_TTS_URL, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: ttsRequest.model || DEFAULT_MINIMAX_TTS_MODEL,
          text: ttsRequest.text,
          stream: false,
          language_boost: ttsRequest.locale === "zh" ? "Chinese" : "English",
          output_format: "hex",
          voice_setting: {
            voice_id: ttsRequest.voice || DEFAULT_MINIMAX_TTS_VOICE,
            speed: ttsRequest.rate,
            vol: 1,
            pitch: minimaxPitchFromRatio(ttsRequest.pitch)
          },
          audio_setting: {
            sample_rate: ttsRequest.sampleRate,
            bitrate: 128000,
            format: minimaxAudioFormat(ttsRequest.format),
            channel: 1
          }
        })
      });
      await writeTtsProviderResponse(providerResponse, response, ttsRequest.format);
      return;
    }

    if (ttsRequest.provider === "volcengine") {
      if (!ttsRequest.appId) {
        sendJson(response, 400, {
          ok: false,
          error: "volcengine_app_id_required"
        });
        return;
      }
      if (!ttsRequest.apiKey) {
        sendJson(response, 400, {
          ok: false,
          error: "volcengine_access_token_required"
        });
        return;
      }

      const providerResponse = await fetch(ttsRequest.endpoint || ttsRequest.baseUrl || VOLCENGINE_TTS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer;${ttsRequest.apiKey}`
        },
        body: JSON.stringify({
          app: {
            appid: ttsRequest.appId,
            token: ttsRequest.apiKey,
            cluster: ttsRequest.model || DEFAULT_VOLCENGINE_TTS_CLUSTER
          },
          user: {
            uid: "jarvis"
          },
          audio: {
            voice_type: ttsRequest.voice || DEFAULT_VOLCENGINE_TTS_VOICE,
            encoding: volcengineAudioEncoding(ttsRequest.format),
            rate: ttsRequest.sampleRate || DEFAULT_VOLCENGINE_SAMPLE_RATE,
            speed_ratio: ttsRequest.rate,
            volume_ratio: 1,
            pitch_ratio: ttsRequest.pitch
          },
          request: {
            reqid: createRequestId(),
            text: ttsRequest.text,
            text_type: "plain",
            operation: "query"
          }
        })
      });
      await writeTtsProviderResponse(providerResponse, response, ttsRequest.format);
      return;
    }

    const endpoint = firstDefinedString(ttsRequest.endpoint, ttsRequest.baseUrl);
    if (!endpoint) {
      sendJson(response, 400, {
        ok: false,
        error: "provider_endpoint_required"
      });
      return;
    }

    const providerResponse = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: ttsRequest.provider,
        text: ttsRequest.text,
        input: ttsRequest.text,
        locale: ttsRequest.locale,
        voice: ttsRequest.voice || ttsRequest.packageId,
        model: ttsRequest.model,
        rate: ttsRequest.rate,
        speed: ttsRequest.rate,
        pitch: ttsRequest.pitch,
        format: ttsRequest.format
      })
    });
    await writeTtsProviderResponse(providerResponse, response, ttsRequest.format);
  } catch (error) {
    sendJson(response, 502, {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

async function handleModelConfig(request, response) {
  if (request.method === "GET") {
    sendJson(response, 200, (await readSavedModelConfig()) ?? {});
    return;
  }

  if (request.method === "POST") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const config = await saveModelConfig(parsed.config && typeof parsed.config === "object" ? parsed.config : parsed);
    sendJson(response, 200, config);
    return;
  }

  sendJson(response, 405, {
    error: "method_not_allowed"
  });
}

async function handleSkillStats(request, response) {
  if (request.method === "GET") {
    sendJson(response, 200, await readSavedSkillStats());
    return;
  }

  if (request.method === "POST") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const stats = await saveSkillStats(parsed.stats && typeof parsed.stats === "object" ? parsed.stats : parsed);
    sendJson(response, 200, stats);
    return;
  }

  sendJson(response, 405, {
    error: "method_not_allowed"
  });
}

async function handleSkills(request, response) {
  if (request.method === "GET") {
    sendJson(response, 200, await readSavedSkills());
    return;
  }

  if (request.method === "POST") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const skills = await saveSkills(parsed.skills && typeof parsed.skills === "object" ? parsed.skills : parsed);
    sendJson(response, 200, skills);
    return;
  }

  sendJson(response, 405, {
    error: "method_not_allowed"
  });
}

async function handleSkillBundleExport(request, response) {
  if (request.method !== "GET") {
    sendJson(response, 405, {
      error: "method_not_allowed"
    });
    return;
  }

  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
  const skillId = url.searchParams.get("id") ?? "";

  if (!skillId) {
    sendJson(response, 400, {
      error: "skill_id_required"
    });
    return;
  }

  sendJson(response, 200, await exportSavedSkillBundle(skillId));
}

async function handleSkillBundleImport(request, response) {
  if (request.method !== "POST") {
    sendJson(response, 405, {
      error: "method_not_allowed"
    });
    return;
  }

  const body = await readBody(request);
  const parsed = body ? JSON.parse(body) : {};
  const bundle = parsed.bundle && typeof parsed.bundle === "object" ? parsed.bundle : parsed;
  sendJson(response, 200, await importSavedSkillBundle(bundle));
}

async function handleMemory(request, response) {
  if (request.method === "GET") {
    sendJson(response, 200, await readSavedMemory());
    return;
  }

  if (request.method === "POST") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const memory = await saveMemory(parsed.memory && typeof parsed.memory === "object" ? parsed.memory : parsed);
    sendJson(response, 200, memory);
    return;
  }

  sendJson(response, 405, {
    error: "method_not_allowed"
  });
}

async function handleMeetingAgent(request, response) {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
  const pathname = url.pathname;

  if (request.method === "GET" && pathname === "/api/jarvis/meeting-agent/snapshot") {
    const controller = await getPreviewMeetingAgentController();
    sendJson(response, 200, controller.snapshot());
    return;
  }

  if (request.method === "POST" && pathname === "/api/jarvis/meeting-agent/sessions") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const input = parsed.input && typeof parsed.input === "object" ? parsed.input : parsed;
    const controller = await getPreviewMeetingAgentController();
    const session = controller.createSession(input);
    await persistMeetingAgentController();
    sendJson(response, 200, session);
    return;
  }

  const sessionPrefix = "/api/jarvis/meeting-agent/sessions/";
  if (request.method === "PATCH" && pathname.startsWith(sessionPrefix)) {
    const body = await readBody(request);
    const sessionId = decodeURIComponent(pathname.slice(sessionPrefix.length));
    const parsed = body ? JSON.parse(body) : {};
    const updates = parsed.updates && typeof parsed.updates === "object" ? parsed.updates : parsed;
    const controller = await getPreviewMeetingAgentController();
    const session = controller.updateSession(sessionId, updates);
    await persistMeetingAgentController();
    sendJson(response, session ? 200 : 404, session ?? null);
    return;
  }

  if (request.method === "POST" && pathname === "/api/jarvis/meeting-agent/transcripts") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const input = parsed.input && typeof parsed.input === "object" ? parsed.input : parsed;
    const controller = await getPreviewMeetingAgentController();
    const decision = controller.ingestTranscript(input);
    await persistMeetingAgentController();
    sendJson(response, 200, decision);
    return;
  }

  sendJson(response, 405, {
    error: "method_not_allowed"
  });
}

async function handleMeetingAudio(request, response) {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
  const pathname = url.pathname;

  if (request.method === "GET" && pathname === "/api/jarvis/meeting-audio/snapshot") {
    const controller = await getPreviewMeetingAudioBridgeController();
    sendJson(response, 200, controller.snapshot());
    return;
  }

  if (request.method === "POST" && pathname === "/api/jarvis/meeting-audio/devices") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const device = parsed.device && typeof parsed.device === "object" ? parsed.device : parsed;
    const controller = await getPreviewMeetingAudioBridgeController();
    const registeredDevice = controller.registerDevice(device);
    await persistMeetingAudioBridgeController();
    sendJson(response, 200, registeredDevice);
    return;
  }

  if (request.method === "POST" && pathname === "/api/jarvis/meeting-audio/bridges") {
    const body = await readBody(request);
    const parsed = body ? JSON.parse(body) : {};
    const input = parsed.input && typeof parsed.input === "object" ? parsed.input : parsed;
    const controller = await getPreviewMeetingAudioBridgeController();
    const bridge = controller.startBridge(input);
    await persistMeetingAudioBridgeController();
    sendJson(response, 200, bridge);
    return;
  }

  const bridgePrefix = "/api/jarvis/meeting-audio/bridges/";
  if (request.method === "PATCH" && pathname.startsWith(bridgePrefix)) {
    const body = await readBody(request);
    const suffix = pathname.slice(bridgePrefix.length);
    const [rawBridgeId, action] = suffix.split("/");
    const bridgeId = decodeURIComponent(rawBridgeId ?? "");
    const parsed = body ? JSON.parse(body) : {};
    const controller = await getPreviewMeetingAudioBridgeController();
    const bridge =
      action === "stage"
        ? controller.updateStage(bridgeId, parsed.stage, parsed.message)
        : action === "stop"
          ? controller.stopBridge(bridgeId, parsed.reason)
          : undefined;

    await persistMeetingAudioBridgeController();
    sendJson(response, bridge ? 200 : 404, bridge ?? null);
    return;
  }

  sendJson(response, 405, {
    error: "method_not_allowed"
  });
}

async function handleHealth(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (projectDatabaseInitError) {
    sendJson(response, 503, {
      ok: false,
      mode: "studio",
      studioBridge: false,
      code: "PROJECT_DATABASE_INIT",
      message: projectDatabaseInitSafeMessage
    });
    return;
  }
  sendJson(response, 200, { ok: true, mode: "studio", studioBridge: true });
}

async function serveStatic(request, response) {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
  const rawPath = decodeURIComponent(url.pathname);
  const safePath = path.normalize(rawPath).replace(/^(\.\.[/\\])+/, "");
  const requestedPath = path.join(staticRoot, safePath === path.sep ? "index.html" : safePath);
  const resolvedPath = requestedPath.startsWith(staticRoot) ? requestedPath : path.join(staticRoot, "index.html");

  try {
    const stat = await fs.stat(resolvedPath);
    const filePath = stat.isDirectory() ? path.join(resolvedPath, "index.html") : resolvedPath;
    const content = await fs.readFile(filePath);
    if (path.extname(filePath) === ".html") response.setHeader("Cache-Control", "no-store");
    response.writeHead(200, {
      "Content-Type": MIME_TYPES.get(path.extname(filePath)) ?? "application/octet-stream"
    });
    response.end(content);
  } catch {
    const content = await fs.readFile(path.join(staticRoot, "index.html"));
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8"
    });
    response.end(content);
  }
}

function handleRequest(request, response, expectedHost) {
  if ((request.url ?? '').startsWith('/api/jarvis/reference-media/')) {
    void publicReferenceMedia.serve(request, response);
    return;
  }
  if ((request.url ?? "").startsWith("/health")) {
    void handleHealth(request, response).catch(error => {
      sendJson(response, 500, {
        error: "health_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/model-config")) {
    void handleModelConfig(request, response).catch(error => {
      sendJson(response, 500, {
        error: "model_config_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/skill-stats")) {
    void handleSkillStats(request, response).catch(error => {
      sendJson(response, 500, {
        error: "skill_stats_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/skills/export")) {
    void handleSkillBundleExport(request, response).catch(error => {
      sendJson(response, 500, {
        error: "skill_export_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/skills/import")) {
    void handleSkillBundleImport(request, response).catch(error => {
      sendJson(response, 500, {
        error: "skill_import_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/skills")) {
    void handleSkills(request, response).catch(error => {
      sendJson(response, 500, {
        error: "skills_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/memory")) {
    void handleMemory(request, response).catch(error => {
      sendJson(response, 500, {
        error: "memory_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/meeting-agent")) {
    void handleMeetingAgent(request, response).catch(error => {
      sendJson(response, 500, {
        error: "meeting_agent_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/meeting-audio")) {
    void handleMeetingAudio(request, response).catch(error => {
      sendJson(response, 500, {
        error: "meeting_audio_error",
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  const modelDiscoveryPath = "/api/jarvis/discover-models";
  if (request.url === "/api/jarvis/studio-timeline/export") {
    void handleTimelineExport(request,response,expectedHost);
    return;
  }
  if ((request.url ?? "").startsWith("/api/jarvis/blender-production/")) {
    void handleBlenderProductionArtifact(request, response, expectedHost, path.join(dataDirectory, 'outputs', 'production'), async ref => {
      if (projectDatabaseInitError) throw Error('Project database unavailable');
      previewStudioBridge ??= createPreviewStudioBridge(dataDirectory, sendStudioWorkflowEvent, previewProjects);
      return previewStudioBridge.getBlenderProduction(ref);
    });
    return;
  }
  if ((request.url ?? "").startsWith("/api/jarvis/studio-media/")) {
    if(request.method==="POST") void storeBrowserPlayback(request,response,path.join(dataDirectory,"outputs"),expectedHost);
    else void serveStudioLocalMedia(request, response, path.join(dataDirectory, "outputs"));
    return;
  }
  if ((request.url ?? "").startsWith("/api/jarvis/studio-image/")) {
    const match = /^\/api\/jarvis\/studio-image\/([\w-]+)\/([\w-]+)\/([\w-]+\.(png|jpg|jpeg|webp))$/i.exec(request.url);
    if (request.method !== "GET" || request.headers.host !== expectedHost || request.headers["sec-fetch-site"] === "cross-site" || !match) {
      response.writeHead(403); response.end(); return;
    }
    const file = path.join(dataDirectory, "outputs", match[1], match[2], match[3]);
    void fs.readFile(file).then(bytes => {
      response.writeHead(200, { "content-type": `image/${match[4].toLowerCase().replace("jpg", "jpeg")}`, "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600" });
      response.end(bytes);
    }).catch(() => { response.writeHead(404); response.end(); });
    return;
  }
  if ((request.url ?? "").split("?", 1)[0] === "/api/jarvis/video-studio") {
    if (projectDatabaseInitError) {
      sendJson(response, 503, {
        code: "PROJECT_DATABASE_INIT",
        error: projectDatabaseInitSafeMessage
      });
      return;
    }
    void handleStudioPreviewRequest(request, response, expectedHost, () => {
      previewStudioBridge ??= createPreviewStudioBridge(dataDirectory, sendStudioWorkflowEvent, previewProjects);
      return previewStudioBridge;
    });
    return;
  }
  if (
    (request.url ?? "").startsWith("/api/jarvis/discover-models") &&
    new URL(request.url ?? "/", `http://${expectedHost}`).pathname === modelDiscoveryPath
  ) {
    void handleModelDiscoveryRequest(request, response, { expectedHost });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/ask-ai")) {
    void handleAskAi(request, response).catch(error => {
      const message = errorMessage(error);
      sendJson(response, 500, {
        text: `AI gateway error: ${message}`,
        configured: false,
        error: "gateway_error",
        message
      });
    });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/agent-progress")) {
    handleAgentProgress(request, response);
    return;
  }

  // Retired provider: do not forward legacy requests or fall through to SPA HTML.
  if ((request.url ?? "").split("?", 1)[0] === "/api/jarvis/tts/chattts") {
    sendJson(response, 410, { ok: false, error: "tts_provider_removed" });
    return;
  }

  if ((request.url ?? "").startsWith("/api/jarvis/tts/provider")) {
    void handleTtsProvider(request, response).catch(error => {
      sendJson(response, 500, {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  void serveStatic(request, response).catch(error => {
    response.writeHead(500, {
      "Content-Type": "text/plain; charset=utf-8"
    });
    response.end(error instanceof Error ? error.message : String(error));
  });
}

function listenOnAvailablePort(nextPort, attemptsLeft = strictPort ? 0 : 100) {
  const expectedHost = `${publicHost}:${publicPort ?? nextPort}`;
  const server = http.createServer((request, response) => {
    handleRequest(request, response, expectedHost);
  });
  server.on("upgrade", (request, socket) => {
    try { if (!handleAgentProgressUpgrade(request, socket, expectedHost)) socket.destroy(); }
    catch { socket.destroy(); }
  });
  activeServers.add(server);

  server.once("error", error => {
    if ((error.code === "EADDRINUSE" || error.code === "EACCES") && attemptsLeft > 0 && nextPort < 65_535) {
      activeServers.delete(server);
      server.close();
      listenOnAvailablePort(nextPort + 1, attemptsLeft - 1);
      return;
    }

    throw error;
  });

  server.listen(nextPort, bindHost, () => {
    if (nextPort !== port) console.warn(`端口 ${port} 已被占用。请关闭旧标签页，使用下面的完整 Studio 地址。`);
    console.log(`pi-漫剧 preview: http://${expectedHost}/`);
    console.log(`完整 Studio（含本地项目库）：http://${expectedHost}/`);
    console.log("Jarvis AI gateway: /api/jarvis/ask-ai");
    console.log("Jarvis agent progress stream: /api/jarvis/agent-progress");
    console.log("Jarvis agent progress websocket: /api/jarvis/agent-progress-ws");
    console.log("Jarvis Studio workflow websocket: /api/jarvis/video-studio-workflow-ws");
    console.log("Jarvis TTS provider gateway: /api/jarvis/tts/provider");
  });
}

listenOnAvailablePort(port);
