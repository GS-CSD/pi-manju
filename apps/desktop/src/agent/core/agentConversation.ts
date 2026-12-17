import type { JarvisRuntime } from "@jarvis/runtime";
import type { AgentLoopObservation, AgentLoopPlan, AgentLoopRunResult, AgentLoopStep } from "@jarvis/runtime/agentLoop";
import type { JarvisEvent } from "@jarvis/shared";
import type { DesktopExecutionResult } from "../../hostExecutionTypes";
import type { AskAiRequest, AskAiResponse } from "../../llm";
import { mediaWorkflowGoalFromText, type MediaWorkflowRequirement } from "../../mediaWorkflowIntent";
import type { TerminalCommandRequest, TerminalCommandResult } from "../../terminalRunner";
import { wanVideoCapabilityPolicyLines, wanVideoStructuredOutputContractLines } from "../../wanVideoWorkflow";

export type AskWithAgentLoopOptions = {
  askModel: (request: AskAiRequest) => Promise<AskAiResponse>;
  searchWeb?: (input: WebSearchInput) => Promise<WebSearchResult> | WebSearchResult;
  executeDesktop?: (command: string) => Promise<DesktopExecutionResult> | DesktopExecutionResult;
  runTerminal?: (request: TerminalCommandRequest) => Promise<TerminalCommandResult> | TerminalCommandResult;
  onEvent?: (event: JarvisEvent) => void;
};

export type WebSearchInput = {
  query: string;
  locale?: AskAiRequest["locale"];
};

export type WebSearchResultItem = {
  title: string;
  url: string;
  snippet?: string;
  source?: string;
  publishedAt?: string;
};

export type WebSearchResult = {
  ok: boolean;
  summary: string;
  results?: WebSearchResultItem[];
  error?: string;
  retryable?: boolean;
};

type ObservationForModel = {
  toolName: string;
  summary?: string;
  output?: unknown;
  error?: string;
};

type ControlledModelToolRequest = {
  toolName: string;
  input: Record<string, unknown>;
};

type ControlledModelToolParseResult =
  | {
      kind: "none";
    }
  | {
      kind: "valid";
      request: ControlledModelToolRequest;
    }
  | {
      kind: "invalid";
      summary: string;
      error: string;
    };

const MODEL_TOOL_CALL_MARKER = "JARVIS_TOOL_CALL:";
const MAX_CONTROLLED_MODEL_TOOL_CALLS = 2;
const MEDIA_WORKFLOW_INTAKE_STEP_ID = "media_workflow_intake";
const MEDIA_WORKFLOW_DESIGN_STEP_ID = "media_workflow_design";
const MEDIA_WORKFLOW_REPAIR_STEP_ID = "media_workflow_repair";

