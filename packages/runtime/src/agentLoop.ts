import type { JarvisEvent } from "@jarvis/shared";
import type { JarvisRuntime } from "./createRuntime";
import type { AgentContextKind, PermissionAction } from "./agentOps";
import type { AgentAssignment, SchedulerCapability, TaskComplexity } from "./scheduler";
import type { SkillRisk } from "./skills";

export type AgentLoopStep = {
  id: string;
  agentId: string;
  toolName: string;
  input?: unknown;
  requiredCapabilities?: SchedulerCapability[];
  complexity?: TaskComplexity;
  security?: {
    capabilityTokenId?: string;
    capability?: string;
    path?: string;
    sandboxId?: string;
  };
};

export type AgentLoopPlan = {
  intent: string;
  title: string;
  requiredCapabilities: SchedulerCapability[];
  complexity?: TaskComplexity;
  steps: AgentLoopStep[];
  verification?: {
    agentId: string;
    requiredCapabilities?: SchedulerCapability[];
  };
};

export type AgentLoopToolResult = {
  ok: boolean;
  summary: string;
  output?: unknown;
  error?: string;
  retryable?: boolean;
};

export type AgentLoopObservation = AgentLoopToolResult & {
  stepId: string;
  agentId: string;
  toolName: string;
};

export type AgentLoopPlannerInput = {
  message: string;
  createdBy: string;
  context?: Record<string, unknown>;
};

export type AgentLoopResponderInput = {
  input: AgentLoopPlannerInput;
  plan: AgentLoopPlan;
  observations: AgentLoopObservation[];
};

export type AgentLoopControllerInput = {
  taskId: string;
  input: AgentLoopPlannerInput;
  plan: AgentLoopPlan;
  observations: AgentLoopObservation[];
  lastObservation: AgentLoopObservation;
  activeStep: AgentLoopStep;
  pendingSteps: AgentLoopStep[];
};

export type AgentLoopControllerDecision =
  | {
      action: "proceed";
      summary?: string;
    }
  | {
      action: "continue";
      step: AgentLoopStep;
      summary?: string;
    }
  | {
      action: "retry";
      step?: AgentLoopStep;
      delayMs?: number;
      summary?: string;
    }
  | {
      action: "request_permission";
      agentId: string;
      capability: PermissionAction;
      risk: SkillRisk;
      summary: string;
      resource?: string;
    }
  | {
      action: "finish";
      summary?: string;
    };

export type AgentLoopController = (
  input: AgentLoopControllerInput
) => Promise<AgentLoopControllerDecision | undefined> | AgentLoopControllerDecision | undefined;

export type AgentLoopToolHandler = (input: {
  taskId: string;
  step: AgentLoopStep;
  input: unknown;
  observations: AgentLoopObservation[];
}) => Promise<AgentLoopToolResult> | AgentLoopToolResult;

export type AgentRuntimeLoop = {
  run(input: AgentLoopPlannerInput): Promise<AgentLoopRunResult>;
};

export type AgentLoopRunStatus = "completed" | "failed" | "waiting_for_approval";

export type AgentLoopRunResult = {
  taskId: string;
  status: AgentLoopRunStatus;
  plan: AgentLoopPlan;
  observations: AgentLoopObservation[];
  finalAnswer: string;
  events: JarvisEvent[];
};

export type AgentRuntimeLoopOptions = {
  runtime: JarvisRuntime;
  planner: (input: AgentLoopPlannerInput) => Promise<AgentLoopPlan> | AgentLoopPlan;
  responder: (input: AgentLoopResponderInput) => Promise<string> | string;
  controller?: AgentLoopController;
  tools?: Record<string, AgentLoopToolHandler>;
  onEvent?: (event: JarvisEvent) => void;
  maxControllerContinuations?: number;
  now?: () => string;
  id?: () => string;
  sleep?: (ms: number) => Promise<void> | void;
};

