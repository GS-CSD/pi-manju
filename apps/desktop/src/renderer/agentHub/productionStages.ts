import type { AgentProgressEvent } from "../../llm";
import type { AgentPlan, WorkspaceArtifact, WorkspaceWorkflow, WorkspaceWorkflowNode } from "../agentStrategy";

export type ProductionStageStatus =
  | "waiting"
  | "queued"
  | "running"
  | "retrying"
  | "succeeded"
  | "failed"
  | "cancelled";

export type ProductionSignal = {
  id: string;
  toolName: string;
  status: ProductionStageStatus;
  summary?: string;
  at: string;
  providerProgressPercent?: number;
};

export type ProductionOutputView = {
  id: string;
  title: string;
  kind?: string;
  url?: string;
};

export type ProductionStageView = {
  id: string;
  title: string;
  agentName: string;
  operationId?: string;
  status: ProductionStageStatus;
  completedItems?: number;
  totalItems?: number;
  providerProgressPercent?: number;
  modelId?: string;
  connectionName?: string;
  attempts: number;
  startedAt?: string;
  finishedAt?: string;
  inputSummary?: string;
  outputArtifactIds: string[];
  outputArtifacts: ProductionOutputView[];
  events: Array<{ at: string; summary: string }>;
};

export type ProductionRecordView = {
  stages: ProductionStageView[];
  workflowOutputs: ProductionOutputView[];
};

type ProductionRecordInput = {
  plan: AgentPlan;
  signals: readonly ProductionSignal[];
  workflowArtifact?: WorkspaceArtifact;
};

type WorkflowAttempt = NonNullable<WorkspaceWorkflow["attempts"]>[number];
type WorkflowOutput = NonNullable<WorkspaceWorkflow["artifacts"]>[number];

const TERMINAL_STATUSES = new Set<ProductionStageStatus>(["succeeded", "failed", "cancelled"]);
const STARTED_STATUSES = new Set<ProductionStageStatus>(["running", "retrying"]);
const SUCCESS_STOP_REASONS = new Set(["completed", "succeeded", "success", "passed"]);
const CANCELLED_STOP_REASONS = new Set(["cancelled", "canceled"]);

function statusValue(value: unknown): ProductionStageStatus {
  const status = String(value ?? "waiting").toLowerCase();
  if (status === "completed" || status === "passed" || status === "success") {
    return "succeeded";
  }
  // ProductionStageStatus has no skipped value; cancelled preserves a terminal, non-success outcome.
  if (status === "skipped") {
    return "cancelled";
  }
  if (
    status === "waiting" ||
    status === "queued" ||
    status === "running" ||
    status === "retrying" ||
    status === "succeeded" ||
    status === "failed" ||
    status === "cancelled"
  ) {
    return status;
  }
  return "waiting";
}

function workflowStopReasonStatus(value: unknown): ProductionStageStatus {
  const reason = String(value ?? "").trim().toLowerCase();
  if (SUCCESS_STOP_REASONS.has(reason)) {
    return "succeeded";
  }
  if (CANCELLED_STOP_REASONS.has(reason)) {
    return "cancelled";
  }
  if (
    reason === "circuit_open" ||
    reason === "max_attempts" ||
    reason === "budget_exceeded" ||
    reason.startsWith("circuit_open_") ||
    reason.startsWith("max_attempts_") ||
    /(^|[_\s-])(failed|failure|error)(?=$|[_\s-])/.test(reason)
  ) {
    return "failed";
  }
  return "waiting";
}

function explicitNodeStatus(node: WorkspaceWorkflowNode): ProductionStageStatus | undefined {
  if (node.status === undefined || node.status === "planned") {
    return undefined;
  }
  return statusValue(node.status);
}

export function productionSignalFromProgress(progress: AgentProgressEvent): ProductionSignal | undefined {
  if (!progress.event || progress.event.type !== "tool.status_changed") {
    return undefined;
  }

  const payload = progress.event.payload;
  const rawProgress = "progressPercent" in payload ? payload.progressPercent : undefined;
  const providerProgressPercent =
    typeof rawProgress === "number" && Number.isFinite(rawProgress) && rawProgress >= 0 && rawProgress <= 100
      ? rawProgress
      : undefined;

  return {
    id: payload.toolCallId,
    toolName: payload.toolName,
    status: statusValue(payload.status),
    ...(payload.summary ? { summary: payload.summary } : {}),
    at: progress.event.timestamp,
    ...(providerProgressPercent === undefined ? {} : { providerProgressPercent })
  };
}

export function appendProductionSignal(
  current: ProductionSignal[],
  signal: ProductionSignal
): ProductionSignal[] {
  const identity = productionSignalIdentity(signal);
  if (current.some(item => productionSignalIdentity(item) === identity)) {
    return current;
  }
  return sortSignalsChronologically([...current, signal]);
}

