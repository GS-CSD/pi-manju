import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { AgentProgressEvent, AskAiConfig, AskAiRequest, AskAiResponse, ToolContext } from "../llm";
import type { AgentHubDiscoveredModel, DiscoverAgentHubModelsInput } from "../modelDiscovery";
import type { TerminalCommandResult } from "../terminalRunner";
import { RichTextRenderer } from "./RichTextRenderer";
import { ArtifactPanel } from "./agentHub/ArtifactPanel";
import { AgentHubHome } from "./agentHub/AgentHubHome";
import { AgentHubSettingsDialog } from "./agentHub/AgentHubSettingsDialog";
import { AgentHubShell } from "./agentHub/AgentHubShell";
import { AgentHubSidebar } from "./agentHub/AgentHubSidebar";
import { AgentTaskWorkspace, type ProductionInspectionMode } from "./agentHub/AgentTaskWorkspace";
import { ProductionFloor } from "./agentHub/ProductionFloor";
import {
  type AgentHubView,
  type ContextPanelState,
  viewForMessages
} from "./agentHub/agentHubModel";
import {
  appendProductionSignal,
  buildProductionRecord,
  canInspectProduction,
  productionActionLabel,
  productionSignalFromProgress,
  type ProductionSignal,
  type ProductionStageStatus
} from "./agentHub/productionStages";
import "./agentHub/agentHub.css";
import {
  buildAgentPlan,
  extractArtifacts,
  groupToolResults,
  routeLabel,
  routeUserIntent,
  type AgentPlan,
  type JarvisRoute,
  type ToolTraceGroup,
  type WorkspaceArtifact,
  type WorkspaceWanVideoSpec,
  type WorkspaceWorkflow,
  type WorkspaceWorkflowNode
} from "./agentStrategy";

type Locale = "zh" | "en";

export type CompressibleWorkspaceMessage = {
  speaker: "operator" | "jarvis";
  text: string;
};

type WorkspaceMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  createdAt: string;
  route?: JarvisRoute;
  plan?: AgentPlan;
  toolGroups?: ToolTraceGroup[];
  artifacts?: WorkspaceArtifact[];
  streaming?: boolean;
  streamStepId?: string;
  terminalResult?: TerminalCommandResult;
};

export type TerminalPanelMessage = {
  id: string;
  text: string;
  createdAt: string;
  terminalResult?: TerminalCommandResult;
};

export type AgentWorkspaceProps = {
  initialConfig?: AskAiConfig;
  terminalMessages: TerminalPanelMessage[];
  askAi(request: AskAiRequest): Promise<AskAiResponse>;
  discoverModels(input: DiscoverAgentHubModelsInput): Promise<AgentHubDiscoveredModel[]>;
  onAgentProgress?(listener: (progress: AgentProgressEvent) => void): () => void;
  persistModelConfig(config: AskAiConfig): Promise<void> | void;
  onReturnToLauncher(): void;
  runTerminal(command: string): Promise<TerminalCommandResult>;
  prepareRequestMessage(trimmedCommand: string, messages: CompressibleWorkspaceMessage[], locale: Locale): string;
};

type AgentContact = {
  route: JarvisRoute;
  name: string;
  label: string;
  initials: string;
  status: "online" | "idle";
  description: string;
};

const MODEL_CONFIG_STORAGE_KEY = "jarvis.modelConfig";
const LEGACY_MEDIA_WORKFLOW_AGENT_TEXT = ["media", "workflow", "agent"].join("_");
const LEGACY_MEDIA_WORKFLOW_TOOL_TEXT = ["media", "workflow"].join("_");

const MEDIA_AGENT_LOOP_STEP_IDS = new Set([
  "media_workflow_intake",
  "media_workflow_design",
  "media_workflow_repair"
]);

const ROUTES: JarvisRoute[] = ["chat", "image", "media", "meeting", "local", "vision", "security"];
const TERMINAL_PRODUCTION_STATUSES = new Set<ProductionStageStatus>(["succeeded", "failed", "cancelled"]);

const AGENT_CONTACTS: AgentContact[] = [
  { route: "chat", name: "Orchestrator", label: "通用问答", initials: "OR", status: "online", description: "" },
  { route: "image", name: "Image Agent", label: "图像生成", initials: "IM", status: "idle", description: "" },
  { route: "media", name: "Workflow GPT", label: "视频工作流", initials: "WG", status: "idle", description: "" },
  { route: "meeting", name: "Meeting Agent", label: "会议代理", initials: "ME", status: "idle", description: "" },
  { route: "local", name: "Desktop Agent", label: "本地操作", initials: "DE", status: "idle", description: "" },
  { route: "vision", name: "Vision Agent", label: "视觉理解", initials: "VI", status: "idle", description: "" },
  { route: "security", name: "Security Agent", label: "权限中心", initials: "SE", status: "idle", description: "" }
];

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function safeParseConfig(value: string | null): AskAiConfig {
  if (!value) {
    return {};
  }

  try {
    const parsed = JSON.parse(value) as AskAiConfig;
    return {
      baseUrl: parsed.baseUrl ?? "",
      model: parsed.model ?? "",
      apiKey: parsed.apiKey ?? ""
    };
  } catch {
    return {};
  }
}

function loadStoredConfig(): AskAiConfig {
  if (typeof localStorage === "undefined") {
    return {};
  }
  return safeParseConfig(localStorage.getItem(MODEL_CONFIG_STORAGE_KEY));
}

