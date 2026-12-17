import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

export type AutonomousNodePolicy = {
  maxRounds: number; maxToolCalls: number; maxTokens: number; maxDurationMs: number;
  maxCostMicros: number; controllerCallCostMicros: number; generationCostMicros: number;
};
export type StartAutonomousNode = {
  project: VideoProject; nodeId: string; goal: string;
  controller: { connectionId: string; modelId: string };
  /** Explicitly approved alternatives, all constrained to this node's capability. */
  modelIds: string[]; policy: AutonomousNodePolicy; approved: true;
  evaluateImages?: boolean;
};
export type AutonomousNodeRun = {
  id: string; projectId: string; nodeId: string; revisionId: string;
  status: "running" | "succeeded" | "review_required" | "stopped" | "paused" | "failed";
  phase: "planning" | "executing" | "evaluating" | "finished";
  goal: string; createdAt: number; updatedAt: number; sequence: number;
  policy: AutonomousNodePolicy;
  ledger: { rounds: number; toolCalls: number; reservedTokens: number; reportedTokens: number; reservedCostMicros: number };
  /** Conservative reservations, NOT a provider invoice or guaranteed upstream spending cap. */
  costBasis: "approved_reservation";
  history: Array<{ phase: string; summary: string; jobId?: string }>;
  jobs: VideoStudioJob[]; generationInputs: Array<{ jobId: string; prompt: string; modelId: string }>; message?: string;
  pendingEffect?: "controller" | "generation";
};
export type AutonomousDecision = { toolId: string; prompt: string; rationale: string };
export type AutonomousEvaluation = { verdict: "accept" | "revise" | "review"; feedback: string };
export type AutonomousTool = { id: string; modelId: string; capabilityId: string };
export type AutonomousControllerInput = {
  phase: "planning" | "evaluating"; goal: string; tools: AutonomousTool[];
  history: AutonomousNodeRun["history"]; outputs: VideoStudioJob["outputs"];
};
export type AutonomousControllerReply = { value: unknown; totalTokens: number; mediaEvidence?: boolean };
