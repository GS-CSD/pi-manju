import type { JarvisEvent } from "@jarvis/shared";

export type VoiceState = {
  state: "standby" | "listening" | "processing" | "speaking" | "error";
  transcript: string;
  error: string | null;
  lastWakeWord: string | null;
};

export type TaskState = {
  id: string;
  status: "queued" | "running" | "waiting_for_approval" | "completed" | "failed" | "cancelled";
  title: string;
  summary: string;
  updatedAt: string;
};

export type AgentState = {
  id: string;
  role: "root" | "research" | "desktop" | "browser" | "code" | "image" | "verifier" | "memory" | "voice" | "mobile";
  status: "idle" | "running" | "waiting" | "completed" | "failed" | "cancelled";
  taskId: string | null;
  summary: string;
  updatedAt: string;
};

export type ToolState = {
  id: string;
  name: string;
  status: "queued" | "running" | "approval_required" | "completed" | "failed" | "cancelled";
  summary: string;
  updatedAt: string;
};

export type SchedulerState = {
  id: string;
  taskId: string;
  stepId: string | null;
  agentId: string | null;
  degradedFrom: string | null;
  status: "planned" | "assigned" | "retrying" | "degraded" | "circuit_open" | "failed";
  attempt: number | null;
  retryDelayMs: number | null;
  summary: string;
  updatedAt: string;
};

export type JarvisState = {
  voice: VoiceState;
  tasks: Record<string, TaskState>;
  agents: Record<string, AgentState>;
  tools: Record<string, ToolState>;
  scheduler: Record<string, SchedulerState>;
  lastEventId: string | null;
};

export function createInitialJarvisState(): JarvisState {
  return {
    voice: {
      state: "standby",
      transcript: "",
      error: null,
      lastWakeWord: null
    },
    tasks: {},
    agents: {},
    tools: {},
    scheduler: {},
    lastEventId: null
  };
}

export function reduceJarvisState(state: JarvisState, event: JarvisEvent): JarvisState {
  switch (event.type) {
    case "voice.wake_detected":
      return {
        ...state,
        voice: {
          ...state.voice,
          state: "listening",
          error: null,
          lastWakeWord: event.payload.wakeWord
        },
        lastEventId: event.id
      };

    case "voice.state_changed":
      return {
        ...state,
        voice: {
          ...state.voice,
          state: event.payload.state,
          transcript: event.payload.transcript ?? state.voice.transcript,
          error: event.payload.error ?? null
        },
        lastEventId: event.id
      };

    case "task.status_changed":
      return {
        ...state,
        tasks: {
          ...state.tasks,
          [event.payload.taskId]: {
            id: event.payload.taskId,
            status: event.payload.status,
            title: event.payload.title,
            summary: event.payload.summary ?? "",
            updatedAt: event.timestamp
          }
        },
        lastEventId: event.id
      };

    case "agent.status_changed":
      return {
        ...state,
        agents: {
          ...state.agents,
          [event.payload.agentId]: {
            id: event.payload.agentId,
            role: event.payload.role,
            status: event.payload.status,
            taskId: event.payload.taskId ?? null,
            summary: event.payload.summary ?? "",
            updatedAt: event.timestamp
          }
        },
        lastEventId: event.id
      };

    case "tool.status_changed":
      return {
        ...state,
        tools: {
          ...state.tools,
          [event.payload.toolCallId]: {
            id: event.payload.toolCallId,
            name: event.payload.toolName,
            status: event.payload.status,
            summary: event.payload.summary ?? "",
            updatedAt: event.timestamp
          }
        },
        lastEventId: event.id
      };

    case "scheduler.status_changed":
      return {
        ...state,
        scheduler: {
          ...state.scheduler,
          [event.id]: {
            id: event.id,
            taskId: event.payload.taskId,
            stepId: event.payload.stepId ?? null,
            agentId: event.payload.agentId ?? null,
            degradedFrom: event.payload.degradedFrom ?? null,
            status: event.payload.status,
            attempt: event.payload.attempt ?? null,
            retryDelayMs: event.payload.retryDelayMs ?? null,
            summary: event.payload.summary ?? "",
            updatedAt: event.timestamp
          }
        },
        lastEventId: event.id
      };
  }
}
