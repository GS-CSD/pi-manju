import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const previewScriptPath = path.resolve(__dirname, "..", "..", "scripts", "preview-with-ai.mjs");
const devScriptPath = path.resolve(__dirname, "..", "..", "scripts", "dev-with-ai.mjs");
const buildPreviewGatewayPath = path.resolve(__dirname, "..", "..", "scripts", "build-preview-gateway.mjs");
const builtPreviewGatewayPath = path.resolve(__dirname, "..", "..", "dist", "server", "preview-with-ai.mjs");

describe("preview script", () => {
  it("supports strict fixed-port startup for launch scripts", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("strictPort");
    expect(script).toContain("--strict-port");
    expect(script).toContain("attemptsLeft = strictPort ? 0 : 100");
  });

  it("exposes a websocket progress channel for incremental model rendering", () => {
    const previewScript = readFileSync(previewScriptPath, "utf8");
    const devScript = readFileSync(devScriptPath, "utf8");

    for (const script of [previewScript, devScript]) {
      expect(script).toContain("/api/jarvis/agent-progress-ws");
      expect(script).toContain("handleAgentProgressUpgrade");
      expect(script).toContain("createProgressChannels()");
      expect(script).toContain('from "./server/progress.mjs"');
    }
    expect(previewScript).toContain('kind: "model.delta"');
    expect(previewScript).toContain("stream: true");
  });

  it("handles health and model configuration in the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    expect(script).toContain("await readSavedModelConfig()");
    expect(script).toContain("async function handleHealth(");
  });

  it("routes preview chat through the model-driven agent loop in the Node host", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const handler = script.match(/async function handleAskAi[\s\S]*?function normalizeTtsProviderRequest/)?.[0] ?? "";

    expect(script).toContain("createJarvisRuntime");
    expect(script).toContain("createPreviewAgentPlan");
    expect(script).toContain("runPreviewAgentLoop");
    expect(handler).toContain("runPreviewAgentLoop");
    expect(handler).not.toContain("askConfiguredModel({");
  });

  it("builds deterministic preview agent plans without model planning", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const planBuilder = script.match(/function createPreviewAgentPlan[\s\S]*?function formatWebSearchResultForModel/)?.[0] ?? "";
    const dispatch = script.match(/function previewDispatchDecision[\s\S]*?function previewMediaWorkflowInputFromRequest/)?.[0] ?? "";

    expect(script).toContain("previewDispatchDecision");
    expect(script).toContain("previewDispatchKindForNeeds");
    expect(dispatch).not.toContain("shouldCallPlanner");
    expect(planBuilder).toContain("function createPreviewAgentPlan(request, dispatch = previewDispatchDecision(request))");
    expect(planBuilder).not.toContain("askConfiguredModel");
    expect(planBuilder).not.toContain("previewAgentPlannerRequest");
    expect(planBuilder).toContain('if (dispatch.kind === "media_workflow")');
    expect(planBuilder).toContain("id: PREVIEW_MEDIA_WORKFLOW_INTAKE_STEP_ID");
    expect(planBuilder).toContain('} else if (dispatch.kind === "direct_answer" || dispatch.kind === "research_then_answer")');
    expect(planBuilder).toContain('toolName: "ask_model"');
    expect(planBuilder).toContain('toolName: "web_search"');
    expect(planBuilder).toContain("query: request.message");
  });

  it("persists skill invocation stats through the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain(".jarvis-skill-stats.json");
    expect(script).toContain("/api/jarvis/skill-stats");
    expect(script).toContain("readSavedSkillStats");
    expect(script).toContain("saveSkillStats");
  });

  it("persists skill packages through the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain(".jarvis-skills.json");
    expect(script).toContain("/api/jarvis/skills");
    expect(script).toContain("readSavedSkills");
    expect(script).toContain("saveSkills");
    expect(script).toContain("handleSkills");
  });

  it("supports skill federation import and export through the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("createSkillFederationBundle");
    expect(script).toContain("importSkillFederationBundle");
    expect(script).toContain("handleSkillBundleExport");
    expect(script).toContain("handleSkillBundleImport");
    expect(script).toContain("/api/jarvis/skills/export");
    expect(script).toContain("/api/jarvis/skills/import");
  });

  it("persists timestamped memories through the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain(".jarvis-memory.json");
    expect(script).toContain("/api/jarvis/memory");
    expect(script).toContain("readSavedMemory");
    expect(script).toContain("saveMemory");
  });

  it("exposes meeting agent and audio bridge state through the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("createMeetingAgentController");
    expect(script).toContain("createMeetingAudioBridgeController");
    expect(script).toContain(".jarvis-meeting-agent.json");
    expect(script).toContain(".jarvis-meeting-audio.json");
    expect(script).toContain("/api/jarvis/meeting-agent/snapshot");
    expect(script).toContain("/api/jarvis/meeting-agent/sessions");
    expect(script).toContain("/api/jarvis/meeting-agent/transcripts");
    expect(script).toContain("/api/jarvis/meeting-audio/snapshot");
    expect(script).toContain("/api/jarvis/meeting-audio/devices");
    expect(script).toContain("/api/jarvis/meeting-audio/bridges");
    expect(script).toContain("handleMeetingAgent");
    expect(script).toContain("handleMeetingAudio");
  });

  it("serves meeting snapshots from local controllers", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const meetingAgentHandler = script.match(/async function handleMeetingAgent[\s\S]*?async function handleMeetingAudio/)?.[0] ?? "";
    const meetingAudioHandler = script.match(/async function handleMeetingAudio[\s\S]*?async function handleHealth/)?.[0] ?? "";

    expect(meetingAgentHandler).toContain("getPreviewMeetingAgentController()");
    expect(meetingAudioHandler).toContain("getPreviewMeetingAudioBridgeController()");
  });

  it("does not expose automatic memory learning in the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).not.toContain("JARVIS_MEMORY_SUGGESTION:");
    expect(script).not.toContain("extractMemorySuggestion");
    expect(script).not.toContain("memorySuggestion");
  });

  it("extracts multimodal image artifacts in the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("responseTextFromContent");
    expect(script).toContain("imageUrlFromContentPart");
    expect(script).toContain("image_url");
    expect(script).toContain("shouldFallbackImageGenerationToChat");
  });

  it("preserves text-only image model responses in the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).not.toContain("enforceImageArtifact");
    expect(script).not.toContain("image_artifact_missing");
    expect(script).toContain("toolResults: [...toolContexts, ...(result.toolResults ?? [])]");
  });

  it("keeps removed native desktop automation out of both preview entrypoints", () => {
    for (const file of [previewScriptPath, builtPreviewGatewayPath]) {
      const script = readFileSync(file, "utf8");
      expect(script).not.toMatch(/function (?:executeDesktopCommand|handleDesktopExecute|normalizeDesktopCommand|launchAppByName)\(/);
      expect(script).not.toContain('"desktop.execute":');
      expect(script).not.toContain("Jarvis only supports safe open/search/file/terminal desktop actions");
    }
    const source = readFileSync(previewScriptPath, "utf8");
    expect(source).toContain("runTerminalCommand");
    expect(source).toContain("validateTerminalCommand");
    expect(source).toContain("TERMINAL_DESTRUCTIVE_PATTERNS");
  });

  it("does not install, start or expose the removed Feishu CLI integration", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    expect(script).not.toMatch(/feishuCli|FEISHU_CLI|larksuite\/cli|lark-cli|feishu-cli/);
    expect(script).toContain("/api/jarvis/meeting-agent");
    expect(script).toContain("/api/jarvis/meeting-audio");
  });

  it("rejects retired ChatTTS instead of proxying it", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).not.toContain("CHAT_TTS_DEFAULT_URL");
    expect(script).not.toContain("handleChatTts");
    expect(script).not.toContain("normalizeChatTtsRequest");
    expect(script).toContain('sendJson(response, 410, { ok: false, error: "tts_provider_removed" })');
  });

  it("routes custom TTS provider requests through the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("normalizeTtsProviderRequest");
    expect(script).toContain("handleTtsProvider");
    expect(script).toContain("/api/jarvis/tts/provider");
    expect(script).toContain("JARVIS_TTS_PROVIDER");
    expect(script).toContain(": \"aliyun\"");
    expect(script).toContain("JARVIS_TTS_BASE_URL");
    expect(script).toContain("JARVIS_TTS_API_KEY");
    expect(script).toContain("DASHSCOPE_API_KEY");
    expect(script).toContain("ALIYUN_DASHSCOPE_API_KEY");
    expect(script).toContain("ALIBABA_CLOUD_API_KEY");
    expect(script).toContain("audio/speech");
    expect(script).toContain("ALIYUN_DASHSCOPE_TTS_URL");
    expect(script).toContain("cosyvoice-v3-flash");
    expect(script).toContain("sample_rate");
    expect(script).toContain("MINIMAX_TTS_URL");
    expect(script).toContain("speech-2.8-turbo");
    expect(script).toContain("output_format: \"hex\"");
    expect(script).toContain("VOLCENGINE_TTS_URL");
    expect(script).toContain("JARVIS_TTS_APP_ID");
    expect(script).toContain("appid: ttsRequest.appId");
    expect(script).toContain("Bearer;${ttsRequest.apiKey}");
  });

  it("loads local environment files before development and preview gateways read credentials", () => {
    const previewScript = readFileSync(previewScriptPath, "utf8");
    const devScript = readFileSync(devScriptPath, "utf8");

    for (const script of [previewScript, devScript]) {
      expect(script).toContain("loadLocalEnvFiles");
      expect(script).toContain("loadLocalEnvFiles(workspaceRoot)");
      expect(script.indexOf("loadLocalEnvFiles(workspaceRoot)")).toBeLessThan(script.indexOf('"/api/jarvis/ask-ai"'));
    }
  });

  it("does not expose a fixed media workflow runner through the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).not.toContain("createMediaWorkflowRuntime");
    expect(script).not.toContain("runMediaWorkflow");
    expect(script).not.toContain("handleMediaWorkflowRun");
    expect(script).not.toContain("/api/jarvis/media-workflow/run");
    expect(script).not.toContain('from "@jarvis/runtime/mediaWorkflow"');
  });

  it("forces explicit workflow generation requests through the preview model agent", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const planBuilder = script.match(/function createPreviewAgentPlan[\s\S]*?function formatWebSearchResultForModel/)?.[0] ?? "";

    expect(script).toContain("previewShouldForceMediaWorkflow");
    expect(script).toContain("previewMediaWorkflowInputFromRequest");
    expect(planBuilder).not.toContain('toolName: "media_workflow"');
    expect(planBuilder).toContain('dispatch.kind === "media_workflow"');
    expect(planBuilder).toContain('toolName: "ask_model"');
    expect(planBuilder).not.toContain('toolName !== "ask_model"');
  });

  it("passes Wan2.2 video capability policy into preview model workflow generation", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const workflowPolicy = script.slice(
      script.indexOf("function requestWithPreviewMediaWorkflowGenerationPolicy"),
      script.indexOf("async function runPreviewAgentLoop")
    );

    expect(script).toContain("PREVIEW_WAN_VIDEO_TASKS");
    expect(script).toContain("previewWanCapabilityPolicyLines");
    expect(workflowPolicy).toContain("...previewWanCapabilityPolicyLines(dispatch.mediaInput)");
    expect(workflowPolicy).toContain("...previewWanStructuredOutputContractLines()");
    expect(script).toContain("Wan2.2 capability contract");
    expect(script).toContain("t2v-A14B");
    expect(script).toContain("i2v-A14B");
    expect(script).toContain("s2v-14B");
    expect(script).toContain("animate-14B");
    expect(script).toContain("commandPreview");
    expect(script).toContain("missingInputs");
  });

  it("uses dispatcher-canonical preview inputs for executable tools and model answers", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const planBuilder = script.match(/function createPreviewAgentPlan[\s\S]*?function formatWebSearchResultForModel/)?.[0] ?? "";
    const runner = script.slice(
      script.indexOf("async function runPreviewAgentLoop"),
      script.indexOf("function parseProviderTextFromBody")
    );

    expect(script).not.toContain("previewAgentPlannerRequest");
    expect(script).not.toContain("previewCanonicalInputForTool");
    expect(planBuilder).not.toContain("dispatch.desktopCommand");
    expect(planBuilder).toContain("command: dispatch.terminalCommand ?? terminalCommandFromMessage(request.message)");
    expect(planBuilder).toContain("input: request");
    expect(planBuilder).toContain("query: request.message");
    expect(runner).toContain("const dispatch = previewDispatchDecision(request)");
    expect(runner).not.toContain("executeDesktopCommand");
    expect(runner).toContain("runTerminalCommand(dispatch.terminalCommand ?? stringFromUnknown(inputRecord?.command) ?? \"\"");
    expect(runner).toContain("requestWithPreviewMediaWorkflowGenerationPolicy");
    expect(runner).toContain("message: stringFromUnknown(inputRecord?.message) ?? request.message");
    expect(runner).not.toContain("runMediaWorkflow(dispatch.mediaInput ?? input)");
  });

  it("keeps preview dispatch lifecycle stage-limited", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const planBuilder = script.match(/function createPreviewAgentPlan[\s\S]*?function formatWebSearchResultForModel/)?.[0] ?? "";

    expect(planBuilder).toContain("if (dispatch.needsTerminal)");
    expect(planBuilder).not.toContain("dispatch.needsDesktop");
    expect(planBuilder).toContain("if (dispatch.needsSearch)");
    expect(planBuilder).not.toContain('toolName: "media_workflow"');
    expect(planBuilder).not.toContain("availableToolSet");
    expect(planBuilder).not.toContain("plannerResponse");
  });

  it("keeps preview model-requested tools runtime-controlled and allowlisted", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const runner = script.slice(
      script.indexOf("async function runPreviewAgentLoop"),
      script.indexOf("function stripCommandVerb")
    );

    expect(script).toContain("JARVIS_TOOL_CALL:");
    expect(script).toContain("parsePreviewControlledModelToolRequest");
    expect(script).toContain("previewControlledModelToolsForDispatch");
    expect(script).toContain("MAX_PREVIEW_CONTROLLED_MODEL_TOOL_CALLS");
    expect(script).toContain('dispatch.kind === "research_then_answer"');
    expect(script).toContain('return ["web_search"]');
    expect(script).toContain("model tool request was blocked");
    expect(script).toContain("previewControlledToolStepId");
    expect(script).toContain("function previewAgentToolResult(label, content, data)");
    expect(script).toContain("...(data === undefined ? {} : { data })");
    expect(script).toContain("observation.output");
    expect(script).toContain('return `ask_model:controlled_tool:${toolName}:${index}`');
    expect(runner).toContain("controller: ({ lastObservation })");
    expect(runner).toContain("controlledToolRequest");
    expect(runner).toContain("id: previewControlledToolStepId(toolName, nextControlledToolIndex)");
    expect(runner).toContain("isPreviewControlledToolStep(lastObservation.stepId)");
    expect(runner).toContain("const rawModelResponse = await askConfiguredModel(modelRequest, {");
    expect(runner).not.toContain("modelResponse = await runPreviewControlledModelToolLoop");
  });

  it("does not expose retired Harness routes or CLI execution in either gateway", () => {
    for (const file of [previewScriptPath, devScriptPath]) {
      const script = readFileSync(file, "utf8");
      expect(script).not.toMatch(/openharness/i);
      expect(script).not.toContain("handleOpenHarnessRun");
      expect(script).toContain("/api/jarvis/ask-ai");
    }
  });

  it("does not keep fixed media provider calls in the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).not.toContain("normalizeMediaWorkflowProviderConfig");
    expect(script).not.toContain("openaiMediaGenerationUrl");
    expect(script).not.toContain("callMediaProvider");
    expect(script).not.toContain("JARVIS_MEDIA_LLM_BASE_URL");
    expect(script).not.toContain("JARVIS_MEDIA_IMAGE_BASE_URL");
    expect(script).not.toContain("JARVIS_MEDIA_VIDEO_BASE_URL");
    expect(script).not.toContain("JARVIS_MEDIA_VOICE_BASE_URL");
    expect(script).not.toContain("JARVIS_MEDIA_BGM_BASE_URL");
  });

  it("does not synthesize preview media artifacts outside the model response", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).not.toContain("previewMediaDataUrl");
    expect(script).not.toContain("data:video/mp4;base64");
    expect(script).not.toContain("inlineSvgDataUrl");
    expect(script).not.toContain("jarvis-preview://${kind}");
  });

  it("explains upstream authentication failures from relay gateways", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("isUpstreamAuthenticationFailure");
    expect(script).toContain("formatProviderErrorResponseText");
    expect(script).toContain("upstream model authentication failed");
    expect(script).toContain("Check the relay account/API Key");
  });

  it("explains insufficient balance failures from relay gateways", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("isInsufficientBalanceFailure");
    expect(script).toContain("insufficient account balance");
    expect(script).toContain("Recharge the account");
  });

  it("routes gpt-5 family models through the Responses API", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).toContain("responsesUrl");
    expect(script).toContain("shouldUseResponsesApi");
    expect(script).toContain("/v1/responses");
    expect(script).toContain("output_text");
    expect(script).toContain("useResponsesEndpoint ? responsesUrl");
  });

  it("does not serve fixed media workflow runs from the Vite development gateway", () => {
    const script = readFileSync(devScriptPath, "utf8");

    expect(script).not.toContain("/api/jarvis/media-workflow/run");
    expect(script).not.toContain("createMediaWorkflowRuntime");
    expect(script).not.toContain("handleMediaWorkflowRun");
    expect(script).not.toContain("runMediaWorkflow");
  });

  it("routes Vite development chat through the agent loop so workflow requests create artifacts", () => {
    const script = readFileSync(devScriptPath, "utf8");
    const handler = script.match(/server\.middlewares\.use\("\/api\/jarvis\/ask-ai"[\s\S]*?server\.middlewares\.use\("\/api\/jarvis\/agent-progress"/)?.[0] ?? "";

    expect(handler).toContain("askWithAgentLoop");
    expect(handler).toContain("createJarvisRuntime");
    expect(handler).not.toContain("planModel: askConfiguredModel");
    expect(handler).not.toContain("runMediaWorkflow");
    expect(handler).not.toContain("const aiResponse = await askConfiguredModel");
  });



  it("bundles the preview gateway before plain Node starts it", () => {
    const script = readFileSync(buildPreviewGatewayPath, "utf8");

    expect(script).toContain("preview-with-ai.mjs");
    expect(script).toContain("dist/server");
    expect(script).toContain("rollupOptions");
    expect(script).toContain("@jarvis/runtime");
    expect(script).toContain("target: \"node20\"");
    expect(script).not.toContain("external: [\"@jarvis/runtime\"]");
  });

  it("avoids the runtime barrel import so plain Node can start the preview gateway", () => {
    const script = readFileSync(previewScriptPath, "utf8");

    expect(script).not.toContain('from "@jarvis/runtime";');
    expect(script).not.toContain('from "@jarvis/runtime/openHarnessAdapter"');
    expect(script).not.toContain('from "@jarvis/runtime/mediaWorkflow"');
    expect(script).toContain('from "@jarvis/runtime/skills"');
    expect(script).toContain('from "@jarvis/runtime/skillFederation"');
    expect(script).toContain('from "@jarvis/runtime/skillChain"');
  });
});