function recordFromUnknown(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function stringFromUnknown(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function outputTextFromObservation(observation: AgentLoopObservation): string {
  const output = recordFromUnknown(observation.output);
  return stringFromUnknown(output?.text) ?? observation.summary ?? "";
}

function balancedJsonFromText(text: string): string[] {
  const candidates: string[] = [];
  const startIndexes = [...text.matchAll(/[{\[]/g)].map(match => match.index ?? -1).filter(index => index >= 0);

  for (const startIndex of startIndexes) {
    const opener = text[startIndex];
    const closer = opener === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let index = startIndex; index < text.length; index += 1) {
      const char = text[index];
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
          candidates.push(text.slice(startIndex, index + 1));
          break;
        }
      }
    }
  }

  return candidates;
}

function valueHasWorkflowNodes(value: unknown): boolean {
  const record = recordFromUnknown(value);
  if (!record) {
    return false;
  }

  const workflow = recordFromUnknown(record.workflow);
  const output = recordFromUnknown(record.output);
  return (
    (Array.isArray(record.nodes) && record.nodes.length > 0) ||
    (Array.isArray(workflow?.nodes) && workflow.nodes.length > 0) ||
    valueHasWorkflowNodes(record.plan) ||
    valueHasWorkflowNodes(output?.workflow) ||
    valueHasWorkflowNodes(output?.plan)
  );
}

function mediaWorkflowTextHasNodes(text: string): boolean {
  if (!/"workflow"\s*:|"nodes"\s*:/i.test(text)) {
    return false;
  }

  for (const candidate of balancedJsonFromText(text)) {
    try {
      if (valueHasWorkflowNodes(JSON.parse(candidate) as unknown)) {
        return true;
      }
    } catch {
      // Keep scanning later balanced JSON candidates.
    }
  }

  return false;
}

function responseSummary(response: AskAiResponse): string {
  return response.text.trim() || response.error || "Model returned an empty response.";
}

function modelResultOk(response: AskAiResponse): boolean {
  return Boolean(response.configured) && !response.error;
}

function shouldSearchBeforeAnswer(message: string): boolean {
  return /\b(current|latest|today|news|search|web|online|recent)\b/i.test(message) || /(今天|今日|最新|新闻|联网|搜索|实时|查询)/u.test(message);
}

function shouldUseDesktopTool(message: string): boolean {
  return /^(open|launch|run|read|cat|show|list|ls|dir|create file)\b/i.test(message.trim()) || /^(打开|启动|读取|查看|列出|查看目录|创建文件)/u.test(message.trim());
}

function terminalCommandFromMessage(message: string): string {
  return message
    .trim()
    .replace(/^(?:terminal|shell|cmd|powershell|run command|execute command|run|execute|执行命令|运行命令|执行|运行)\s*/i, "")
    .trim();
}

function looksLikeTerminalCommand(command: string): boolean {
  return /^(?:pnpm|npm|yarn|node|python|py|git|npx|tsc|vitest|pytest|dir|ls|Get-ChildItem|cat|type|echo)\b/i.test(
    command.trim()
  );
}

function shouldUseTerminalTool(message: string): boolean {
  const trimmed = message.trim();
  if (/^(?:terminal|shell|cmd|powershell|run command|execute command|执行命令|运行命令)\s+/i.test(trimmed)) {
    return true;
  }

  const commandMatch = /^(?:run|execute|执行|运行)\s+([\s\S]+)$/i.exec(trimmed);
  return commandMatch ? looksLikeTerminalCommand(commandMatch[1] ?? "") : false;
}

function parseControlledModelToolRequest(text: string): ControlledModelToolParseResult {
  const trimmed = text.trim();
  if (!trimmed.startsWith(MODEL_TOOL_CALL_MARKER)) {
    return { kind: "none" };
  }

  const payload = trimmed.slice(MODEL_TOOL_CALL_MARKER.length).trim();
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

type AgentDispatchKind =
  | "direct_answer"
  | "research_then_answer"
  | "terminal_action"
  | "desktop_action"
  | "media_workflow";

type AgentDispatchDecision = {
  kind: AgentDispatchKind;
  title: string;
  reason: string;
  needsTerminal: boolean;
  needsDesktop: boolean;
  needsMediaWorkflow: boolean;
  needsSearch: boolean;
  hasExternalTools: boolean;
  terminalCommand: string | null;
  desktopCommand: string | null;
  mediaGoal: MediaWorkflowRequirement | null;
};

function dispatchKindForNeeds(input: {
  needsTerminal: boolean;
  needsDesktop: boolean;
  needsMediaWorkflow: boolean;
  needsSearch: boolean;
}): AgentDispatchKind {
  if (input.needsMediaWorkflow) {
    return "media_workflow";
  }

  if (input.needsTerminal) {
    return "terminal_action";
  }

  if (input.needsDesktop) {
    return "desktop_action";
  }

  if (input.needsSearch) {
    return "research_then_answer";
  }

  return "direct_answer";
}

function dispatchReason(kind: AgentDispatchKind): string {
  switch (kind) {
    case "media_workflow":
      return "The request asks for a media/video workflow, so the root model should design it directly.";
    case "terminal_action":
      return "The request is an explicit safe shell/development command.";
    case "desktop_action":
      return "The request is an explicit local desktop action.";
    case "research_then_answer":
      return "The answer depends on current or external information, so gather context before responding.";
    case "direct_answer":
    default:
      return "No external action is required; answer directly with the main model.";
  }
}

function createDispatchDecision(
  request: AskAiRequest,
  options: AskWithAgentLoopOptions,
  mediaGoal: MediaWorkflowRequirement | null
): AgentDispatchDecision {
  const needsMediaWorkflow = Boolean(mediaGoal);
  const needsSearch = !needsMediaWorkflow && shouldSearchBeforeAnswer(request.message) && Boolean(options.searchWeb);
  const terminalCommand = terminalCommandFromMessage(request.message);
  const needsTerminal = shouldUseTerminalTool(request.message) && Boolean(options.runTerminal) && Boolean(terminalCommand);
  const desktopCommand = request.message.trim();
  const needsDesktop = !needsTerminal && shouldUseDesktopTool(request.message) && Boolean(options.executeDesktop) && Boolean(desktopCommand);
  const hasExternalTools = Boolean(options.searchWeb || options.executeDesktop || options.runTerminal);
  const kind = dispatchKindForNeeds({
    needsTerminal,
    needsDesktop,
    needsMediaWorkflow,
    needsSearch
  });

  return {
    kind,
    title: request.message,
    reason: dispatchReason(kind),
    needsTerminal,
    needsDesktop,
    needsMediaWorkflow,
    needsSearch,
    hasExternalTools,
    terminalCommand: needsTerminal ? terminalCommand : null,
    desktopCommand: needsDesktop ? desktopCommand : null,
    mediaGoal
  };
}

function formatSearchResultsForModel(result: WebSearchResult | undefined): string {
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

function formatObservationContext(observations: ObservationForModel[]): string {
  const lines = observations
    .filter(observation => observation.toolName !== "ask_model")
    .map((observation, index) =>
      [
        `Observation ${index + 1}: ${observation.toolName}`,
        observation.summary ? `Summary: ${observation.summary}` : "",
        observation.error ? `Error: ${observation.error}` : "",
        observation.output ? `Output: ${JSON.stringify(observation.output).slice(0, 4000)}` : ""
      ]
        .filter(Boolean)
        .join("\n")
    );

  return lines.length > 0 ? `Agent observations:\n${lines.join("\n\n")}` : "";
}

function requestWithSearchContext(request: AskAiRequest, searchResult: WebSearchResult | undefined): AskAiRequest {
  const context = formatSearchResultsForModel(searchResult);
  if (!context) {
    return request;
  }

  return {
    ...request,
    message: `${request.message}\n\n${context}\n\nAnswer using the live search observation when relevant.`
  };
}

function requestWithObservationContext(
  request: AskAiRequest,
  searchResult: WebSearchResult | undefined,
  observations: ObservationForModel[]
): AskAiRequest {
  const withSearch = requestWithSearchContext(request, searchResult);
  const observationContext = formatObservationContext(observations);
  if (!observationContext) {
    return withSearch;
  }

  return {
    ...withSearch,
    message: `${withSearch.message}\n\n${observationContext}\n\nUse the observations when relevant.`
  };
}

function requestWithMediaWorkflowGenerationPolicy(request: AskAiRequest, dispatch: AgentDispatchDecision): AskAiRequest {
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
      ...wanVideoCapabilityPolicyLines(dispatch.mediaGoal),
      "Return a concise user-facing summary, then include a machine-readable JSON object after the exact label `Structured output:`.",
      "The JSON object must include workflow.id, workflow.title, workflow.goal, workflow.nodes[], and workflow.edges[]. Optional top-level fields: attempts[], artifacts[], totalCostCents, stopReason.",
      "Each workflow node must include id, title, kind, and may include detail, prompt, status, or metadata. Each edge must include from and to.",
      ...wanVideoStructuredOutputContractLines(),
      dispatch.mediaGoal ? `Canonical requirements: ${JSON.stringify(dispatch.mediaGoal)}` : ""
    ]
      .filter(Boolean)
      .join("\n\n")
  };
}

function formatMediaWorkflowObservations(observations: AgentLoopObservation[]): string {
  const mediaObservations = observations.filter(
    observation =>
      observation.stepId === MEDIA_WORKFLOW_INTAKE_STEP_ID ||
      observation.stepId === MEDIA_WORKFLOW_DESIGN_STEP_ID ||
      observation.stepId === MEDIA_WORKFLOW_REPAIR_STEP_ID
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
        `output: ${outputTextFromObservation(observation).slice(0, 3000)}`
      ]
        .filter(Boolean)
        .join("\n")
    )
  ].join("\n\n");
}

