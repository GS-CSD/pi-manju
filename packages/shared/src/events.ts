import { z } from "zod";

export const eventSourceSchema = z.enum([
  "desktop",
  "web",
  "android",
  "ios",
  "runtime",
  "agent",
  "tool"
]);

export const baseEventSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().datetime(),
  source: eventSourceSchema
});

export const voiceWakeDetectedEventSchema = baseEventSchema.extend({
  type: z.literal("voice.wake_detected"),
  payload: z.object({
    wakeWord: z.string().min(1),
    confidence: z.number().min(0).max(1)
  })
});

export const voiceStateChangedEventSchema = baseEventSchema.extend({
  type: z.literal("voice.state_changed"),
  payload: z.object({
    state: z.enum(["standby", "listening", "processing", "speaking", "error"]),
    transcript: z.string().optional(),
    error: z.string().optional()
  })
});

export const taskStatusChangedEventSchema = baseEventSchema.extend({
  type: z.literal("task.status_changed"),
  payload: z.object({
    taskId: z.string().min(1),
    status: z.enum(["queued", "running", "waiting_for_approval", "completed", "failed", "cancelled"]),
    title: z.string().min(1),
    summary: z.string().optional()
  })
});

export const agentStatusChangedEventSchema = baseEventSchema.extend({
  type: z.literal("agent.status_changed"),
  payload: z.object({
    agentId: z.string().min(1),
    role: z.enum(["root", "research", "desktop", "browser", "code", "verifier", "memory", "voice", "mobile"]),
    status: z.enum(["idle", "running", "waiting", "completed", "failed", "cancelled"]),
    taskId: z.string().optional(),
    summary: z.string().optional()
  })
});

export const toolStatusChangedEventSchema = baseEventSchema.extend({
  type: z.literal("tool.status_changed"),
  payload: z.object({
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    status: z.enum(["queued", "running", "approval_required", "completed", "failed", "cancelled"]),
    summary: z.string().optional()
  })
});

export const schedulerStatusChangedEventSchema = baseEventSchema.extend({
  type: z.literal("scheduler.status_changed"),
  payload: z.object({
    taskId: z.string().min(1),
    stepId: z.string().min(1).optional(),
    agentId: z.string().min(1).optional(),
    degradedFrom: z.string().min(1).optional(),
    status: z.enum(["planned", "assigned", "retrying", "degraded", "circuit_open", "failed"]),
    attempt: z.number().int().positive().optional(),
    retryDelayMs: z.number().int().nonnegative().optional(),
    summary: z.string().optional()
  })
});

export const jarvisEventSchema = z.discriminatedUnion("type", [
  voiceWakeDetectedEventSchema,
  voiceStateChangedEventSchema,
  taskStatusChangedEventSchema,
  agentStatusChangedEventSchema,
  toolStatusChangedEventSchema,
  schedulerStatusChangedEventSchema
]);

export type EventSource = z.infer<typeof eventSourceSchema>;
export type JarvisEvent = z.infer<typeof jarvisEventSchema>;
export type JarvisEventType = JarvisEvent["type"];
