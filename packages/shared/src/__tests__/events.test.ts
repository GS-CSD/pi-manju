import { describe, expect, it } from "vitest";
import { jarvisEventSchema } from "../events";

describe("jarvisEventSchema", () => {
  it("accepts a voice wake event", () => {
    const parsed = jarvisEventSchema.parse({
      id: "evt_1",
      type: "voice.wake_detected",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "desktop",
      payload: {
        wakeWord: "Jarvis",
        confidence: 0.91
      }
    });

    expect(parsed.type).toBe("voice.wake_detected");
  });

  it("rejects an invalid confidence score", () => {
    expect(() =>
      jarvisEventSchema.parse({
        id: "evt_2",
        type: "voice.wake_detected",
        timestamp: "2026-05-08T00:00:00.000Z",
        source: "desktop",
        payload: {
          wakeWord: "Jarvis",
          confidence: 2
        }
      })
    ).toThrow();
  });

  it("accepts a task status event", () => {
    const parsed = jarvisEventSchema.parse({
      id: "evt_3",
      type: "task.status_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "runtime",
      payload: {
        taskId: "task_1",
        status: "running",
        title: "Open VS Code",
        summary: "Launching application"
      }
    });

    expect(parsed).toMatchObject({
      type: "task.status_changed",
      payload: {
        status: "running"
      }
    });
  });

  it("accepts a scheduler status event", () => {
    const parsed = jarvisEventSchema.parse({
      id: "evt_4",
      type: "scheduler.status_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "runtime",
      payload: {
        taskId: "task_1",
        stepId: "web_search",
        agentId: "research_agent",
        status: "retrying",
        attempt: 2,
        retryDelayMs: 250,
        summary: "Retrying web_search on research_agent."
      }
    });

    expect(parsed).toMatchObject({
      type: "scheduler.status_changed",
      payload: {
        status: "retrying",
        attempt: 2
      }
    });
  });
});