function mediaWorkflowStepRequest(
  request: AskAiRequest,
  dispatch: AgentDispatchDecision,
  stepId: string,
  observations: AgentLoopObservation[]
): AskAiRequest {
  if (dispatch.kind !== "media_workflow") {
    return request;
  }

  const canonicalRequirements = dispatch.mediaGoal ? `Canonical requirements: ${JSON.stringify(dispatch.mediaGoal)}` : "";
  const previousObservations = formatMediaWorkflowObservations(observations);
  const baseRules = [
    "Do not use, reuse, or infer any fixed video template.",
    "Do not call or simulate a media_workflow wrapper tool.",
    "Do not output legacy script, shot-list, or template fields.",
    "Preserve the user's original intent; choose structure only from reasoning about this request.",
    ...wanVideoCapabilityPolicyLines(dispatch.mediaGoal)
  ];

  if (stepId === MEDIA_WORKFLOW_INTAKE_STEP_ID) {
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

  const repair = stepId === MEDIA_WORKFLOW_REPAIR_STEP_ID;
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
      ...wanVideoStructuredOutputContractLines(),
      canonicalRequirements,
      ...baseRules
    ]
      .filter(Boolean)
      .join("\n\n")
  };
}

function controlledModelToolsForDispatch(
  dispatch: AgentDispatchDecision,
  options: AskWithAgentLoopOptions
): Array<ControlledModelToolRequest["toolName"]> {
  if (dispatch.kind === "research_then_answer" && options.searchWeb) {
    return ["web_search"];
  }

  return [];
}