function defaultId(): string {
  return `agent_loop_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function eventId(id: () => string, suffix: string): string {
  return `${id()}_${suffix}`;
}

function roleFromAgentId(agentId: string): JarvisEvent & { type: "agent.status_changed" } extends infer Event
  ? Event extends { payload: { role: infer Role } }
    ? Role
    : never
  : never {
  if (agentId.includes("research") || agentId.includes("browser")) {
    return "research" as never;
  }
  if (agentId.includes("desktop")) {
    return "desktop" as never;
  }
  if (agentId.includes("code") || agentId.includes("media") || agentId.includes("image")) {
    return "code" as never;
  }
  if (agentId.includes("verifier")) {
    return "verifier" as never;
  }
  if (agentId.includes("memory")) {
    return "memory" as never;
  }
  if (agentId.includes("voice")) {
    return "voice" as never;
  }
  if (agentId.includes("mobile")) {
    return "mobile" as never;
  }
  return "root" as never;
}

function contextKindForObservation(observation: AgentLoopObservation): AgentContextKind {
  return observation.ok ? "tool_result" : "error";
}

function missingToolResult(step: AgentLoopStep): AgentLoopToolResult {
  return {
    ok: false,
    summary: `Tool ${step.toolName} is not registered.`,
    error: "tool_unavailable",
    retryable: false
  };
}

function blockedToolResult(reason: string, toolName: string): AgentLoopToolResult {
  return {
    ok: false,
    summary: `Tool ${toolName} blocked by security policy: ${reason}`,
    error: reason,
    retryable: false
  };
}

export function createAgentRuntimeLoop(options: AgentRuntimeLoopOptions): AgentRuntimeLoop {
  const now = options.now ?? (() => new Date().toISOString());
  const id = options.id ?? defaultId;
  const sleep = options.sleep ?? defaultSleep;
  const maxControllerContinuations = Math.max(0, Math.floor(options.maxControllerContinuations ?? 8));

  function publish(event: JarvisEvent, events: JarvisEvent[]): void {
    events.push(event);
    options.runtime.publish(event);
    try {
      options.onEvent?.(event);
    } catch {
      // Progress listeners are observational; they must not fail the agent loop.
    }
  }

  function taskEvent(
    events: JarvisEvent[],
    taskId: string,
    status: "queued" | "running" | "waiting_for_approval" | "completed" | "failed" | "cancelled",
    title: string,
    summary?: string
  ): void {
    publish(
      {
        id: eventId(id, `task_${status}`),
        type: "task.status_changed",
        timestamp: now(),
        source: "runtime",
        payload: {
          taskId,
          status,
          title,
          ...(summary ? { summary } : {})
        }
      },
      events
    );
  }

  function agentEvent(
    events: JarvisEvent[],
    taskId: string,
    agentId: string,
    status: "idle" | "running" | "waiting" | "completed" | "failed" | "cancelled",
    summary?: string
  ): void {
    publish(
      {
        id: eventId(id, `agent_${agentId}_${status}`),
        type: "agent.status_changed",
        timestamp: now(),
        source: "agent",
        payload: {
          agentId,
          role: roleFromAgentId(agentId),
          status,
          taskId,
          ...(summary ? { summary } : {})
        }
      },
      events
    );
  }

  function toolEvent(
    events: JarvisEvent[],
    step: AgentLoopStep,
    status: "queued" | "running" | "approval_required" | "completed" | "failed" | "cancelled",
    summary?: string
  ): void {
    publish(
      {
        id: eventId(id, `tool_${step.id}_${status}`),
        type: "tool.status_changed",
        timestamp: now(),
        source: "tool",
        payload: {
          toolCallId: step.id,
          toolName: step.toolName,
          status,
          ...(summary ? { summary } : {})
        }
      },
      events
    );
  }

  function schedulerEvent(
    events: JarvisEvent[],
    payload: {
      taskId: string;
      stepId?: string;
      agentId?: string;
      degradedFrom?: string;
      status: "planned" | "assigned" | "retrying" | "degraded" | "circuit_open" | "failed";
      attempt?: number;
      retryDelayMs?: number;
      summary?: string;
    }
  ): void {
    publish(
      {
        id: eventId(id, `scheduler_${payload.status}`),
        type: "scheduler.status_changed",
        timestamp: now(),
        source: "runtime",
        payload
      },
      events
    );
  }

  function stepTask(taskId: string, plan: AgentLoopPlan, step: AgentLoopStep) {
    return {
      id: `${taskId}:${step.id}`,
      title: `${plan.title} / ${step.id}`,
      requiredCapabilities: step.requiredCapabilities ?? plan.requiredCapabilities,
      complexity: step.complexity ?? plan.complexity ?? "medium"
    };
  }

  function applyAssignment(step: AgentLoopStep, assignment?: AgentAssignment): AgentLoopStep {
    return assignment
      ? {
          ...step,
          agentId: assignment.agentId
        }
      : step;
  }

  function fallbackAssignment(
    taskId: string,
    plan: AgentLoopPlan,
    step: AgentLoopStep,
    attemptedAgentIds: Set<string>
  ): AgentAssignment | undefined {
    const decision = options.runtime.scheduler.plan(stepTask(taskId, plan, step));
    return decision.assignments.find(
      assignment => assignment.degradedFrom && !attemptedAgentIds.has(assignment.agentId)
    );
  }

  return {
    async run(input) {
      const events: JarvisEvent[] = [];
      const plan = await options.planner(input);
      const task = options.runtime.taskQueue.enqueue({
        title: plan.title,
        intent: plan.intent,
        priority: "normal",
        createdBy: input.createdBy,
        context: {
          userMessage: input.message,
          ...(input.context ?? {})
        }
      });
      const observations: AgentLoopObservation[] = [];
      const finalObservationByStep = new Map<string, AgentLoopObservation>();

      taskEvent(events, task.id, "queued", plan.title, input.message);
      options.runtime.agentContext.publish({
        taskId: task.id,
        fromAgentId: "root_agent",
        toAgentId: plan.verification?.agentId,
        kind: "goal",
        payload: {
          message: input.message,
          plan
        }
      });

      options.runtime.taskQueue.leaseDue(1, "agent_runtime_loop");
      taskEvent(events, task.id, "running", plan.title, "Planning and executing agent steps.");
      const planDecision = options.runtime.scheduler.plan({
        id: task.id,
        title: plan.title,
        requiredCapabilities: plan.requiredCapabilities,
        complexity: plan.complexity ?? "medium"
      });
      schedulerEvent(events, {
        taskId: task.id,
        status: "planned",
        summary: `Scheduler planned ${planDecision.assignments.length} assignment(s).`
      });

      const pendingSteps = [...plan.steps];
      let failedObservation: AgentLoopObservation | undefined;
      let waitingForApprovalSummary: string | undefined;
      let controllerContinuationCount = 0;
      let stoppedByController = false;

      while (pendingSteps.length > 0 && !failedObservation && !waitingForApprovalSummary && !stoppedByController) {
        const step = pendingSteps.shift() as AgentLoopStep;
        const stepSchedulerTask = stepTask(task.id, plan, step);
        const stepDecision = options.runtime.scheduler.plan(stepSchedulerTask);
        let activeStep = applyAssignment(step, stepDecision.assignments[0]);
        const attemptedAgentIds = new Set<string>();
        let stepCompleted = false;

        schedulerEvent(events, {
          taskId: task.id,
          stepId: step.id,
          agentId: activeStep.agentId,
          degradedFrom: stepDecision.assignments[0]?.degradedFrom,
          status: stepDecision.assignments[0]?.degradedFrom ? "degraded" : "assigned",
          attempt: stepDecision.assignments[0]?.attempt ?? 1,
          summary: stepDecision.assignments[0]?.degradedFrom
            ? `Assigned ${step.toolName} to fallback ${activeStep.agentId}.`
            : `Assigned ${step.toolName} to ${activeStep.agentId}.`
        });

        while (true) {
          attemptedAgentIds.add(activeStep.agentId);
          agentEvent(events, task.id, activeStep.agentId, "running", `Running ${activeStep.toolName}`);
          toolEvent(events, activeStep, "running", `Running ${activeStep.toolName}`);

          const handler = options.tools?.[activeStep.toolName];
          const sandboxAuthorization =
            activeStep.security?.sandboxId
              ? options.runtime.agentSecurity.canUseSandboxTool(
                  activeStep.security.sandboxId,
                  activeStep.toolName,
                  activeStep.security.path
                )
              : { ok: true as const };
          const tokenAuthorization =
            sandboxAuthorization.ok && activeStep.security?.capabilityTokenId
              ? options.runtime.agentSecurity.authorizeToolCall({
                  tokenId: activeStep.security.capabilityTokenId,
                  agentId: activeStep.agentId,
                  toolCallId: activeStep.id,
                  capability: activeStep.security.capability ?? activeStep.toolName,
                  path: activeStep.security.path
                })
              : { ok: true as const };
          const result = !sandboxAuthorization.ok
            ? blockedToolResult(sandboxAuthorization.reason, activeStep.toolName)
            : !tokenAuthorization.ok
              ? blockedToolResult(tokenAuthorization.reason, activeStep.toolName)
              : handler
                ? await handler({
                    taskId: task.id,
                    step: activeStep,
                    input: activeStep.input,
                    observations: observations.map(observation => ({ ...observation }))
                  })
                : missingToolResult(activeStep);
          const observation: AgentLoopObservation = {
            ...result,
            stepId: activeStep.id,
            agentId: activeStep.agentId,
            toolName: activeStep.toolName
          };
          observations.push(observation);
          finalObservationByStep.set(step.id, observation);

          options.runtime.agentContext.publish({
            taskId: task.id,
            fromAgentId: activeStep.agentId,
            toAgentId: plan.verification?.agentId,
            kind: contextKindForObservation(observation),
            payload: {
              stepId: activeStep.id,
              toolName: activeStep.toolName,
              ok: result.ok,
              summary: result.summary,
              output: result.output,
              error: result.error,
              retryable: result.retryable
            }
          });

          toolEvent(events, activeStep, result.ok ? "completed" : "failed", result.summary);
          agentEvent(events, task.id, activeStep.agentId, result.ok ? "completed" : "failed", result.summary);

          const execution = options.runtime.scheduler.recordResult({
            taskId: stepSchedulerTask.id,
            agentId: activeStep.agentId,
            ok: result.ok,
            retryable: result.retryable,
            error: result.error
          });

          if (execution.circuitOpened) {
            schedulerEvent(events, {
              taskId: task.id,
              stepId: step.id,
              agentId: activeStep.agentId,
              status: "circuit_open",
              summary: `Circuit opened for ${activeStep.agentId}.`
            });
          }

          const controllerDecision = options.controller
            ? await options.controller({
                taskId: task.id,
                input,
                plan,
                observations: observations.map(item => ({ ...item })),
                lastObservation: { ...observation },
                activeStep: { ...activeStep },
                pendingSteps: pendingSteps.map(item => ({ ...item }))
              })
            : undefined;

          if (controllerDecision?.action === "request_permission") {
            options.runtime.permissionCenter.request({
              taskId: task.id,
              agentId: controllerDecision.agentId,
              action: controllerDecision.capability,
              risk: controllerDecision.risk,
              summary: controllerDecision.summary,
              resource: controllerDecision.resource
            });
            options.runtime.taskMachine.transition(task.id, "await_permission", {
              agentId: controllerDecision.agentId,
              reason: controllerDecision.summary
            });
            waitingForApprovalSummary = controllerDecision.summary;
            taskEvent(events, task.id, "waiting_for_approval", plan.title, controllerDecision.summary);
            agentEvent(events, task.id, controllerDecision.agentId, "waiting", controllerDecision.summary);
            break;
          }

          if (controllerDecision?.action === "finish") {
            stoppedByController = true;
            stepCompleted = true;
            break;
          }

          if (controllerDecision?.action === "continue") {
            controllerContinuationCount += 1;
            if (controllerContinuationCount > maxControllerContinuations) {
              failedObservation = {
                ok: false,
                summary: "Controller continuation limit exceeded.",
                error: "controller_continuation_limit_exceeded",
                retryable: false,
                stepId: activeStep.id,
                agentId: activeStep.agentId,
                toolName: activeStep.toolName
              };
              schedulerEvent(events, {
                taskId: task.id,
                stepId: activeStep.id,
                agentId: activeStep.agentId,
                status: "failed",
                summary: failedObservation.summary
              });
              break;
            }
            pendingSteps.unshift(controllerDecision.step);
            stepCompleted = true;
            break;
          }

          if (controllerDecision?.action === "retry") {
            controllerContinuationCount += 1;
            if (controllerContinuationCount > maxControllerContinuations) {
              failedObservation = {
                ok: false,
                summary: "Controller retry limit exceeded.",
                error: "controller_retry_limit_exceeded",
                retryable: false,
                stepId: activeStep.id,
                agentId: activeStep.agentId,
                toolName: activeStep.toolName
              };
              schedulerEvent(events, {
                taskId: task.id,
                stepId: activeStep.id,
                agentId: activeStep.agentId,
                status: "failed",
                summary: failedObservation.summary
              });
              break;
            }
            const retryDelayMs = Math.max(0, Math.floor(controllerDecision.delayMs ?? 0));
            schedulerEvent(events, {
              taskId: task.id,
              stepId: activeStep.id,
              agentId: activeStep.agentId,
              status: "retrying",
              retryDelayMs,
              summary: controllerDecision.summary ?? `Retrying ${activeStep.toolName} by controller decision.`
            });
            if (retryDelayMs > 0) {
              await sleep(retryDelayMs);
            }
            activeStep = controllerDecision.step ? { ...controllerDecision.step } : activeStep;
            continue;
          }

          if (result.ok) {
            stepCompleted = true;
            break;
          }

          if (execution.nextAction === "retry" && execution.nextAssignment) {
            const retryDelayMs = execution.retryDelayMs ?? 0;
            schedulerEvent(events, {
              taskId: task.id,
              stepId: step.id,
              agentId: execution.nextAssignment.agentId,
              status: "retrying",
              attempt: execution.nextAssignment.attempt,
              retryDelayMs,
              summary: `Retrying ${activeStep.toolName} on ${execution.nextAssignment.agentId}.`
            });
            if (retryDelayMs > 0) {
              await sleep(retryDelayMs);
            }
            activeStep = applyAssignment(step, execution.nextAssignment);
            continue;
          }

          if (execution.nextAction === "fail" && execution.circuitOpened) {
            const degradedAssignment = fallbackAssignment(task.id, plan, step, attemptedAgentIds);
            if (degradedAssignment) {
              schedulerEvent(events, {
                taskId: task.id,
                stepId: step.id,
                agentId: degradedAssignment.agentId,
                degradedFrom: degradedAssignment.degradedFrom,
                status: "degraded",
                attempt: degradedAssignment.attempt,
                summary: `Degraded ${activeStep.toolName} from ${degradedAssignment.degradedFrom} to ${degradedAssignment.agentId}.`
              });
              activeStep = applyAssignment(step, degradedAssignment);
              continue;
            }
          }

          schedulerEvent(events, {
            taskId: task.id,
            stepId: step.id,
            agentId: activeStep.agentId,
            status: "failed",
            summary: result.summary
          });
          failedObservation = observation;
          break;
        }

        if (waitingForApprovalSummary || stoppedByController || failedObservation) {
          break;
        }

        if (!stepCompleted && !finalObservationByStep.get(step.id)?.ok) {
          failedObservation = finalObservationByStep.get(step.id);
          break;
        }
      }

      if (waitingForApprovalSummary) {
        const finalAnswer = await options.responder({
          input,
          plan,
          observations
        });
        return {
          taskId: task.id,
          status: "waiting_for_approval",
          plan,
          observations,
          finalAnswer,
          events
        };
      }

      if (plan.verification) {
        options.runtime.scheduler.plan({
          id: `${task.id}_verify`,
          title: `Verify ${plan.title}`,
          requiredCapabilities: plan.verification.requiredCapabilities ?? ["verify"],
          complexity: "light"
        });
        agentEvent(events, task.id, plan.verification.agentId, "running", "Verifying observations.");
      }

      const finalAnswer = await options.responder({
        input,
        plan,
        observations
      });

      if (plan.verification) {
        agentEvent(
          events,
          task.id,
          plan.verification.agentId,
          failedObservation ? "failed" : "completed",
          failedObservation ? failedObservation.summary : "Verification completed."
        );
      }

      if (failedObservation) {
        options.runtime.taskQueue.ack(task.id, "failed", failedObservation.summary);
        taskEvent(events, task.id, "failed", plan.title, failedObservation.summary);
        return {
          taskId: task.id,
          status: "failed",
          plan,
          observations,
          finalAnswer,
          events
        };
      }

      options.runtime.taskQueue.ack(task.id, "completed", { finalAnswer });
      taskEvent(events, task.id, "completed", plan.title, finalAnswer);
      return {
        taskId: task.id,
        status: "completed",
        plan,
        observations,
        finalAnswer,
        events
      };
    }
  };
}
