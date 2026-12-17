import { describe, expect, it } from "vitest";
import { createJarvisRuntime } from "../createRuntime";
import { createAgentRuntimeLoop, type AgentLoopPlan } from "../agentLoop";

function plan(toolName: string): AgentLoopPlan {
  return {
    intent: "research_task",
    title: "Search current AI news",
    requiredCapabilities: ["research"],
    complexity: "medium",
    steps: [
      {
        id: "search",
        agentId: "research_agent",
        toolName,
        input: {
          query: "today AI news"
        }
      }
    ],
    verification: {
      agentId: "verifier_agent",
      requiredCapabilities: ["verify"]
    }
  };
}

describe("agent runtime loop", () => {
  it("lets the root controller add a follow-up step after observing a tool result", async () => {
    const runtime = createJarvisRuntime();
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => plan("web.search"),
      tools: {
        "web.search": async () => ({
          ok: true,
          summary: "Found source material",
          output: { sources: ["https://example.com/source"] }
        }),
        ask_model: async ({ observations }) => ({
          ok: true,
          summary: `Synthesized from ${observations.length} observation(s).`
        })
      },
      controller: async ({ lastObservation }) =>
        lastObservation.stepId === "search"
          ? {
              action: "continue",
              step: {
                id: "synthesize",
                agentId: "root_agent",
                requiredCapabilities: ["chat"],
                toolName: "ask_model",
                input: { instruction: "Summarize the observed source material." }
              }
            }
          : { action: "proceed" },
      responder: async ({ observations }) => `answer after ${observations.length} observation(s).`
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(result.status).toBe("completed");
    expect(result.finalAnswer).toBe("answer after 2 observation(s).");
    expect(result.observations.map(observation => observation.stepId)).toEqual(["search", "synthesize"]);
    expect(runtime.agentContext.readForAgent("verifier_agent", result.taskId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tool_result",
          fromAgentId: "root_agent",
          payload: expect.objectContaining({
            stepId: "synthesize",
            toolName: "ask_model",
            ok: true
          })
        })
      ])
    );
  });

  it("lets the root controller finish early before queued plan steps run", async () => {
    const runtime = createJarvisRuntime();
    let secondStepRan = false;
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => ({
        ...plan("web.search"),
        steps: [
          {
            id: "search",
            agentId: "research_agent",
            toolName: "web.search",
            input: { query: "today AI news" }
          },
          {
            id: "extra",
            agentId: "root_agent",
            toolName: "ask_model",
            input: { instruction: "This should not run." }
          }
        ]
      }),
      tools: {
        "web.search": async () => ({
          ok: true,
          summary: "Search was enough"
        }),
        ask_model: async () => {
          secondStepRan = true;
          return {
            ok: true,
            summary: "Unexpected extra step"
          };
        }
      },
      controller: async ({ lastObservation }) =>
        lastObservation.stepId === "search" ? { action: "finish", summary: "Enough evidence." } : { action: "proceed" },
      responder: async ({ observations }) => `stopped with ${observations.length} observation(s).`
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(secondStepRan).toBe(false);
    expect(result.status).toBe("completed");
    expect(result.finalAnswer).toBe("stopped with 1 observation(s).");
    expect(result.observations.map(observation => observation.stepId)).toEqual(["search"]);
  });

  it("lets the root controller retry after a failed observation", async () => {
    const runtime = createJarvisRuntime({
      scheduler: {
        agents: [
          {
            id: "research_agent",
            role: "research",
            capabilities: ["research"]
          },
          {
            id: "root_agent",
            role: "root",
            capabilities: ["chat", "research", "synthesis"]
          }
        ],
        maxAttempts: 1
      }
    });
    let attempts = 0;
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => plan("web.search"),
      tools: {
        "web.search": async () => {
          attempts += 1;
          return attempts === 1
            ? {
                ok: false,
                summary: "Transient provider error",
                error: "provider_error",
                retryable: false
              }
            : {
                ok: true,
                summary: "Search succeeded on controller retry"
              };
        }
      },
      controller: async ({ lastObservation }) =>
        !lastObservation.ok && attempts === 1 ? { action: "retry", summary: "Try once more." } : { action: "proceed" },
      responder: async ({ observations }) => observations.at(-1)?.summary ?? ""
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(attempts).toBe(2);
    expect(result.status).toBe("completed");
    expect(result.finalAnswer).toBe("Search succeeded on controller retry");
    expect(result.observations.map(observation => observation.ok)).toEqual([false, true]);
  });

  it("lets the root controller request permission and pause the task", async () => {
    const runtime = createJarvisRuntime();
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => plan("web.search"),
      tools: {
        "web.search": async () => ({
          ok: true,
          summary: "Need operator approval before writing files."
        })
      },
      controller: async () => ({
        action: "request_permission",
        agentId: "code_agent",
        capability: "shell.run",
        risk: "medium",
        summary: "Approve generating files in the workspace.",
        resource: "C:/repo"
      }),
      responder: async ({ observations }) => observations.at(-1)?.summary ?? ""
    });

    const result = await loop.run({
      message: "write generated files",
      createdBy: "operator"
    });

    expect(result.status).toBe("waiting_for_approval");
    expect(runtime.taskMachine.get(result.taskId)).toMatchObject({
      status: "waiting_permission",
      waitingReason: "Approve generating files in the workspace."
    });
    expect(runtime.permissionCenter.pending()).toEqual([
      expect.objectContaining({
        taskId: result.taskId,
        agentId: "code_agent",
        action: "shell.run",
        risk: "medium",
        summary: "Approve generating files in the workspace.",
        resource: "C:/repo"
      })
    ]);
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "task.status_changed",
          payload: expect.objectContaining({
            status: "waiting_for_approval",
            summary: "Approve generating files in the workspace."
          })
        })
      ])
    );
  });

  it("plans, executes tools, records observations, and verifies the final answer", async () => {
    const runtime = createJarvisRuntime({
      scheduler: {
        agents: [
          {
            id: "research_agent",
            role: "research",
            capabilities: ["research"],
            fallbackRole: "root"
          },
          {
            id: "verifier_agent",
            role: "verifier",
            capabilities: ["verify"]
          },
          {
            id: "root_agent",
            role: "root",
            capabilities: ["chat", "research", "verify", "synthesis"]
          }
        ]
      }
    });
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => plan("web.search"),
      tools: {
        "web.search": async ({ input }) => ({
          ok: true,
          summary: `Found sources for ${(input as { query: string }).query}`,
          output: {
            sources: ["https://example.com/ai-news"]
          }
        })
      },
      responder: async ({ observations }) => `Verified answer with ${observations.length} observation(s).`
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(result.status).toBe("completed");
    expect(result.finalAnswer).toBe("Verified answer with 1 observation(s).");
    expect(runtime.taskMachine.get(result.taskId)).toMatchObject({
      status: "completed",
      result: {
        finalAnswer: "Verified answer with 1 observation(s)."
      }
    });
    expect(runtime.agentContext.readForAgent("verifier_agent", result.taskId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tool_result",
          fromAgentId: "research_agent",
          payload: expect.objectContaining({
            toolName: "web.search",
            ok: true
          })
        })
      ])
    );
    expect(result.events.map(event => event.type)).toEqual(
      expect.arrayContaining(["task.status_changed", "agent.status_changed", "tool.status_changed"])
    );
  });

  it("does not fail the agent loop when a progress listener throws", async () => {
    const runtime = createJarvisRuntime();
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => plan("web.search"),
      tools: {
        "web.search": async () => ({
          ok: true,
          summary: "Found source material"
        })
      },
      onEvent: () => {
        throw new Error("progress stream closed");
      },
      responder: async ({ observations }) => `answer after ${observations.length} observation(s).`
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(result.status).toBe("completed");
    expect(result.finalAnswer).toBe("answer after 1 observation(s).");
    expect(result.events.length).toBeGreaterThan(0);
  });

  it("turns tool failures into context evidence and a failed task", async () => {
    const runtime = createJarvisRuntime();
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => plan("web.search"),
      tools: {
        "web.search": async () => ({
          ok: false,
          summary: "Search provider unavailable",
          error: "provider_unavailable",
          retryable: false
        })
      },
      responder: async ({ observations }) => `Cannot answer reliably: ${observations[0]?.summary}`
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(result.status).toBe("failed");
    expect(result.finalAnswer).toContain("Cannot answer reliably");
    expect(runtime.taskMachine.get(result.taskId)).toMatchObject({
      status: "failed",
      error: "Search provider unavailable"
    });
    expect(runtime.agentContext.readForAgent("verifier_agent", result.taskId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "error",
          payload: expect.objectContaining({
            toolName: "web.search",
            error: "provider_unavailable"
          })
        })
      ])
    );
  });

  it("runs secured tool steps only after token and sandbox checks pass", async () => {
    const runtime = createJarvisRuntime();
    const sandbox = runtime.agentSecurity.createSandboxSession({
      agentId: "code_agent",
      cwd: "C:/repo",
      mode: "workspace-write",
      allowedTools: ["file.write"],
      allowedPaths: ["C:/repo"],
      network: false
    });
    const token = runtime.agentSecurity.issueCapabilityToken({
      permissionRequestId: "perm_1",
      agentId: "code_agent",
      toolCallId: "write_1",
      capability: "file.write",
      allowedPaths: ["C:/repo/output.txt"],
      ttlMs: 60_000,
      oneShot: true
    });
    let executed = false;
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => ({
        intent: "code_task",
        title: "Write local file",
        requiredCapabilities: ["code"],
        steps: [
          {
            id: "write_1",
            agentId: "code_agent",
            toolName: "file.write",
            input: { path: "C:/repo/output.txt", content: "ok" },
            security: {
              capabilityTokenId: token.id,
              capability: "file.write",
              path: "C:/repo/output.txt",
              sandboxId: sandbox.id
            }
          }
        ]
      }),
      tools: {
        "file.write": async () => {
          executed = true;
          return { ok: true, summary: "File written" };
        }
      },
      responder: async ({ observations }) => observations[0]?.summary ?? ""
    });

    const result = await loop.run({ message: "write file", createdBy: "operator" });

    expect(executed).toBe(true);
    expect(result.status).toBe("completed");
    expect(result.observations[0]).toMatchObject({
      ok: true,
      summary: "File written"
    });
  });

  it("blocks secured tool steps before handler execution when sandbox path checks fail", async () => {
    const runtime = createJarvisRuntime();
    const sandbox = runtime.agentSecurity.createSandboxSession({
      agentId: "code_agent",
      cwd: "C:/repo",
      mode: "workspace-write",
      allowedTools: ["file.write"],
      allowedPaths: ["C:/repo"],
      network: false
    });
    const token = runtime.agentSecurity.issueCapabilityToken({
      permissionRequestId: "perm_1",
      agentId: "code_agent",
      toolCallId: "write_1",
      capability: "file.write",
      allowedPaths: ["C:/outside/output.txt"],
      ttlMs: 60_000,
      oneShot: true
    });
    let executed = false;
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => ({
        intent: "code_task",
        title: "Write outside workspace",
        requiredCapabilities: ["code"],
        steps: [
          {
            id: "write_1",
            agentId: "code_agent",
            toolName: "file.write",
            input: { path: "C:/outside/output.txt", content: "blocked" },
            security: {
              capabilityTokenId: token.id,
              capability: "file.write",
              path: "C:/outside/output.txt",
              sandboxId: sandbox.id
            }
          }
        ]
      }),
      tools: {
        "file.write": async () => {
          executed = true;
          return { ok: true, summary: "File written" };
        }
      },
      responder: async ({ observations }) => observations[0]?.summary ?? ""
    });

    const result = await loop.run({ message: "write outside", createdBy: "operator" });

    expect(executed).toBe(false);
    expect(result.status).toBe("failed");
    expect(result.observations[0]).toMatchObject({
      ok: false,
      error: "path_not_allowed"
    });
    expect(
      runtime.agentSecurity.authorizeToolCall({
        tokenId: token.id,
        agentId: "code_agent",
        toolCallId: "write_1",
        capability: "file.write",
        path: "C:/outside/output.txt"
      })
    ).toMatchObject({ ok: true });
  });

  it("retries retryable tool failures through the scheduler before completing the step", async () => {
    const runtime = createJarvisRuntime({
      scheduler: {
        agents: [
          {
            id: "research_agent",
            role: "research",
            capabilities: ["research"],
            fallbackRole: "root"
          },
          {
            id: "root_agent",
            role: "root",
            capabilities: ["chat", "research", "synthesis"]
          }
        ],
        maxAttempts: 2
      }
    });
    let attempts = 0;
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => plan("web.search"),
      tools: {
        "web.search": async () => {
          attempts += 1;
          if (attempts === 1) {
            return {
              ok: false,
              summary: "Search timed out",
              error: "timeout",
              retryable: true
            };
          }

          return {
            ok: true,
            summary: "Search recovered",
            output: { sources: ["https://example.com/recovered"] }
          };
        }
      },
      responder: async ({ observations }) => `observations=${observations.length}`,
      sleep: async () => undefined
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(attempts).toBe(2);
    expect(result.status).toBe("completed");
    expect(result.observations).toHaveLength(2);
    expect(result.observations.map(observation => observation.ok)).toEqual([false, true]);
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            status: "retrying",
            stepId: "search",
            agentId: "research_agent",
            attempt: 2
          })
        })
      ])
    );
  });

  it("degrades a dynamic step to a fallback agent when the primary circuit opens", async () => {
    const runtime = createJarvisRuntime({
      scheduler: {
        agents: [
          {
            id: "research_agent",
            role: "research",
            capabilities: ["research"],
            fallbackRole: "root",
            priority: 20
          },
          {
            id: "root_agent",
            role: "root",
            capabilities: ["chat", "research", "synthesis"],
            priority: 1
          }
        ],
        maxAttempts: 1,
        circuitFailureThreshold: 1
      }
    });
    const calledAgents: string[] = [];
    const loop = createAgentRuntimeLoop({
      runtime,
      planner: async () => ({
        intent: "research_task",
        title: "Search current AI news",
        requiredCapabilities: ["research"],
        complexity: "light",
        steps: [
          {
            id: "search",
            agentId: "research_agent",
            requiredCapabilities: ["research"],
            toolName: "web.search",
            input: {
              query: "today AI news"
            }
          }
        ]
      }),
      tools: {
        "web.search": async ({ step }) => {
          calledAgents.push(step.agentId);
          if (step.agentId === "research_agent") {
            return {
              ok: false,
              summary: "Research provider circuit opened",
              error: "provider_unavailable",
              retryable: true
            };
          }

          return {
            ok: true,
            summary: "Fallback root agent searched successfully"
          };
        }
      },
      responder: async ({ observations }) => observations.at(-1)?.summary ?? "",
      sleep: async () => undefined
    });

    const result = await loop.run({
      message: "today AI news",
      createdBy: "operator"
    });

    expect(calledAgents).toEqual(["research_agent", "root_agent"]);
    expect(result.status).toBe("completed");
    expect(runtime.scheduler.agentHealth("research_agent")?.circuit).toBe("open");
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            status: "circuit_open",
            agentId: "research_agent"
          })
        }),
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            status: "degraded",
            stepId: "search",
            agentId: "root_agent",
            degradedFrom: "research_agent"
          })
        })
      ])
    );
  });
});