function mergeConfig(left: AskAiConfig, right?: AskAiConfig): AskAiConfig {
  return {
    baseUrl: right?.baseUrl ?? left.baseUrl ?? "",
    model: right?.model ?? left.model ?? "",
    apiKey: right?.apiKey ?? left.apiKey ?? ""
  };
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

function terminalSummary(result: TerminalCommandResult): string {
  const output = [result.stdout?.trim(), result.stderr?.trim()].filter(Boolean).join("\n");
  if (!output) {
    return result.ok ? "命令执行完成，无输出。" : "命令执行失败，无输出。";
  }
  return output;
}

function messagesForCompression(messages: WorkspaceMessage[]): CompressibleWorkspaceMessage[] {
  return messages
    .filter(message => message.role === "user" || message.role === "assistant")
    .map(message => ({
      speaker: message.role === "user" ? "operator" : "jarvis",
      text: message.text
    }));
}

function artifactsForMessage(message: WorkspaceMessage): WorkspaceArtifact[] {
  if (message.artifacts?.length) {
    return message.artifacts;
  }

  return message.toolGroups?.length
    ? extractArtifacts(
        message.text,
        message.toolGroups.flatMap(group => group.items)
      )
    : [];
}

function artifactKey(artifact: WorkspaceArtifact): string {
  return artifact.kind === "workflow" && artifact.workflow
    ? `workflow:${artifact.workflow.id}:${artifact.workflow.stopReason ?? "draft"}:${artifact.workflow.attempts?.length ?? 0}:${
        artifact.workflow.artifacts?.length ?? 0
      }`
    : artifact.url ?? artifact.text ?? artifact.title;
}

function allArtifacts(messages: WorkspaceMessage[]): WorkspaceArtifact[] {
  const seen = new Set<string>();
  const artifacts: WorkspaceArtifact[] = [];
  for (const message of messages) {
    const messageArtifacts = artifactsForMessage(message);

    for (const artifact of messageArtifacts) {
      const key = artifactKey(artifact);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      artifacts.push(artifact);
    }
  }
  return artifacts;
}

function messageForArtifact(messages: WorkspaceMessage[], artifact: WorkspaceArtifact): WorkspaceMessage | undefined {
  const exactSource = messages.find(message => artifactsForMessage(message).includes(artifact));
  if (exactSource) {
    return exactSource;
  }

  const key = artifactKey(artifact);
  return messages.find(message => artifactsForMessage(message).some(candidate => artifactKey(candidate) === key));
}

function legacyMediaWorkflowTraceText(value: string): boolean {
  const normalizedValue = value.toLowerCase();
  return (
    normalizedValue.includes(LEGACY_MEDIA_WORKFLOW_AGENT_TEXT) ||
    new RegExp(`${LEGACY_MEDIA_WORKFLOW_TOOL_TEXT}\\s*(?:\\(|completed|failed|->)`, "i").test(value) ||
    /media workflow\s*(?:completed|failed)/i.test(value) ||
    new RegExp(`toolName:\\s*["']${LEGACY_MEDIA_WORKFLOW_TOOL_TEXT}["']`, "i").test(value)
  );
}

function structuredWorkflowTraceText(value: string): boolean {
  return /structured output\s*[:：]/i.test(value) && /"plan"\s*:|"shots"\s*:|"workflow"\s*:/i.test(value);
}

function mediaResponseText(responseText: string, artifacts: WorkspaceArtifact[], error?: string): string {
  void artifacts;
  void error;
  return responseText.trim() || "Model did not return text. Backend agent loop trace is available below.";
}

function aiResponseDisplayText(response: AskAiResponse): string {
  const detail = response.text?.trim() || response.message?.trim();
  if (detail) {
    return detail;
  }

  if (response.error) {
    return `AI 服务连接失败：${response.error}`;
  }

  return "模型没有返回文本，但执行链路已记录。";
}

function agentProgressToolResult(progress: AgentProgressEvent): ToolContext | undefined {
  const event = progress.event;
  if (!event || event.type !== "tool.status_changed") {
    return undefined;
  }

  const payload = event.payload;
  if (payload.toolName !== "ask_model" || !MEDIA_AGENT_LOOP_STEP_IDS.has(payload.toolCallId)) {
    return undefined;
  }

  return {
    label: `Agent loop: ${payload.toolCallId}`,
    content: [
      "Agent: root_agent",
      `Tool: ${payload.toolName}`,
      `Status: ${payload.status}`,
      payload.summary ? `Summary: ${payload.summary}` : ""
    ]
      .filter(Boolean)
      .join("\n")
  };
}

function upsertToolResult(items: ToolContext[], nextItem: ToolContext): ToolContext[] {
  const nextItems = [...items];
  const existingIndex = nextItems.findIndex(item => item.label === nextItem.label);
  if (existingIndex >= 0) {
    nextItems[existingIndex] = nextItem;
  } else {
    nextItems.push(nextItem);
  }
  return nextItems;
}

function toolResultsFromGroups(groups: ToolTraceGroup[] | undefined): ToolContext[] {
  return groups?.flatMap(group => group.items) ?? [];
}

function shouldHideToolTraceItem(item: ToolContext): boolean {
  return legacyMediaWorkflowTraceText(`${item.label}\n${item.content}`) || structuredWorkflowTraceText(item.content);
}

function visibleToolGroupsForMessage(message: WorkspaceMessage): ToolTraceGroup[] {
  const toolGroups = message.toolGroups ?? [];
  if (!toolGroups.length) {
    return [];
  }

  return toolGroups
    .map(group => ({
      ...group,
      items: group.items.filter(item => !shouldHideToolTraceItem(item))
    }))
    .filter(group => group.items.length > 0);
}

function routeCount(messages: WorkspaceMessage[], route: JarvisRoute): number {
  return messages.filter(message => message.route === route && message.role !== "system").length;
}

function routeAgent(route: JarvisRoute): AgentContact {
  return AGENT_CONTACTS.find(agent => agent.route === route) ?? AGENT_CONTACTS[0];
}

function renderArtifact(artifact: WorkspaceArtifact): JSX.Element {
  if (artifact.kind === "image" && artifact.url) {
    return (
      <figure className="artifact-preview" key={artifact.id}>
        <img alt="Jarvis artifact image" src={artifact.url} />
        <figcaption>{artifact.title}</figcaption>
      </figure>
    );
  }

  if (artifact.kind === "video" && artifact.url) {
    return (
      <figure className="artifact-preview" key={artifact.id}>
        <video controls preload="metadata" src={artifact.url} />
        <figcaption>{artifact.title}</figcaption>
      </figure>
    );
  }

  if (artifact.kind === "text") {
    return (
      <article className="artifact-preview text-artifact" key={artifact.id}>
        <strong>{artifact.title}</strong>
        <pre>{artifact.text ?? artifact.url ?? ""}</pre>
      </article>
    );
  }

  return (
    <a className="artifact-link" href={artifact.url} key={artifact.id} rel="noreferrer" target="_blank">
      {artifact.title}
    </a>
  );
}

function latestCanvasArtifact(artifacts: WorkspaceArtifact[]): WorkspaceArtifact | undefined {
  const reversed = [...artifacts].reverse();
  return (
    reversed.find(artifact => artifact.kind === "workflow") ??
    reversed.find(artifact => ["image", "video", "code", "link"].includes(artifact.kind))
  );
}

function workflowEdges(nodes: string[]): string[] {
  return nodes.slice(0, -1).map((node, index) => `${node} -> ${nodes[index + 1]}`);
}

function workflowEdgesFromNodes(nodes: WorkspaceWorkflowNode[]): Array<{ from: string; to: string }> {
  return nodes.slice(0, -1).map((node, index) => ({
    from: node.id,
    to: nodes[index + 1].id
  }));
}

function workflowStatusForNode(workflow: WorkspaceWorkflow, node: WorkspaceWorkflowNode): WorkspaceWorkflowNode["status"] {
  if (node.status && node.status !== "planned") {
    return node.status;
  }

  const attempts = workflow.attempts ?? [];
  if (attempts.some(attempt => attempt.stage === node.id || attempt.stage === node.kind)) {
    return attempts.some(attempt => (attempt.stage === node.id || attempt.stage === node.kind) && attempt.status === "failed")
      ? "failed"
      : "passed";
  }

  if (workflow.stopReason === "completed") {
    return "passed";
  }

  return node.status ?? "planned";
}

type WorkflowGraphNode = {
  node: WorkspaceWorkflowNode;
  status: WorkspaceWorkflowNode["status"];
  x: number;
  y: number;
  width: number;
  height: number;
};

type WorkflowGraphEdge = {
  key: string;
  from: WorkflowGraphNode;
  to: WorkflowGraphNode;
  path: string;
};

const WORKFLOW_GRAPH_NODE_WIDTH = 222;
const WORKFLOW_GRAPH_NODE_HEIGHT = 136;
const WORKFLOW_GRAPH_X_GAP = 118;
const WORKFLOW_GRAPH_TOP_LANE = 54;
const WORKFLOW_GRAPH_BOTTOM_LANE = 222;
const WORKFLOW_GRAPH_PADDING = 36;

function workflowFromNodeNames(nodes: string[]): WorkspaceWorkflow {
  const workflowNodes = nodes.map((node, index) => ({
    id: node.replace(/[^a-z0-9_-]+/gi, "_") || `node_${index + 1}`,
    title: node,
    kind: index === 0 ? "trigger" : "step"
  }));

  return {
    id: "workflow_preview",
    title: `${workflowNodes.length} nodes`,
    nodes: workflowNodes,
    edges: workflowEdges(workflowNodes.map(node => node.id)).map(edge => {
      const [from, to] = edge.split(" -> ");
      return { from, to };
    })
  };
}

function layoutWorkflowGraph(workflow: WorkspaceWorkflow): {
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
  width: number;
  height: number;
} {
  const nodes = workflow.nodes.map((node, index) => ({
    node,
    status: workflowStatusForNode(workflow, node),
    x: WORKFLOW_GRAPH_PADDING + index * (WORKFLOW_GRAPH_NODE_WIDTH + WORKFLOW_GRAPH_X_GAP),
    y: index % 2 === 0 ? WORKFLOW_GRAPH_TOP_LANE : WORKFLOW_GRAPH_BOTTOM_LANE,
    width: WORKFLOW_GRAPH_NODE_WIDTH,
    height: WORKFLOW_GRAPH_NODE_HEIGHT
  }));
  const byId = new Map(nodes.map(node => [node.node.id, node]));
  const edges = workflow.edges.flatMap((edge, index) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) {
      return [];
    }

    const startX = from.x + from.width;
    const startY = from.y + from.height / 2;
    const endX = to.x;
    const endY = to.y + to.height / 2;
    const curve = Math.max(72, Math.min(150, Math.abs(endX - startX) / 2));
    return [
      {
        key: `${edge.from}_${edge.to}_${index}`,
        from,
        to,
        path: `M ${startX} ${startY} C ${startX + curve} ${startY}, ${endX - curve} ${endY}, ${endX} ${endY}`
      }
    ];
  });

  const width = Math.max(
    760,
    nodes.reduce((max, node) => Math.max(max, node.x + node.width + WORKFLOW_GRAPH_PADDING), WORKFLOW_GRAPH_PADDING)
  );
  const height = WORKFLOW_GRAPH_BOTTOM_LANE + WORKFLOW_GRAPH_NODE_HEIGHT + WORKFLOW_GRAPH_PADDING;

  return { nodes, edges, width, height };
}