function requestWithControlledToolPolicy(
  request: AskAiRequest,
  dispatch: AgentDispatchDecision,
  options: AskWithAgentLoopOptions,
  remainingToolCalls: number
): AskAiRequest {
  const allowedTools = controlledModelToolsForDispatch(dispatch, options);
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
      `${MODEL_TOOL_CALL_MARKER}{"toolName":"web_search","input":{"query":"search terms"}}`,
      `Use at most ${remainingToolCalls} more tool request(s); otherwise answer normally.`
    ].join("\n\n")
  };
}

function blockedModelToolObservation(
  requestedToolName: string,
  summary: string,
  error = "model_tool_not_allowed"
): ObservationForModel {
  return {
    toolName: "model_tool_request",
    summary,
    error,
    output: {
      requestedToolName
    }
  };
}

function normalizeControlledWebSearchInput(
  toolRequest: ControlledModelToolRequest,
  request: AskAiRequest
): WebSearchInput | null {
  const query = stringFromUnknown(toolRequest.input.query);
  if (!query) {
    return null;
  }

  const inputLocale = toolRequest.input.locale;
  return {
    query: query.slice(0, 1000),
    locale: inputLocale === "zh" || inputLocale === "en" ? inputLocale : request.locale
  };
}

function controlledObservationToolResult(observation: ObservationForModel): { label: string; content: string } {
  return {
    label: `Controlled tool: ${observation.toolName}`,
    content: [
      observation.summary ? `Summary: ${observation.summary}` : "",
      observation.error ? `Error: ${observation.error}` : "",
      observation.output ? `Output:\n${JSON.stringify(observation.output, null, 2)}` : ""
    ]
      .filter(Boolean)
      .join("\n")
  };
}

function responseWithControlledObservations(
  response: AskAiResponse,
  controlledObservations: ObservationForModel[]
): AskAiResponse {
  const cleanedResponse = {
    ...response,
    text: stripControlledToolPolicyLeak(response.text)
  };

  if (controlledObservations.length === 0) {
    return cleanedResponse;
  }

  return {
    ...cleanedResponse,
    toolResults: [
      ...controlledObservations.map(controlledObservationToolResult),
      ...(cleanedResponse.toolResults ?? [])
    ]
  };
}

