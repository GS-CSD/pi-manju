import { describe, expect, it } from "vitest";
import type { JarvisEvent } from "@jarvis/shared";
import { createInitialJarvisState, reduceJarvisState } from "../state";

describe("reduceJarvisState", () => {
  it("updates voice state from voice events", () => {
    const event: JarvisEvent = {
      id: "evt_voice",
      type: "voice.state_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "runtime",
      payload: {
        state: "listening",
        transcript: "open code"
      }
    };

    const state = reduceJarvisState(createInitialJarvisState(), event);

    expect(state.voice.state).toBe("listening");
    expect(state.voice.transcript).toBe("open code");
  });

  it("tracks task status", () => {
    const event: JarvisEvent = {
      id: "evt_task",
      type: "task.status_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "runtime",
      payload: {
        taskId: "task_1",
        status: "running",
        title: "Open VS Code",
        summary: "Launching app"
      }
    };

    const state = reduceJarvisState(createInitialJarvisState(), event);

    expect(state.tasks["task_1"]).toMatchObject({
      id: "task_1",
      status: "running",
      title: "Open VS Code"
    });
  });

  it("tracks agent status", () => {
    const event: JarvisEvent = {
      id: "evt_agent",
      type: "agent.status_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "agent",
      payload: {
        agentId: "agent_root",
        role: "root",
        status: "running",
        taskId: "task_1",
        summary: "Planning"
      }
    };

    const state = reduceJarvisState(createInitialJarvisState(), event);

    expect(state.agents["agent_root"]).toMatchObject({
      id: "agent_root",
      role: "root",
      status: "running"
    });
  });

  it("tracks scheduler status events", () => {
    const event: JarvisEvent = {
      id: "evt_scheduler",
      type: "scheduler.status_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "runtime",
      payload: {
        taskId: "task_1",
        stepId: "search",
        agentId: "root_agent",
        degradedFrom: "research_agent",
        status: "degraded",
        attempt: 1,
        summary: "Fallback assigned"
      }
    };

    const state = reduceJarvisState(createInitialJarvisState(), event);

    expect(state.scheduler.evt_scheduler).toMatchObject({
      id: "evt_scheduler",
      taskId: "task_1",
      stepId: "search",
      agentId: "root_agent",
      degradedFrom: "research_agent",
      status: "degraded",
      attempt: 1,
      summary: "Fallback assigned"
    });
  });
});