function compactWanEntries(record?: Record<string, string | number | boolean | string[]>): Array<[string, string]> {
  if (!record) {
    return [];
  }

  return Object.entries(record)
    .map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value)] as [string, string])
    .filter(([, value]) => value.trim());
}

function WanVideoSpecPanel({ spec }: { spec?: WorkspaceWanVideoSpec }): JSX.Element | null {
  if (!spec) {
    return null;
  }

  const inputEntries = compactWanEntries(spec.inputs);
  const inferenceEntries = compactWanEntries(spec.inference);
  const promptExtendEntries = compactWanEntries(spec.promptExtend);

  return (
    <section aria-label="Wan video execution spec" className="wan-video-spec">
      <div className="workflow-attempts-title">
        <span>Wan2.2</span>
        <strong>{spec.task ?? "task pending"}</strong>
      </div>
      <div className="wan-video-spec-grid">
        <span>model</span>
        <strong>{spec.model ?? spec.family ?? "Wan2.2"}</strong>
        <span>size</span>
        <strong>{spec.size ?? "auto"}</strong>
        {typeof spec.fps === "number" ? (
          <>
            <span>fps</span>
            <strong>{spec.fps}</strong>
          </>
        ) : null}
      </div>
      {spec.rationale ? <p>{spec.rationale}</p> : null}
      {spec.missingInputs?.length ? (
        <div className="wan-video-missing">
          {spec.missingInputs.map(input => (
            <span key={input}>{input}</span>
          ))}
        </div>
      ) : null}
      {inputEntries.length ? (
        <div className="wan-video-kv">
          {inputEntries.map(([key, value]) => (
            <span key={key}>
              {key}: {value}
            </span>
          ))}
        </div>
      ) : null}
      {promptExtendEntries.length || inferenceEntries.length ? (
        <div className="wan-video-kv muted">
          {[...promptExtendEntries, ...inferenceEntries].map(([key, value]) => (
            <span key={key}>
              {key}: {value}
            </span>
          ))}
        </div>
      ) : null}
      {spec.commandPreview ? (
        <pre>
          <code>{spec.commandPreview}</code>
        </pre>
      ) : null}
    </section>
  );
}