function controlledToolStepId(toolName: string, index: number): string {
  return `ask_model:controlled_tool:${toolName}:${index}`;
}

function isControlledToolStep(stepId: string): boolean {
  return stepId.startsWith("ask_model:controlled_tool:");
}

function askModelFollowUpStep(index: number, request: AskAiRequest): AgentLoopStep {
  return {
    id: `ask_model:follow_up:${index}`,
    agentId: "root_agent",
    toolName: "ask_model",
    requiredCapabilities: ["chat", "synthesis"],
    input: request
  };
}

function stripControlledToolPolicyLeak(text: string): string {
  const policyIndex = text.indexOf("Runtime controlled tool policy:");
  if (policyIndex < 0) {
    return text;
  }

  return text.slice(0, policyIndex).trimEnd();
}

function mediaWorkflowGoalFromRequest(request: AskAiRequest): MediaWorkflowRequirement | null {
  return mediaWorkflowGoalFromText(request.message);
}

function createHeuristicPlan(input: {
  request: AskAiRequest;
  dispatch: AgentDispatchDecision;
}): AgentLoopPlan {
  const steps: AgentLoopStep[] = [];

  if (input.dispatch.needsTerminal) {
    steps.push({
      id: "terminal_run",
      agentId: "code_agent",
      toolName: "terminal.run",
        requiredCapabilities: ["code"],
        input: {
          command: input.dispatch.terminalCommand ?? terminalCommandFromMessage(input.request.message)
        }
      });
  }

  if (input.dispatch.needsDesktop) {
    steps.push({
      id: "desktop_execute",
      agentId: "desktop_agent",
      toolName: "desktop.execute",
      requiredCapabilities: ["desktop"],
      input: input.dispatch.desktopCommand ?? input.request.message
    });
  }

  if (input.dispatch.needsSearch) {
    steps.push({
      id: "web_search",
      agentId: "research_agent",
      toolName: "web_search",
      requiredCapabilities: ["research"],
      input: {
        query: input.request.message,
        locale: input.request.locale
      }
    });
  }

  if (input.dispatch.kind === "media_workflow") {
    steps.push({
      id: MEDIA_WORKFLOW_INTAKE_STEP_ID,
      agentId: "root_agent",
      toolName: "ask_model",
      requiredCapabilities: ["chat", "synthesis"],
      input: input.request
    });
  } else if (input.dispatch.kind === "direct_answer" || input.dispatch.kind === "research_then_answer") {
    steps.push({
      id: "ask_model",
      agentId: "root_agent",
      toolName: "ask_model",
      requiredCapabilities: ["chat", "synthesis"],
      input: input.request
    });
  }

  return {
    intent: "agent_conversation_task",
    title: input.dispatch.title,
    requiredCapabilities: ["chat", "synthesis"],
    complexity: input.dispatch.kind === "direct_answer" ? "light" : "medium",
    steps,
    verification: {
      agentId: "verifier_agent",
      requiredCapabilities: ["verify"]
    }
  };
}

function desktopResponse(result: DesktopExecutionResult): AskAiResponse {
  return {
    text: [result.message, result.output ? `\n${result.output}` : "", result.error ? `\n${result.error}` : ""].join("").trim(),
    configured: true,
    ...(result.ok ? {} : { error: result.status === "approval_required" ? "approval_required" : "desktop_error" }),
    toolResults: [
      {
        label: "Desktop",
        content: [
          `Action: ${result.action}`,
          result.target ? `Target: ${result.target}` : "",
          `Status: ${result.status}`,
          result.output ? `Output:\n${result.output}` : "",
          result.error ? `Error: ${result.error}` : ""
        ]
          .filter(Boolean)
          .join("\n")
      }
    ]
  };
}

