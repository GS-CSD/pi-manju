import type { z } from 'zod';
import type { VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { SaveStoredProjectInput, StoredStudioProject } from '../../projectDatabase';
import type { PiStudioAgentInput, PiStudioAgentReply, PiStudioScopedExecution } from '../../agent/pi/agentService';
import type { PiToolDescriptor } from '../../agent/tools/systemTools';

export type NodeAgentScopedExecution = PiStudioScopedExecution & { beforeModelRequest(round: number, signal: AbortSignal): Promise<void> };
export type NodeAgentTaskPolicy = { maxToolCalls: number; maxModelCalls?:number|null; noProgressLimit?:number|null; maxRepairs: number; maxDurationMs: number };
export type NodeAgentTaskStart = {
  projectId: string; nodeId: string; baseRevision: string;
  engine: PiStudioAgentInput['engine']; model: { provider: string; id: string }; thinkingLevel?: PiStudioAgentInput['thinkingLevel'];
  policy: NodeAgentTaskPolicy;
};
export type NodeAgentTaskLookup = { projectId: string; nodeId?: string; taskId?: string };
export type NodeAgentTask = {
  kind: string; id: string; projectId: string; nodeId: string; baseRevision: string; currentRevision: string;
  status: 'running' | 'completed' | 'needs_attention' | 'cancelled'; settling?: boolean;
  phase: string; toolCalls: number; modelCalls: number; repairs: number; policy: NodeAgentTaskPolicy;
  requestLimit?: 3;
  route?: { engine: NodeAgentTaskStart['engine']; provider: string; modelId: string; thinkingLevel?: NodeAgentTaskStart['thinkingLevel'] };
  history: { at: string; phase: string; code: string }[];
  message?: string; error?: string; createdAt: string; updatedAt: string;
};
export type NodeAgentTaskContext<I extends NodeAgentTaskStart, T extends NodeAgentTask, S> = {
  task: T; input: I; state: S; stored: StoredStudioProject; fingerprint: string; deadline: number; controller: AbortController;
  /** Child model sessions share this task's route, budget, cancellation and scope. */
  roleSession(spec:{
    authorized:boolean; imageDataUrls?:string[]; onStart?(id:string):Promise<void>; role:string; request:string; project:VideoProject; tools:PiToolDescriptor[];
    execute(name:string,args:Record<string,string>):Promise<unknown>;
  }):Promise<PiStudioAgentReply>;
  /** Re-check cancellation, CAS version, revision and adapter fingerprint around every await. */
  current(signal?: AbortSignal): Promise<StoredStudioProject>;
  getProject(id: string): Promise<StoredStudioProject | undefined>;
  saveProject(input: SaveStoredProjectInput): Promise<StoredStudioProject>;
  /** Call immediately after validating a successful CAS, BEFORE any liveness check. */
  updateStored(saved: StoredStudioProject): void;
  live(signal?: AbortSignal): void;
  event(code: string, phase?: string): Promise<void>;
  persist(): Promise<void>;
  reserveTool(): void;
  /** Cancels native ask and adapter effects, including accepted late submissions. */
  stopEffects(): Promise<void>;
};
/** Adapter owns domain tools/effects only. The runtime is the sole owner of the native session and budgets. */
export type NodeAgentTaskAdapter<I extends NodeAgentTaskStart = NodeAgentTaskStart, T extends NodeAgentTask = NodeAgentTask, S = unknown> = {
  kind: string;
  errorPrefix?: string;
  parseStart(raw: unknown): I;
  /** Strict schema including domain extensions; journals never restore executable adapter state. */
  taskSchema: z.ZodType<T, z.ZodTypeDef, any>;
  tools: PiToolDescriptor[];
  request: string;
  /** Fixed local tools may run without a model request, under the same scope and cancellation. */
  runLocal?(context:NodeAgentTaskContext<I,T,S>):Promise<boolean>;
  initialImages?(context:NodeAgentTaskContext<I,T,S>):string[]|undefined;
  fingerprint(project: VideoProject): string;
  workUnits?(task:T):number;
  /** A terminal task.status (completed/needs_attention) finishes locally without an Agent request. */
  prepare(input: I, stored: StoredStudioProject): Promise<{ state: S; task?: Partial<T> }>;
  validateCurrent?(context: NodeAgentTaskContext<I, T, S>): void;
  execute(context: NodeAgentTaskContext<I, T, S>, name: string, args: Record<string, string>, signal: AbortSignal, round: { modelRound: number }): Promise<unknown>;
  stopEffects(context: NodeAgentTaskContext<I, T, S>): Promise<void>;
  /** Passive real-effect drain after native/serial work; never submit, retry or cancel a new operation. */
  drainEffects?(context: NodeAgentTaskContext<I, T, S>): Promise<void>;
  /** Only a verified terminal tool may request delivery after the final model reply. */
  deliveryReady?(context: NodeAgentTaskContext<I, T, S>): boolean;
  /** Called once after the authorized native route and all its effects have settled. */
  publish?(context: NodeAgentTaskContext<I, T, S>): Promise<void>;
  /** Re-read trusted evidence, discard untrusted journal payloads; never replay an effect. */
  recover(task: T): Promise<void>;
};
export type NodeAgentTaskRuntimeOptions = {
  directory: string;
  /** Opt-in for a new isolated test host only; unsupported transports fail closed. */
  requestLimit?: 3;
  getProject(id: string): Promise<StoredStudioProject | undefined>;
  saveProject(input: SaveStoredProjectInput): Promise<StoredStudioProject>;
  isAgentBusy(): boolean;
  /** Original job/workflow/legacy reservations, checked under the shared start reservation. */
  assertProjectIdle?(projectId: string): Promise<void>;
  runAgent(input: PiStudioAgentInput, execution: NodeAgentScopedExecution): Promise<PiStudioAgentReply>;
  cancelAsk(id: string): void;
};
export type NodeAgentTaskRuntime = {
  register<I extends NodeAgentTaskStart, T extends NodeAgentTask, S>(adapter: NodeAgentTaskAdapter<I, T, S>): void;
  start(kind: string, input: unknown): Promise<NodeAgentTask>;
  get(input: NodeAgentTaskLookup): Promise<NodeAgentTask | undefined>;
  cancel(input: NodeAgentTaskLookup & { nodeId: string; taskId: string }): Promise<NodeAgentTask | undefined>;
  isBusy(projectId?: string): boolean;
};