function productionSignalIdentity(signal: ProductionSignal): string {
  return JSON.stringify([
    signal.id,
    signal.at,
    signal.toolName,
    signal.status,
    signal.summary === undefined ? 0 : 1,
    signal.summary ?? "",
    signal.providerProgressPercent === undefined ? 0 : 1,
    signal.providerProgressPercent ?? 0
  ]);
}

function compareSignalsByTime(left: ProductionSignal, right: ProductionSignal): number {
  const difference = Date.parse(left.at) - Date.parse(right.at);
  return Number.isFinite(difference) ? difference : left.at.localeCompare(right.at);
}

function sortSignalsChronologically(signals: readonly ProductionSignal[]): ProductionSignal[] {
  return signals
    .map((signal, index) => ({ signal, index }))
    .sort((left, right) => compareSignalsByTime(left.signal, right.signal) || left.index - right.index)
    .map(item => item.signal);
}

function groupProductionSignals(signals: readonly ProductionSignal[]): Map<string, ProductionSignal[]> {
  const uniqueSignals = new Map<string, ProductionSignal>();
  for (const signal of signals) {
    const key = productionSignalIdentity(signal);
    if (!uniqueSignals.has(key)) {
      uniqueSignals.set(key, signal);
    }
  }

  const grouped = new Map<string, ProductionSignal[]>();
  const orderedSignals = sortSignalsChronologically([...uniqueSignals.values()]);
  for (const signal of orderedSignals) {
    const stageSignals = grouped.get(signal.id) ?? [];
    stageSignals.push(signal);
    grouped.set(signal.id, stageSignals);
  }
  return grouped;
}