function terminalResponse(result: TerminalCommandResult): AskAiResponse {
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
    ...(result.ok ? {} : { error: result.error ?? "terminal_error" }),
    toolResults: [
      {
        label: "Terminal",
        content: [
          `Command: ${result.command}`,
          `CWD: ${result.cwd}`,
          typeof result.exitCode === "number" ? `Exit code: ${result.exitCode}` : "",
          result.stdout ? `STDOUT:\n${result.stdout}` : "",
          result.stderr ? `STDERR:\n${result.stderr}` : ""
        ]
          .filter(Boolean)
          .join("\n")
      }
    ]
  };
}

function agentLoopToolResultFromObservation(observation: AgentLoopObservation): { label: string; content: string } {
  const modelText = outputTextFromObservation(observation);
  const nodesStatus =
    observation.stepId === MEDIA_WORKFLOW_DESIGN_STEP_ID || observation.stepId === MEDIA_WORKFLOW_REPAIR_STEP_ID
      ? mediaWorkflowTextHasNodes(modelText)
        ? "workflow.nodes detected"
        : "workflow.nodes missing"
      : "";

  return {
    label: `Agent loop: ${observation.stepId}`,
    content: [
      `Agent: ${observation.agentId}`,
      `Tool: ${observation.toolName}`,
      `Status: ${observation.ok ? "completed" : "failed"}`,
      nodesStatus,
      `Summary: ${observation.summary}`,
      observation.error ? `Error: ${observation.error}` : ""
    ]
      .filter(Boolean)
      .join("\n")
  };
}

function responseWithAgentLoopTrace(
  response: AskAiResponse,
  runResult: AgentLoopRunResult | undefined,
  dispatch: AgentDispatchDecision
): AskAiResponse {
  if (dispatch.kind !== "media_workflow" || !runResult) {
    return response;
  }

  const traceResults = runResult.observations
    .filter(observation => observation.toolName === "ask_model")
    .map(agentLoopToolResultFromObservation);
  if (!traceResults.length) {
    return response;
  }

  return {
    ...response,
    toolResults: [...traceResults, ...(response.toolResults ?? [])]
  };
}

