import { describe, expect, it } from "vitest";
import type { AgentProgressEvent } from "../../llm";
import { buildAgentPlan, type WorkspaceArtifact } from "../agentStrategy";
import {
  appendProductionSignal,
  buildProductionRecord,
  buildProductionStages,
  canInspectProduction,
  productionActionLabel,
  productionSignalFromProgress
} from "../agentHub/productionStages";

describe("Production stages", () => {
  it("normalizes structured tool status without inventing a percentage", () => {
    const signal = productionSignalFromProgress({
      requestId: "req_1",
      event: {
        id: "evt_1",
        type: "tool.status_changed",
        timestamp: "2026-07-12T00:00:00.000Z",
        source: "tool",
        payload: {
          toolCallId: "media_workflow_design",
          toolName: "ask_model",
          status: "running",
          summary: "Designing workflow"
        }
      }
    });

    expect(signal).toEqual(
      expect.objectContaining({
        id: "media_workflow_design",
        status: "running"
      })
    );
    expect(signal).not.toHaveProperty("providerProgressPercent");
  });

  it("ignores non-tool progress events", () => {
    const progress: AgentProgressEvent = {
      requestId: "req_1",
      event: {
        id: "evt_task",
        type: "task.status_changed",
        timestamp: "2026-07-12T00:00:01.000Z",
        source: "runtime",
        payload: {
          taskId: "task_1",
          status: "running",
          title: "Launch video"
        }
      }
    };

    expect(productionSignalFromProgress(progress)).toBeUndefined();
  });

  it("uses a provider percentage only when the provider supplied a finite value in range", () => {
    const suppliedProgress = {
      requestId: "req_1",
      event: {
        id: "evt_render",
        type: "tool.status_changed",
        timestamp: "2026-07-12T00:00:02.000Z",
        source: "tool",
        payload: {
          toolCallId: "render",
          toolName: "wan_video",
          status: "running",
          progressPercent: 42
        }
      }
    } as const;
    const invalidProgress = {
      ...suppliedProgress,
      event: {
        ...suppliedProgress.event,
        id: "evt_render_invalid",
        payload: {
          ...suppliedProgress.event.payload,
          progressPercent: 101
        }
      }
    } as const;

    expect(productionSignalFromProgress(suppliedProgress)).toEqual(
      expect.objectContaining({ providerProgressPercent: 42 })
    );
    expect(productionSignalFromProgress(invalidProgress)).not.toHaveProperty("providerProgressPercent");
  });

  it("uses real workflow nodes and outputs for the production record", () => {
    const artifact: WorkspaceArtifact = {
      id: "workflow_1",
      kind: "workflow",
      title: "Launch video",
      source: "assistant",
      workflow: {
        id: "wf_1",
        title: "Launch video",
        nodes: [
          { id: "brief", title: "Brief", kind: "analysis", status: "passed" },
          {
            id: "render",
            title: "Render",
            kind: "output",
            status: "running",
            metadata: {
              agent: "Video Agent",
              operationId: "wan.render",
              model: "wan2.2",
              connection: "dashscope"
            }
          }
        ],
        edges: [],
        attempts: [
          { stage: "render", status: "failed", attempt: 1 },
          { stage: "render", status: "running", attempt: 2 }
        ],
        artifacts: [
          {
            id: "hero",
            kind: "image",
            shotId: "render",
            url: "https://cdn.example.com/hero.png"
          }
        ]
      }
    };
    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact: artifact
    });

    expect(stages.map(stage => stage.title)).toEqual(["Brief", "Render"]);
    expect(stages[0].status).toBe("succeeded");
    expect(stages[1]).toEqual(
      expect.objectContaining({
        status: "running",
        attempts: 2,
        agentName: "Video Agent",
        operationId: "wan.render",
        modelId: "wan2.2",
        connectionName: "dashscope"
      })
    );
    expect(stages.flatMap(stage => stage.outputArtifactIds)).toContain("hero");
    expect(stages[1].outputArtifacts).toEqual([
      {
        id: "hero",
        title: "hero",
        kind: "image",
        url: "https://cdn.example.com/hero.png"
      }
    ]);
    expect(productionActionLabel(stages)).toBe("查看生产过程");
    expect(canInspectProduction("media", stages)).toBe(true);
    expect(canInspectProduction("image", stages)).toBe(false);
    expect(productionActionLabel(stages.map(stage => ({ ...stage, status: "succeeded" as const })))).toBe(
      "查看制作记录"
    );
  });

  it("derives terminal status from real attempts and workflow completion when node status is omitted", () => {
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_terminal",
      kind: "workflow",
      title: "Completed workflow",
      source: "tool",
      workflow: {
        id: "wf_terminal",
        title: "Completed workflow",
        nodes: [
          { id: "brief", title: "Brief", kind: "analysis" },
          { id: "delivery", title: "Delivery", kind: "output" }
        ],
        edges: [],
        attempts: [{ stage: "brief", status: "passed", attempt: 1 }],
        stopReason: "completed"
      }
    };

    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact
    });

    expect(stages.map(stage => stage.status)).toEqual(["succeeded", "succeeded"]);
    expect(productionActionLabel(stages)).toBe("查看制作记录");
  });

  it("lets a real higher passed attempt resolve a planned node", () => {
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_planned_attempt",
      kind: "workflow",
      title: "Planned attempt workflow",
      source: "tool",
      workflow: {
        id: "wf_planned_attempt",
        title: "Planned attempt workflow",
        nodes: [{ id: "render", title: "Render", kind: "output", status: "planned" }],
        edges: [],
        attempts: [
          { stage: "render", status: "failed", attempt: 1 },
          { stage: "render", status: "passed", attempt: 2 }
        ],
        stopReason: "completed"
      }
    };

    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact
    });

    expect(stages[0]).toEqual(expect.objectContaining({ status: "succeeded", attempts: 2 }));
  });

  it.each([
    ["completed", "succeeded"],
    ["succeeded", "succeeded"],
    ["success", "succeeded"],
    ["provider_failed", "failed"],
    ["quality_failed", "failed"],
    ["circuit_open", "failed"],
    ["max_attempts", "failed"],
    ["budget_exceeded", "failed"],
    ["failed", "failed"],
    ["render_error", "failed"],
    ["cancelled", "cancelled"],
    ["canceled", "cancelled"],
    ["drafted", "waiting"]
  ] as const)("normalizes workflow stop reason %s to %s for a planned node", (stopReason, expectedStatus) => {
    const workflowArtifact: WorkspaceArtifact = {
      id: `workflow_${stopReason}`,
      kind: "workflow",
      title: "Stop reason workflow",
      source: "tool",
      workflow: {
        id: `wf_${stopReason}`,
        title: "Stop reason workflow",
        nodes: [{ id: "render", title: "Render", kind: "output", status: "planned" }],
        edges: [],
        stopReason
      }
    };

    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact
    });

    expect(stages[0].status).toBe(expectedStatus);
  });

  it("selects the highest numbered attempt from an unordered array", () => {
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_unordered_attempts",
      kind: "workflow",
      title: "Unordered attempt workflow",
      source: "tool",
      workflow: {
        id: "wf_unordered_attempts",
        title: "Unordered attempt workflow",
        nodes: [{ id: "render", title: "Render", kind: "output" }],
        edges: [],
        attempts: [
          { stage: "render", status: "passed", attempt: 3 },
          { stage: "render", status: "failed", attempt: 1 },
          { stage: "render", status: "running", attempt: 2 }
        ],
        stopReason: "provider_failed"
      }
    };

    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact
    });

    expect(stages[0]).toEqual(expect.objectContaining({ status: "succeeded", attempts: 3 }));
  });

  it("uses stable input order when attempt numbers are tied or missing", () => {
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_stable_attempts",
      kind: "workflow",
      title: "Stable attempt workflow",
      source: "tool",
      workflow: {
        id: "wf_stable_attempts",
        title: "Stable attempt workflow",
        nodes: [
          { id: "tie", title: "Tied attempts", kind: "output" },
          { id: "missing", title: "Missing attempt numbers", kind: "output" }
        ],
        edges: [],
        attempts: [
          { stage: "tie", status: "failed", attempt: 2 },
          { stage: "tie", status: "passed", attempt: 2 },
          { stage: "missing", status: "failed" },
          { stage: "missing", status: "passed" }
        ],
        stopReason: "provider_failed"
      }
    };

    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact
    });

    expect(stages.map(stage => ({ status: stage.status, attempts: stage.attempts }))).toEqual([
      { status: "succeeded", attempts: 2 },
      { status: "succeeded", attempts: 0 }
    ]);
  });

  it("maps an explicit skipped node to the closest non-success terminal status", () => {
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_skipped",
      kind: "workflow",
      title: "Skipped workflow",
      source: "tool",
      workflow: {
        id: "wf_skipped",
        title: "Skipped workflow",
        nodes: [{ id: "optional_render", title: "Optional render", kind: "output", status: "skipped" }],
        edges: [],
        stopReason: "completed"
      }
    };

    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact
    });

    expect(stages[0].status).toBe("cancelled");
    expect(productionActionLabel(stages)).toBe("查看制作记录");
  });

  it("uses the latest real signal and creates no fallback stages without workflow nodes", () => {
    const plan = buildAgentPlan("create video", "media");
    const signals = [
      {
        id: "render",
        toolName: "wan_video",
        status: "queued" as const,
        at: "2026-07-12T00:00:00.000Z"
      },
      {
        id: "render",
        toolName: "wan_video",
        status: "running" as const,
        summary: "Rendering hero shot",
        at: "2026-07-12T00:00:01.000Z"
      }
    ];
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_2",
      kind: "workflow",
      title: "Signal workflow",
      source: "tool",
      workflow: {
        id: "wf_2",
        title: "Signal workflow",
        nodes: [{ id: "render", title: "Render", kind: "output", status: "planned" }],
        edges: []
      }
    };

    const workflowStages = buildProductionStages({ plan, signals, workflowArtifact });
    expect(workflowStages).toHaveLength(1);
    expect(workflowStages[0]).toEqual(
      expect.objectContaining({
        id: "render",
        status: "running",
        startedAt: "2026-07-12T00:00:01.000Z",
        events: [
          { at: "2026-07-12T00:00:00.000Z", summary: "wan_video: queued" },
          { at: "2026-07-12T00:00:01.000Z", summary: "Rendering hero shot" }
        ]
      })
    );

    const signalStages = buildProductionStages({ plan, signals: signals.slice(1) });
    expect(signalStages.map(stage => stage.id)).toEqual(["render"]);
    expect(signalStages[0].status).toBe("running");
  });

  it("retains unmatched signal groups after workflow nodes in first-event order", () => {
    const plan = buildAgentPlan("create video", "media");
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_with_runtime_signals",
      kind: "workflow",
      title: "Workflow with runtime signals",
      source: "tool",
      workflow: {
        id: "wf_with_runtime_signals",
        title: "Workflow with runtime signals",
        nodes: [
          { id: "brief", title: "Brief", kind: "analysis", status: "passed" },
          { id: "render", title: "Render", kind: "output", status: "planned" }
        ],
        edges: [{ from: "brief", to: "render" }]
      }
    };
    const signals = [
      {
        id: "delivery",
        toolName: "publish_asset",
        status: "queued" as const,
        summary: "Delivery queued",
        at: "2026-07-12T00:00:03.000Z"
      },
      {
        id: "render",
        toolName: "wan_video",
        status: "running" as const,
        summary: "Rendering workflow node",
        at: "2026-07-12T00:00:02.000Z"
      },
      {
        id: "quality_check",
        toolName: "vision_review",
        status: "running" as const,
        summary: "Reviewing frames",
        at: "2026-07-12T00:00:01.000Z"
      },
      {
        id: "quality_check",
        toolName: "vision_review",
        status: "succeeded" as const,
        summary: "Frames approved",
        at: "2026-07-12T00:00:04.000Z"
      }
    ];

    const stages = buildProductionStages({ plan, signals, workflowArtifact });

    expect(stages.map(stage => stage.id)).toEqual(["brief", "render", "quality_check", "delivery"]);
    expect(stages[1]).toEqual(
      expect.objectContaining({
        status: "running",
        events: [{ at: "2026-07-12T00:00:02.000Z", summary: "Rendering workflow node" }]
      })
    );
    expect(stages[2]).toEqual(
      expect.objectContaining({
        title: "Frames approved",
        agentName: "vision_review",
        status: "succeeded",
        startedAt: "2026-07-12T00:00:01.000Z",
        finishedAt: "2026-07-12T00:00:04.000Z",
        events: [
          { at: "2026-07-12T00:00:01.000Z", summary: "Reviewing frames" },
          { at: "2026-07-12T00:00:04.000Z", summary: "Frames approved" }
        ]
      })
    );
  });

  it("groups queued, running, and completed signals into one chronological stage", () => {
    const plan = buildAgentPlan("create video", "media");
    const signals = [
      {
        id: "render",
        toolName: "wan_video",
        status: "running" as const,
        summary: "Rendering",
        at: "2026-07-12T00:00:01.000Z"
      },
      {
        id: "render",
        toolName: "wan_video",
        status: "queued" as const,
        summary: "Queued",
        at: "2026-07-12T00:00:00.000Z"
      },
      {
        id: "render",
        toolName: "wan_video",
        status: "succeeded" as const,
        summary: "Completed",
        at: "2026-07-12T00:00:02.000Z"
      }
    ];

    const stages = buildProductionStages({ plan, signals });

    expect(stages).toHaveLength(1);
    expect(stages[0]).toEqual(
      expect.objectContaining({
        id: "render",
        status: "succeeded",
        startedAt: "2026-07-12T00:00:01.000Z",
        finishedAt: "2026-07-12T00:00:02.000Z",
        events: [
          { at: "2026-07-12T00:00:00.000Z", summary: "Queued" },
          { at: "2026-07-12T00:00:01.000Z", summary: "Rendering" },
          { at: "2026-07-12T00:00:02.000Z", summary: "Completed" }
        ]
      })
    );
  });

  it("appends distinct production events chronologically and deduplicates only exact identities", () => {
    const queued = {
      id: "render",
      toolName: "wan_video",
      status: "queued" as const,
      at: "2026-07-12T00:00:00.000Z"
    };
    const running = {
      id: "render",
      toolName: "wan_video",
      status: "running" as const,
      at: "2026-07-12T00:00:01.000Z"
    };

    const withRunning = appendProductionSignal([], running);
    const ordered = appendProductionSignal(withRunning, queued);
    const deduplicated = appendProductionSignal(ordered, { ...queued });
    const distinctSummary = appendProductionSignal(deduplicated, { ...queued, summary: "Queued by provider" });

    expect(deduplicated).toEqual([queued, running]);
    expect(distinctSummary).toEqual([queued, { ...queued, summary: "Queued by provider" }, running]);
  });

  it("retains same-millisecond status transitions and lets the latest emitted signal win", () => {
    const at = "2026-07-12T00:00:03.000Z";
    const running = {
      id: "render",
      toolName: "wan_video",
      status: "running" as const,
      summary: "Rendering",
      at
    };
    const succeeded = {
      id: "render",
      toolName: "wan_video",
      status: "succeeded" as const,
      summary: "Completed",
      at
    };

    const history = appendProductionSignal(appendProductionSignal([], running), succeeded);
    const stages = buildProductionStages({
      plan: buildAgentPlan("create video", "media"),
      signals: history
    });

    expect(history).toEqual([running, succeeded]);
    expect(stages).toHaveLength(1);
    expect(stages[0]).toEqual(
      expect.objectContaining({
        status: "succeeded",
        startedAt: at,
        finishedAt: at,
        events: [
          { at, summary: "Rendering" },
          { at, summary: "Completed" }
        ]
      })
    );
  });

  it("preserves scoped outputs on their stage and unscoped outputs at workflow level", () => {
    const workflowArtifact: WorkspaceArtifact = {
      id: "workflow_outputs",
      kind: "workflow",
      title: "Output workflow",
      source: "tool",
      workflow: {
        id: "wf_outputs",
        title: "Output workflow",
        nodes: [{ id: "render", title: "Render", kind: "output", status: "passed" }],
        edges: [],
        artifacts: [
          {
            id: "hero",
            kind: "image",
            shotId: "render",
            url: "https://cdn.example.com/hero.png"
          },
          {
            id: "final-video",
            kind: "video",
            url: "https://cdn.example.com/final.mp4"
          }
        ]
      }
    };

    const record = buildProductionRecord({
      plan: buildAgentPlan("create video", "media"),
      signals: [],
      workflowArtifact
    });

    expect(record.stages).toHaveLength(1);
    expect(record.stages[0].outputArtifacts).toEqual([
      {
        id: "hero",
        title: "hero",
        kind: "image",
        url: "https://cdn.example.com/hero.png"
      }
    ]);
    expect(record.workflowOutputs).toEqual([
      {
        id: "final-video",
        title: "final-video",
        kind: "video",
        url: "https://cdn.example.com/final.mp4"
      }
    ]);
    expect(record.stages.flatMap(stage => stage.outputArtifactIds)).not.toContain("final-video");
  });
});