function metadataString(node: WorkspaceWorkflowNode, key: string): string | undefined {
  const value = node.metadata?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

function productionOutputView(artifact: WorkflowOutput): ProductionOutputView | undefined {
  const id = artifact.id ?? artifact.url;
  if (!id) {
    return undefined;
  }
  const title = (artifact.id ?? artifact.url?.split("/").at(-1)) || id;
  return {
    id,
    title,
    ...(artifact.kind ? { kind: artifact.kind } : {}),
    ...(artifact.url ? { url: artifact.url } : {})
  };
}

function groupWorkflowOutputs(workflow: WorkspaceWorkflow): {
  byStage: Map<string, ProductionOutputView[]>;
  workflowOutputs: ProductionOutputView[];
} {
  const nodeIds = new Set(workflow.nodes.map(node => node.id));
  const byStage = new Map<string, ProductionOutputView[]>();
  const workflowOutputs: ProductionOutputView[] = [];
  for (const artifact of workflow.artifacts ?? []) {
    const output = productionOutputView(artifact);
    if (!output) {
      continue;
    }
    if (artifact.shotId && nodeIds.has(artifact.shotId)) {
      const stageOutputs = byStage.get(artifact.shotId) ?? [];
      stageOutputs.push(output);
      byStage.set(artifact.shotId, stageOutputs);
    } else {
      workflowOutputs.push(output);
    }
  }
  return { byStage, workflowOutputs };
}

function groupWorkflowAttempts(workflow: WorkspaceWorkflow): Map<string, WorkflowAttempt[]> {
  const grouped = new Map<string, WorkflowAttempt[]>();
  for (const attempt of workflow.attempts ?? []) {
    const stageAttempts = grouped.get(attempt.stage) ?? [];
    stageAttempts.push(attempt);
    grouped.set(attempt.stage, stageAttempts);
  }
  return grouped;
}

function attemptNumber(attempt: WorkflowAttempt): number | undefined {
  return typeof attempt.attempt === "number" && Number.isFinite(attempt.attempt) && attempt.attempt >= 0
    ? attempt.attempt
    : undefined;
}

function selectAttemptEvidence(
  attempts: readonly WorkflowAttempt[]
): { status: ProductionStageStatus; attempts: number } | undefined {
  let selected: WorkflowAttempt | undefined;
  let selectedNumber: number | undefined;
  for (const attempt of attempts) {
    const number = attemptNumber(attempt);
    if (!selected || (number === undefined && selectedNumber === undefined)) {
      selected = attempt;
      selectedNumber = number;
      continue;
    }
    if (number !== undefined && (selectedNumber === undefined || number >= selectedNumber)) {
      selected = attempt;
      selectedNumber = number;
    }
  }
  return selected
    ? {
        status: statusValue(selected.status),
        attempts: selectedNumber ?? 0
      }
    : undefined;
}

function nodeStage(
  node: WorkspaceWorkflowNode,
  outputs: ProductionOutputView[],
  attempts: number,
  status: ProductionStageStatus
): ProductionStageView {
  const agentName = metadataString(node, "agent") ?? node.kind;
  const operationId = metadataString(node, "operationId") ?? metadataString(node, "operation") ?? node.kind;
  const modelId = metadataString(node, "modelId") ?? metadataString(node, "model");
  const connectionName = metadataString(node, "connectionName") ?? metadataString(node, "connection");
  const inputSummary = node.prompt ?? node.detail;

  return {
    id: node.id,
    title: node.title,
    agentName,
    operationId,
    status,
    ...(modelId ? { modelId } : {}),
    ...(connectionName ? { connectionName } : {}),
    attempts,
    ...(inputSummary ? { inputSummary } : {}),
    outputArtifactIds: outputs.map(output => output.id),
    outputArtifacts: outputs,
    events: []
  };
}

function eventForSignal(signal: ProductionSignal): { at: string; summary: string } {
  return {
    at: signal.at,
    summary: signal.summary ?? `${signal.toolName}: ${signal.status}`
  };
}

function signalStageFields(signals: readonly ProductionSignal[]): {
  latest?: ProductionSignal;
  startedAt?: string;
  finishedAt?: string;
  events: Array<{ at: string; summary: string }>;
} {
  const latest = signals.at(-1);
  const startedAt = signals.find(signal => STARTED_STATUSES.has(signal.status))?.at;
  const finishedAt = latest && TERMINAL_STATUSES.has(latest.status) ? latest.at : undefined;
  return {
    ...(latest ? { latest } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(finishedAt ? { finishedAt } : {}),
    events: signals.map(eventForSignal)
  };
}

function signalStage(id: string, signals: readonly ProductionSignal[]): ProductionStageView | undefined {
  const signalFields = signalStageFields(signals);
  const latest = signalFields.latest;
  if (!latest) {
    return undefined;
  }
  return {
    id,
    title: latest.summary ?? id,
    agentName: latest.toolName,
    operationId: latest.toolName,
    status: latest.status,
    ...(latest.providerProgressPercent === undefined
      ? {}
      : { providerProgressPercent: latest.providerProgressPercent }),
    attempts: 0,
    ...(signalFields.startedAt ? { startedAt: signalFields.startedAt } : {}),
    ...(signalFields.finishedAt ? { finishedAt: signalFields.finishedAt } : {}),
    outputArtifactIds: [],
    outputArtifacts: [],
    events: signalFields.events
  };
}

export function buildProductionRecord(input: ProductionRecordInput): ProductionRecordView {
  const workflowArtifact = input.workflowArtifact;
  const workflow = workflowArtifact?.kind === "workflow" ? workflowArtifact.workflow : undefined;
  const signalsByStage = groupProductionSignals(input.signals);
  const groupedOutputs: ReturnType<typeof groupWorkflowOutputs> = workflow
    ? groupWorkflowOutputs(workflow)
    : { byStage: new Map<string, ProductionOutputView[]>(), workflowOutputs: [] };
  if (workflow?.nodes.length) {
    const attemptsByStage = groupWorkflowAttempts(workflow);
    const nodeIds = new Set(workflow.nodes.map(node => node.id));
    const workflowStages = workflow.nodes.map(node => {
      const attempts = attemptsByStage.get(node.id) ?? [];
      const attemptEvidence = selectAttemptEvidence(attempts);
      const outputs = groupedOutputs.byStage.get(node.id) ?? [];
      const signalFields = signalStageFields(signalsByStage.get(node.id) ?? []);
      const baseStatus =
        explicitNodeStatus(node) ?? attemptEvidence?.status ?? workflowStopReasonStatus(workflow.stopReason);
      const base = nodeStage(node, outputs, attemptEvidence?.attempts ?? 0, baseStatus);
      if (!signalFields.latest) {
        return base;
      }

      return {
        ...base,
        status: signalFields.latest.status,
        ...(signalFields.latest.providerProgressPercent === undefined
          ? {}
          : { providerProgressPercent: signalFields.latest.providerProgressPercent }),
        ...(signalFields.startedAt ? { startedAt: signalFields.startedAt } : {}),
        ...(signalFields.finishedAt ? { finishedAt: signalFields.finishedAt } : {}),
        events: signalFields.events
      };
    });
    const unmatchedSignalStages = [...signalsByStage.entries()]
      .filter(([id]) => !nodeIds.has(id))
      .flatMap(([id, signals]) => {
        const stage = signalStage(id, signals);
        return stage ? [stage] : [];
      });
    return { stages: [...workflowStages, ...unmatchedSignalStages], workflowOutputs: groupedOutputs.workflowOutputs };
  }

  const stages = [...signalsByStage.entries()].flatMap(([id, signals]) => {
    const stage = signalStage(id, signals);
    return stage ? [stage] : [];
  });
  return { stages, workflowOutputs: groupedOutputs.workflowOutputs };
}

export function buildProductionStages(input: ProductionRecordInput): ProductionStageView[] {
  return buildProductionRecord(input).stages;
}

export function canInspectProduction(route: AgentPlan["route"], stages: readonly ProductionStageView[]): boolean {
  return route === "media" && stages.length > 0;
}

export function productionActionLabel(stages: readonly ProductionStageView[]): string {
  return stages.length > 0 && stages.every(stage => TERMINAL_STATUSES.has(stage.status))
    ? "查看制作记录"
    : "查看生产过程";
}