function WorkflowWorkbench({ workflow }: { workflow: WorkspaceWorkflow }): JSX.Element {
  const graph = layoutWorkflowGraph(workflow);
  const edgeText = workflow.edges.map(edge => `${edge.from} -> ${edge.to}`).join(" · ");
  const goalParts = [
    workflow.goal?.prompt,
    workflow.goal?.durationSeconds ? `${workflow.goal.durationSeconds}s` : "",
    workflow.goal?.aspectRatio,
    workflow.goal?.style,
    workflow.goal?.maxAttempts ? `${workflow.goal.maxAttempts} attempts` : "",
    workflow.goal?.budgetCents ? `${workflow.goal.budgetCents} cents budget` : ""
  ].filter(Boolean);

  return (
    <>
      <div className="workflow-workbench-topline">
        <section aria-label="Workflow run status" className="workflow-status-strip">
          <span>{workflow.id}</span>
          <strong>{workflow.stopReason ?? "draft"}</strong>
          <span>{workflow.totalCostCents ?? 0} cents</span>
          <span>{workflow.nodes.length} nodes</span>
        </section>
        <section aria-label="Workflow goal" className="workflow-goal-strip">
          {goalParts.map(part => (
            <span key={part}>{part}</span>
          ))}
        </section>
      </div>

      <WanVideoSpecPanel spec={workflow.wan} />

      <div aria-label="Node workflow canvas" className="workflow-workbench-canvas">
        <div className="workflow-graph-stage" style={{ height: graph.height, width: graph.width }}>
          <svg
            aria-label="Workflow connection layer"
            className="workflow-connection-layer"
            height={graph.height}
            role="img"
            viewBox={`0 0 ${graph.width} ${graph.height}`}
            width={graph.width}
          >
            <defs>
              <marker id="workflow-arrow" markerHeight="8" markerWidth="8" orient="auto" refX="7" refY="4">
                <path d="M 0 0 L 8 4 L 0 8 z" />
              </marker>
            </defs>
            {graph.edges.map(edge => (
              <path d={edge.path} key={edge.key} markerEnd="url(#workflow-arrow)" />
            ))}
          </svg>
          {graph.nodes.map((graphNode, index) => (
            <article
              aria-label={`Workflow node ${graphNode.node.title}`}
              className={`workflow-graph-node ${graphNode.status ?? "planned"}`}
              key={graphNode.node.id}
              style={{ transform: `translate(${graphNode.x}px, ${graphNode.y}px)` }}
            >
              <span
                aria-label={`${graphNode.node.title} input port`}
                className="workflow-port input"
                title={`${graphNode.node.title} input`}
              />
              <span
                aria-label={`${graphNode.node.title} output port`}
                className="workflow-port output"
                title={`${graphNode.node.title} output`}
              />
              <header className="workflow-graph-node-header">
                <span>{String(index + 1).padStart(2, "0")}</span>
                <strong>{graphNode.node.title}</strong>
                <em>{graphNode.status ?? "planned"}</em>
              </header>
              <div className="workflow-graph-node-body">
                <span>{graphNode.node.kind}</span>
                {graphNode.node.detail ? <p>{graphNode.node.detail}</p> : null}
                {graphNode.node.prompt ? <small>{graphNode.node.prompt}</small> : null}
                {graphNode.node.metadata ? (
                  <div className="workflow-graph-node-meta">
                    {Object.entries(graphNode.node.metadata).map(([key, value]) => (
                      <span key={key}>
                        {key}: {String(value)}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </article>
          ))}
        </div>

        <div aria-label="Workflow minimap" className="workflow-minimap">
          <svg viewBox={`0 0 ${graph.width} ${graph.height}`}>
            {graph.edges.map(edge => (
              <path d={edge.path} key={`mini_${edge.key}`} />
            ))}
            {graph.nodes.map(node => (
              <rect
                height={node.height}
                key={`mini_${node.node.id}`}
                rx="8"
                width={node.width}
                x={node.x}
                y={node.y}
              />
            ))}
          </svg>
        </div>
      </div>

      <div aria-label="Workflow edges" className="workflow-edges">
        {edgeText}
      </div>

      <section aria-label="Workflow attempts" className="workflow-attempts">
        <div className="workflow-attempts-title">
          <span>执行日志</span>
          <strong>{workflow.attempts?.length ?? 0}</strong>
        </div>
        {workflow.attempts?.length ? (
          workflow.attempts.slice(0, 6).map((attempt, index) => (
            <div className="workflow-attempt-row" key={`${attempt.stage}_${attempt.shotId ?? "global"}_${index}`}>
              <span>{attempt.stage}</span>
              <strong>{attempt.status}</strong>
              <small>
                {attempt.shotId ?? "global"} · #{attempt.attempt ?? 1}
                {typeof attempt.qualityScore === "number" ? ` · ${attempt.qualityScore}` : ""}
              </small>
            </div>
          ))
        ) : (
          <small>还没有运行日志，启动后会显示每个节点的调用状态。</small>
        )}
      </section>

      {workflow.artifacts?.length ? (
        <section aria-label="Workflow outputs" className="workflow-outputs">
          <div className="workflow-attempts-title">
            <span>产物输出</span>
            <strong>{workflow.artifacts.length}</strong>
          </div>
          <div className="workflow-output-grid">
            {workflow.artifacts.map(output => {
              if ((output.kind === "image" || /^data:image\//i.test(output.url ?? "")) && output.url) {
                return (
                  <figure className="workflow-output-card" key={output.id ?? output.url}>
                    <img alt={output.id ?? "workflow image output"} src={output.url} />
                    <figcaption>{output.id ?? output.kind ?? "image"}</figcaption>
                  </figure>
                );
              }

              if ((output.kind === "video" || /^data:video\//i.test(output.url ?? "") || /\.(?:mp4|webm|mov|m4v)$/i.test(output.url ?? "")) && output.url) {
                return (
                  <figure className="workflow-output-card" key={output.id ?? output.url}>
                    <video controls preload="metadata" src={output.url} />
                    <figcaption>{output.id ?? output.kind ?? "video"}</figcaption>
                  </figure>
                );
              }

              return (
                <article className="workflow-output-card text" key={output.id ?? output.url}>
                  <strong>{output.id ?? output.kind ?? "artifact"}</strong>
                  <small>{output.url ?? output.kind ?? "memory artifact"}</small>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}
    </>
  );
}

function ArtifactCanvas({
  artifact,
  activePlan
}: {
  artifact: WorkspaceArtifact;
  activePlan: AgentPlan;
}): JSX.Element {
  if (artifact.kind === "code") {
    return (
      <section aria-label="Artifact canvas" className="artifact-canvas code-canvas">
        <div className="canvas-header">
          <span>Code Canvas</span>
          <strong>{artifact.language ?? "text"}</strong>
        </div>
        <pre>
          <code>{artifact.text}</code>
        </pre>
      </section>
    );
  }

  if (artifact.kind === "workflow") {
    const nodes = artifact.nodes?.length ? artifact.nodes : artifact.text?.split("->").map(node => node.trim()).filter(Boolean) ?? [];
    const workflow = artifact.workflow ?? workflowFromNodeNames(nodes);
    return (
      <section aria-label="Artifact canvas" className="artifact-canvas workflow-canvas">
        <div className="canvas-header">
          <span>Workflow Workbench</span>
          <strong>{workflow.title}</strong>
        </div>
        <div aria-label="Workflow canvas toolbar" className="canvas-actions workflow-canvas-toolbar">
          <button type="button">适配画布</button>
          <span>缩放 100%</span>
        </div>
        <WorkflowWorkbench workflow={workflow} />
      </section>
    );
  }

  if (artifact.kind === "image" || artifact.kind === "video") {
    return (
      <section aria-label="Artifact canvas" className="artifact-canvas media-canvas">
        <div className="canvas-header">
          <span>Media Canvas</span>
          <strong>{artifact.kind}</strong>
        </div>
        {renderArtifact(artifact)}
      </section>
    );
  }

  return (
    <section aria-label="Artifact canvas" className="artifact-canvas link-canvas">
      <div className="canvas-header">
        <span>Artifact Canvas</span>
        <strong>{activePlan.routeLabel}</strong>
      </div>
      {artifact.url ? (
        <a href={artifact.url} rel="noreferrer" target="_blank">
          {artifact.title}
        </a>
      ) : (
        <p>{artifact.text ?? artifact.title}</p>
      )}
    </section>
  );
}

function initialsForMessage(message: WorkspaceMessage): string {
  if (message.role === "user") {
    return "我";
  }
  if (message.role === "system") {
    return "系";
  }
  return routeAgent(message.route ?? "chat").initials;
}

function nameForMessage(message: WorkspaceMessage): string {
  if (message.role === "user") {
    return "我";
  }
  if (message.role === "system") {
    return "系统";
  }
  return message.plan?.agentName ?? routeAgent(message.route ?? "chat").name;
}

function messageDisplayText(message: WorkspaceMessage): string {
  return message.text;
}

function renderMessageToolGroups(message: WorkspaceMessage): JSX.Element | null {
  const toolGroups = visibleToolGroupsForMessage(message);
  if (!toolGroups.length) {
    return null;
  }

  return (
    <section aria-label="Execution trace" className="execution-trace">
      {toolGroups.map(group => (
        <div className="trace-group" key={group.id}>
          <strong>{group.title}</strong>
          {group.items.map((item, index) => (
            <details key={`${group.id}_${index}`}>
              <summary><span>查看过程</span><b>{item.label}</b></summary>
              <pre>{item.content}</pre>
            </details>
          ))}
        </div>
      ))}
    </section>
  );
}

function conversationTitle(messages: WorkspaceMessage[]): string {
  const latestUserMessage = [...messages].reverse().find(message => message.role === "user");
  return latestUserMessage?.text.slice(0, 32) || "通用智能体协作";
}

function conversationSubtitle(messages: WorkspaceMessage[], activePlan: AgentPlan): string {
  const userCount = messages.filter(message => message.role === "user").length;
  const assistantCount = messages.filter(message => message.role === "assistant").length;
  return `${activePlan.routeLabel} · ${userCount + assistantCount} 条消息`;
}

export function AgentWorkspace({
  initialConfig,
  terminalMessages,
  askAi,
  discoverModels,
  onAgentProgress,
  persistModelConfig,
  onReturnToLauncher,
  runTerminal,
  prepareRequestMessage
}: AgentWorkspaceProps): JSX.Element {
  const [command, setCommand] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [modelConfig, setModelConfig] = useState<AskAiConfig>(() => mergeConfig(loadStoredConfig(), initialConfig));
  const [messages, setMessages] = useState<WorkspaceMessage[]>([]);
  const [view, setView] = useState<AgentHubView>(() => viewForMessages(messages));
  const [activePlan, setActivePlan] = useState<AgentPlan>(() => buildAgentPlan("", "chat"));
  const [activeRoute, setActiveRoute] = useState<JarvisRoute>("chat");
  const [lastSubmittedGoal, setLastSubmittedGoal] = useState("");
  const [taskError, setTaskError] = useState("");
  const [contextPanel, setContextPanel] = useState<ContextPanelState>({ kind: "closed" });
  const [productionSignals, setProductionSignals] = useState<ProductionSignal[]>([]);

  useEffect(() => {
    if (!initialConfig) {
      return;
    }
    setModelConfig(current => mergeConfig(current, initialConfig));
  }, [initialConfig]);

  const artifacts = useMemo(() => allArtifacts(messages), [messages]);
  const canvasArtifact = latestCanvasArtifact(artifacts);
  const workflowArtifact = useMemo(
    () => [...artifacts].reverse().find(artifact => artifact.kind === "workflow"),
    [artifacts]
  );
  const productionRecord = useMemo(
    () => buildProductionRecord({ plan: activePlan, signals: productionSignals, workflowArtifact }),
    [activePlan, productionSignals, workflowArtifact]
  );
  const hasInspectableProduction = canInspectProduction(activePlan.route, productionRecord.stages);
  const productionMode: ProductionInspectionMode | undefined = hasInspectableProduction
    ? productionRecord.stages.every(stage => TERMINAL_PRODUCTION_STATUSES.has(stage.status))
      ? "record"
      : "live"
    : undefined;
  const productionLabel = hasInspectableProduction ? productionActionLabel(productionRecord.stages) : undefined;
  const currentTaskId = messages.find(message => message.role === "user")?.id;
  const artifactMessage = canvasArtifact ? messageForArtifact(messages, canvasArtifact) : undefined;
  const artifactPlan = artifactMessage?.plan ?? activePlan;
  const visiblePlan = useMemo<AgentPlan>(
    () => ({
      ...activePlan,
      steps: activePlan.steps.map((step, index) => ({
        ...step,
        status: step.status === "completed" ? "completed" : isRunning && index === 1 ? "running" : step.status
      }))
    }),
    [activePlan, isRunning]
  );
  const title = conversationTitle(messages);
  const subtitle = conversationSubtitle(messages, activePlan);

  function updateModelConfig(key: keyof AskAiConfig, value: string): void {
    const nextConfig = { ...modelConfig, [key]: value };
    setModelConfig(nextConfig);
    localStorage.setItem(MODEL_CONFIG_STORAGE_KEY, JSON.stringify(nextConfig));
    void persistModelConfig(nextConfig);
  }

  function startNewTask(): void {
    setMessages([]);
    setActiveRoute("chat");
    setActivePlan(buildAgentPlan("", "chat"));
    setCommand("");
    setLastSubmittedGoal("");
    setTaskError("");
    setSettingsOpen(false);
    setContextPanel({ kind: "closed" });
    setProductionSignals([]);
    setView("home");
  }

  async function submitTerminalCommand(rawCommand: string): Promise<void> {
    const trimmedCommand = rawCommand.replace(/^\/?(?:terminal|cmd|命令行)\s*/i, "").replace(/^\$\s*/, "").trim();
    if (!trimmedCommand) {
      return;
    }

    setIsRunning(true);
    try {
      const result = await runTerminal(trimmedCommand);
      const terminalText = `命令行执行：${trimmedCommand}\n\n${terminalSummary(result)}`;
      setMessages(current => [
        ...current,
        {
          id: createId("terminal"),
          role: "assistant",
          text: terminalText,
          createdAt: new Date().toISOString(),
          route: "local",
          plan: buildAgentPlan(trimmedCommand, "local"),
          terminalResult: result,
          toolGroups: [
            {
              id: "trace_terminal",
              kind: "execution",
              title: "执行过程",
              items: [
                {
                  label: "terminal.run",
                  content: terminalSummary(result)
                }
              ]
            }
          ],
          artifacts: []
        }
      ]);
    } finally {
      setIsRunning(false);
    }
  }

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmedCommand = command.trim();
    if (!trimmedCommand || isRunning) {
      return;
    }

    await runGoal(trimmedCommand);
  }

  function retryLastGoal(): void {
    if (!lastSubmittedGoal || isRunning) {
      return;
    }

    void runGoal(lastSubmittedGoal, true);
  }

  async function runGoal(trimmedCommand: string, retry = false): Promise<void> {
    setProductionSignals([]);
    setView("task");
    if (!retry) {
      setLastSubmittedGoal(trimmedCommand);
    }
    setTaskError("");
    setCommand("");

    const route = routeUserIntent(trimmedCommand);
    const plan = buildAgentPlan(trimmedCommand, route);
    setActiveRoute(route);
    setActivePlan(plan);

    const userMessage: WorkspaceMessage = {
      id: createId("user"),
      role: "user",
      text: trimmedCommand,
      createdAt: new Date().toISOString(),
      route,
      plan
    };
    const pendingMessage: WorkspaceMessage = {
      id: createId("assistant_pending"),
      role: "assistant",
      text:
        route === "media"
          ? "Backend AI agent loop is running.\n\nLive ask_model steps will appear below as runtime events arrive."
          : "正在编排 Agent 路由、上下文和工具调用...",
      createdAt: new Date().toISOString(),
      route,
      plan,
      streaming: true
    };

    const snapshot = retry ? [...messages] : [...messages, userMessage];
    setMessages(current => (retry ? [...current, pendingMessage] : [...current, userMessage, pendingMessage]));
    setIsRunning(true);

    if (/^(?:\$|\/?(?:terminal|cmd|命令行)\b)/i.test(trimmedCommand)) {
      await submitTerminalCommand(trimmedCommand);
      setMessages(current => current.filter(message => message.id !== pendingMessage.id));
      return;
    }

    const agentRequestId = createId("agent_request");
    const unsubscribeProgress = onAgentProgress?.(progress => {
      if (progress.requestId !== agentRequestId) return;

      if (progress.kind === "model.delta") {
        setMessages(current =>
          current.map(message =>
            message.id === pendingMessage.id
              ? {
                  ...message,
                  text: message.streamStepId === progress.stepId ? `${message.text}${progress.delta}` : progress.delta,
                  streamStepId: progress.stepId
                }
              : message
          )
        );
        return;
      }

      if (route !== "media") return;
      const signal = productionSignalFromProgress(progress);
      if (signal) setProductionSignals(current => appendProductionSignal(current, signal));

      const nextItem = agentProgressToolResult(progress);
      if (!nextItem) return;
      setMessages(current =>
        current.map(message =>
          message.id === pendingMessage.id
            ? {
                ...message,
                toolGroups: groupToolResults(upsertToolResult(toolResultsFromGroups(message.toolGroups), nextItem))
              }
            : message
        )
      );
    });

    try {
      const requestMessage = prepareRequestMessage(trimmedCommand, messagesForCompression(snapshot), "zh");
      const response = await askAi({
        message: requestMessage,
        locale: "zh",
        config: modelConfig,
        agentRequestId
      });
      setTaskError(response.error ? response.message?.trim() || response.error : "");
      const toolResults = Array.isArray(response.toolResults) ? response.toolResults : [];
      const responseText = aiResponseDisplayText(response);
      const extractedArtifacts = extractArtifacts(responseText, toolResults);
      const displayText = route === "media" ? mediaResponseText(responseText, extractedArtifacts, response.error) : responseText;
      const toolGroups = groupToolResults(toolResults);

      setMessages(current =>
        current.map(message =>
          message.id === pendingMessage.id
            ? {
                ...message,
                id: createId("assistant"),
                text: displayText,
                streaming: false,
                toolGroups,
                artifacts: extractedArtifacts
              }
            : message
        )
      );
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      setTaskError(errorMessage);
      const toolResults: ToolContext[] = [
        {
          label: "AI bridge error",
          content: errorMessage
        }
      ];
      setMessages(current =>
        current.map(message =>
          message.id === pendingMessage.id
            ? {
                ...message,
                text: `AI 服务连接失败：${errorMessage}`,
                streaming: false,
                toolGroups: groupToolResults(toolResults),
                artifacts: []
              }
            : message
        )
      );
    } finally {
      unsubscribeProgress?.();
      setIsRunning(false);
    }
  }

  const messageNodes = (
    <>
      {messages.map(message => (
        <article
          className={`agenthub-message ${message.role} ${message.streaming ? "typewriter-active" : ""}`}
          data-role={message.role}
          key={message.id}
        >
          <span className="agent-avatar message-avatar">{initialsForMessage(message)}</span>
          <div className="message-content">
            <div className="message-heading">
              <strong>{nameForMessage(message)}</strong>
              <time>{formatTime(message.createdAt)}</time>
              {message.streaming ? <span>streaming</span> : null}
            </div>
            <div className="message-card">
              <RichTextRenderer streaming={message.streaming} text={messageDisplayText(message)} />
              {message.terminalResult ? (
                <pre className="terminal-output-message">
                  <code>{terminalSummary(message.terminalResult)}</code>
                </pre>
              ) : null}
              {renderMessageToolGroups(message)}
              {message.artifacts?.length ? <div className="artifact-grid">{message.artifacts.map(renderArtifact)}</div> : null}
            </div>
          </div>
        </article>
      ))}
      {terminalMessages.map(message => (
        <article className="agenthub-message assistant" data-role="assistant" key={message.id}>
          <span className="agent-avatar message-avatar">TM</span>
          <div className="message-content">
            <div className="message-heading">
              <strong>Terminal</strong>
              <time>{formatTime(message.createdAt)}</time>
            </div>
            <div className="message-card">
              <p>{message.text}</p>
              {message.terminalResult ? (
                <pre className="terminal-output-message">
                  <code>{terminalSummary(message.terminalResult)}</code>
                </pre>
              ) : null}
            </div>
          </div>
        </article>
      ))}
    </>
  );
  const closeContextPanel = (): void => {
    setContextPanel(current => ({ ...current, kind: "closed" }));
  };
  const openArtifacts = (): void => {
    if (canvasArtifact) {
      setSettingsOpen(false);
      setContextPanel(current => ({ ...current, kind: "artifacts" }));
    }
  };
  const openProduction = (): void => {
    if (productionLabel) {
      setSettingsOpen(false);
      setContextPanel(current => ({ ...current, kind: "production" }));
    }
  };
  const hasCurrentTask = messages.some(message => message.role === "user");
  const sidebar = (
    <AgentHubSidebar
      artifactCount={artifacts.length}
      onHome={() => setView("home")}
      onNewTask={startNewTask}
      onArtifacts={canvasArtifact ? openArtifacts : undefined}
      onTask={() => setView("task")}
      tasks={
        hasCurrentTask
          ? [
              {
                id: "current",
                title,
                subtitle,
                active: view === "task"
              }
            ]
          : []
      }
      view={view}
    />
  );

  return (
    <>
      <AgentHubShell
        contextPanel={
          contextPanel.kind === "artifacts" && canvasArtifact ? (
            <ArtifactPanel
              count={artifacts.length}
              metadata={
                <div className="canvas-metadata">
                  <div>
                    <span>Artifact ID</span>
                    <strong>{canvasArtifact.id}</strong>
                  </div>
                  <div>
                    <span>Source</span>
                    <strong>{canvasArtifact.source}</strong>
                  </div>
                  <div>
                    <span>Task ID</span>
                    <strong>{currentTaskId ?? "未提供"}</strong>
                  </div>
                  <div>
                    <span>Model</span>
                    <strong>未提供</strong>
                  </div>
                  <div>
                    <span>Provider</span>
                    <strong>未提供</strong>
                  </div>
                  <div>
                    <span>Media metadata</span>
                    <strong>未提供</strong>
                  </div>
                  <div>
                    <span>Checksum</span>
                    <strong>未提供</strong>
                  </div>
                  <div>
                    <span>Created</span>
                    <strong>未提供</strong>
                  </div>
                </div>
              }
              onClose={closeContextPanel}
              title={canvasArtifact.title}
            >
              <ArtifactCanvas activePlan={artifactPlan} artifact={canvasArtifact} />
            </ArtifactPanel>
          ) : contextPanel.kind === "production" && productionLabel ? (
            <ProductionFloor
              onClose={closeContextPanel}
              stages={productionRecord.stages}
              workflowOutputs={productionRecord.workflowOutputs}
            />
          ) : undefined
        }
        onOpenSettings={() => setSettingsOpen(true)}
        onReturnToLauncher={onReturnToLauncher}
        sidebar={sidebar}
        title={view === "home" ? "个人智能工作台" : title}
      >
        {view === "home" ? (
          <AgentHubHome
            command={command}
            isRunning={isRunning}
            onCommandChange={setCommand}
            onCommandMode={() => setCommand("$ ")}
            onSubmit={handleSubmit}
          />
        ) : null}
        {view === "task" ? (
          <AgentTaskWorkspace
            artifactCount={artifacts.length}
            command={command}
            error={taskError}
            isRunning={isRunning}
            messages={messageNodes}
            onCommandChange={setCommand}
            onCommandMode={() => setCommand("$ ")}
            onOpenArtifacts={canvasArtifact ? openArtifacts : undefined}
            onOpenProduction={openProduction}
            onOpenSettings={() => setSettingsOpen(true)}
            onRetry={retryLastGoal}
            onSubmit={handleSubmit}
            plan={visiblePlan}
            productionActionLabel={productionLabel}
            productionMode={productionMode}
            subtitle={subtitle}
            title={title}
          />
        ) : null}
      </AgentHubShell>
      {settingsOpen ? (
        <AgentHubSettingsDialog
          discoverModels={discoverModels}
          modelConfig={modelConfig}
          onClose={() => setSettingsOpen(false)}
          onConfigChange={updateModelConfig}
        />
      ) : null}
    </>
  );
}