export async function askWithAgentLoop(
  runtime: JarvisRuntime,
  request: AskAiRequest,
  options: AskWithAgentLoopOptions
): Promise<AskAiResponse> {
  let modelResponse: AskAiResponse | undefined;
  let searchResult: WebSearchResult | undefined;
  let desktopResult: DesktopExecutionResult | undefined;
  let terminalResult: TerminalCommandResult | undefined;
  const controlledObservations: ObservationForModel[] = [];
  let controlledToolCallCount = 0;
  let controlledModelRequestCount = 0;
  let askModelFollowUpCount = 0;
  const mediaGoal = mediaWorkflowGoalFromRequest(request);
  const dispatch = createDispatchDecision(request, options, mediaGoal);
  const loop = runtime.createAgentLoop({
    onEvent: options.onEvent,
    planner: async input =>
      createHeuristicPlan({
        request: {
          ...request,
          message: input.message
        },
        dispatch
      }),
    tools: {
      web_search: async ({ input, step }) => {
        if (!options.searchWeb) {
          return {
            ok: false,
            summary: "Web search tool is not configured.",
            error: "tool_unavailable",
            retryable: false
          };
        }

        searchResult = await options.searchWeb(input as WebSearchInput);
        if (isControlledToolStep(step.id)) {
          controlledToolCallCount += 1;
          controlledObservations.push({
            toolName: "web_search",
            summary: searchResult.summary,
            output: searchResult,
            error: searchResult.error
          });
        }
        return {
          ok: searchResult.ok,
          summary: searchResult.summary,
          output: searchResult,
          error: searchResult.error,
          retryable: searchResult.retryable
        };
      },
      "desktop.execute": async ({ input }) => {
        if (!options.executeDesktop) {
          return {
            ok: false,
            summary: "Desktop tool is not configured.",
            error: "tool_unavailable",
            retryable: false
          };
        }

        desktopResult = await options.executeDesktop(dispatch.desktopCommand ?? request.message);
        return {
          ok: desktopResult.ok,
          summary: desktopResult.message,
          output: desktopResult,
          error: desktopResult.error ?? (desktopResult.ok ? undefined : desktopResult.status),
          retryable: false
        };
      },
      "terminal.run": async ({ input }) => {
        if (!options.runTerminal) {
          return {
            ok: false,
            summary: "Terminal tool is not configured.",
            error: "tool_unavailable",
            retryable: false
          };
        }

        terminalResult = await options.runTerminal({
          command: dispatch.terminalCommand ?? terminalCommandFromMessage(request.message)
        });
        return {
          ok: terminalResult.ok,
          summary: terminalResult.ok ? "Terminal command completed." : "Terminal command failed.",
          output: terminalResult,
          error: terminalResult.error ?? (terminalResult.ok ? undefined : "terminal_error"),
          retryable: terminalResult.error === "timeout" || terminalResult.error === "spawn_failed"
        };
      },
      ask_model: async ({ input, observations, step }) => {
        const baseRequest =
          dispatch.kind === "media_workflow"
            ? mediaWorkflowStepRequest(input as AskAiRequest, dispatch, step.id, observations)
            : requestWithMediaWorkflowGenerationPolicy(input as AskAiRequest, dispatch);
        const remainingToolCalls = MAX_CONTROLLED_MODEL_TOOL_CALLS - controlledToolCallCount;
        const requestWithContext = requestWithObservationContext(baseRequest, searchResult, [
          ...observations,
          ...controlledObservations.filter(observation => observation.toolName !== "web_search")
        ]);
        const requestForModel = requestWithControlledToolPolicy(requestWithContext, dispatch, options, remainingToolCalls);
        const rawModelResponse = await options.askModel({ ...requestForModel, streamStepId: step.id });
        const toolRequest = parseControlledModelToolRequest(rawModelResponse.text);

        if (toolRequest.kind === "none") {
          modelResponse = responseWithControlledObservations(rawModelResponse, controlledObservations);
          return {
            ok: modelResultOk(modelResponse),
            summary: responseSummary(modelResponse),
            output: {
              text: modelResponse.text,
              model: modelResponse.model,
              configured: modelResponse.configured,
              error: modelResponse.error,
              toolResults: modelResponse.toolResults
            },
            error: modelResponse.error,
            retryable: modelResponse.error === "network_error"
          };
        }

        controlledModelRequestCount += 1;
        if (remainingToolCalls <= 0 || controlledModelRequestCount > MAX_CONTROLLED_MODEL_TOOL_CALLS) {
          controlledObservations.push(
            blockedModelToolObservation(
              toolRequest.kind === "valid" ? toolRequest.request.toolName : "unknown",
              "model tool request was blocked: controlled tool call limit reached.",
              "model_tool_call_limit"
            )
          );
          modelResponse = responseWithControlledObservations(
            {
              text: "Model reached the controlled tool call limit before producing a final answer.",
              configured: false,
              model: rawModelResponse.model,
              error: "model_tool_call_limit"
            },
            controlledObservations
          );
          return {
            ok: false,
            summary: responseSummary(modelResponse),
            output: {
              text: modelResponse.text,
              model: modelResponse.model,
              configured: modelResponse.configured,
              error: modelResponse.error,
              toolResults: modelResponse.toolResults
            },
            error: modelResponse.error,
            retryable: false
          };
        }

        if (toolRequest.kind === "invalid") {
          const controlledObservation: ObservationForModel = {
            toolName: "model_tool_request",
            summary: toolRequest.summary,
            error: toolRequest.error,
            output: {
              rawText: rawModelResponse.text.slice(0, 1000)
            }
          };
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary ?? "Model tool request was blocked.",
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        const allowedTools = controlledModelToolsForDispatch(dispatch, options);
        if (!allowedTools.includes(toolRequest.request.toolName)) {
          const controlledObservation = blockedModelToolObservation(
            toolRequest.request.toolName,
            `model tool request was blocked: ${toolRequest.request.toolName} is not allowed for ${dispatch.kind}.`
          );
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary ?? "Model tool request was blocked.",
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        if (toolRequest.request.toolName !== "web_search") {
          const controlledObservation = blockedModelToolObservation(
            toolRequest.request.toolName,
            `model tool request was blocked: ${toolRequest.request.toolName} has no controlled executor.`
          );
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary ?? "Model tool request was blocked.",
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        if (!options.searchWeb) {
          const controlledObservation: ObservationForModel = {
            toolName: "web_search",
            summary: "model tool request was blocked: web search tool is not configured.",
            error: "tool_unavailable"
          };
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary ?? "Model tool request was blocked.",
            output: {
              controlledToolObservation: controlledObservation
            },
            retryable: false
          };
        }

        const webSearchInput = normalizeControlledWebSearchInput(toolRequest.request, baseRequest);
        if (!webSearchInput) {
          const controlledObservation: ObservationForModel = {
            toolName: "web_search",
            summary: "model tool request was blocked: web_search.input.query is required.",
            error: "model_tool_schema_invalid",
            output: toolRequest.request.input
          };
          controlledObservations.push(controlledObservation);
          return {
            ok: true,
            summary: controlledObservation.summary ?? "Model tool request was blocked.",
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
    controller: async ({ lastObservation }) => {
      const output = recordFromUnknown(lastObservation.output);
      const controlledToolRequest = recordFromUnknown(output?.controlledToolRequest);
      if (dispatch.kind === "media_workflow" && !lastObservation.ok) {
        return { action: "proceed" };
      }

      if (dispatch.kind === "media_workflow" && lastObservation.stepId === MEDIA_WORKFLOW_INTAKE_STEP_ID) {
        return {
          action: "continue",
          summary: "Root agent observed intake and will ask the model to design workflow.nodes.",
          step: {
            id: MEDIA_WORKFLOW_DESIGN_STEP_ID,
            agentId: "root_agent",
            toolName: "ask_model",
            requiredCapabilities: ["chat", "synthesis"],
            input: request
          }
        };
      }

      if (dispatch.kind === "media_workflow" && lastObservation.stepId === MEDIA_WORKFLOW_DESIGN_STEP_ID) {
        const modelText = outputTextFromObservation(lastObservation);
        if (!mediaWorkflowTextHasNodes(modelText)) {
          return {
            action: "continue",
            summary: "Root agent observed missing workflow.nodes and will ask the model to repair the structured output.",
            step: {
              id: MEDIA_WORKFLOW_REPAIR_STEP_ID,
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
              id: controlledToolStepId(toolName, nextControlledToolIndex),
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
        isControlledToolStep(lastObservation.stepId)
      ) {
        askModelFollowUpCount += 1;
        return {
          action: "continue",
          step: askModelFollowUpStep(askModelFollowUpCount, request)
        };
      }

      return { action: "proceed" };
    },
    responder: async ({ observations }) => {
      const modelObservation = [...observations].reverse().find(observation => observation.toolName === "ask_model");
      const output = modelObservation?.output ?? observations[observations.length - 1]?.output ?? observations[0]?.output;
      if (output && typeof output === "object" && "text" in output && typeof output.text === "string") {
        return output.text;
      }

      return observations[observations.length - 1]?.summary ?? observations[0]?.summary ?? "";
    }
  });

  let runResult: AgentLoopRunResult | undefined;
  await loop.run({
    message: request.message,
    createdBy: "operator",
    context: {
      locale: request.locale,
      model: request.config?.model
    }
  }).then(result => {
    runResult = result;
    const failedObservation = result.observations.find(observation => !observation.ok);
    if (!modelResponse && failedObservation) {
      modelResponse = {
        text: failedObservation.summary,
        configured: false,
        error: failedObservation.error ?? "agent_tool_error"
      };
    }
  });

  const response =
    modelResponse ??
    (desktopResult ? desktopResponse(desktopResult) : undefined) ??
    (terminalResult ? terminalResponse(terminalResult) : undefined) ??
    {
      text: "Agent loop did not produce a model response.",
      configured: false,
      error: "empty_response"
    };

  return responseWithAgentLoopTrace(response, runResult, dispatch);
}
