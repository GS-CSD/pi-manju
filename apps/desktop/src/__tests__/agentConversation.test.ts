import { describe, expect, it, vi } from "vitest";
import { createJarvisRuntime } from "@jarvis/runtime";
import { askWithAgentLoop } from "../agent/core/agentConversation";
import type { AskAiRequest, AskAiResponse } from "../llm";
import type { TerminalCommandRequest, TerminalCommandResult } from "../terminalRunner";

describe("askWithAgentLoop", () => {
  it("lets ordinary Q&A use the main model directly", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: `full answer: ${request.message}`,
      configured: true,
      model: "gpt-test"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "Explain why the sky is blue in detail",
        locale: "en"
      },
      {
        askModel
      }
    );

    expect(askModel).toHaveBeenCalledTimes(1);
    expect(response).toMatchObject({
      text: expect.stringContaining("full answer"),
      configured: true
    });
    expect(runtime.history()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            stepId: "ask_model",
            agentId: "root_agent"
          })
        })
      ])
    );
  });

  it("does not run external tools for ordinary Q&A just because tools are configured", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "should not search"
    }));
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: `direct: ${request.message}`,
      configured: true,
      model: "gpt-test"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "Explain dependency injection",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(searchWeb).not.toHaveBeenCalled();
    expect(askModel).toHaveBeenCalledTimes(1);
    expect(response.text).toBe("direct: Explain dependency injection");
  });

  it("wraps model answers in the shared agent runtime loop", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (_request: AskAiRequest): Promise<AskAiResponse> => ({
      text: "real model answer",
      configured: true,
      model: "gpt-test",
      toolResults: [{ label: "Search", content: "Source: https://example.com" }]
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "today AI news",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-test"
        }
      },
      {
        askModel
      }
    );

    expect(response).toMatchObject({
      text: "real model answer",
      configured: true,
      model: "gpt-test"
    });
    expect(askModel).toHaveBeenCalledTimes(1);
    const task = runtime.taskMachine.list()[0];
    expect(task).toMatchObject({
      status: "completed",
      intent: "agent_conversation_task"
    });
    expect(runtime.agentContext.readForAgent("verifier_agent", task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tool_result",
          payload: expect.objectContaining({
            toolName: "ask_model",
            ok: true
          })
        })
      ])
    );
  });

  it("keeps current-information research deterministic", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found dynamic sources",
      results: [
        {
          title: "Dynamic Planning",
          url: "https://example.com/dynamic"
        }
      ]
    }));
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: `final: ${request.message}`,
      configured: true,
      model: "gpt-test"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "search current agent scheduling patterns",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(searchWeb).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "search current agent scheduling patterns"
      })
    );
    expect(askModel).toHaveBeenCalledTimes(1);
    expect(response.text).toContain("Dynamic Planning");
    expect(runtime.history()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            stepId: "web_search",
            agentId: "research_agent"
          })
        })
      ])
    );
  });

  it("uses the original user request for research search and answer inputs", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found release notes",
      results: [
        {
          title: "TypeScript Release",
          url: "https://example.com/typescript"
        }
      ]
    }));
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: request.message,
      configured: true,
      model: "gpt-test"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest TypeScript release notes",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(searchWeb).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "latest TypeScript release notes"
      })
    );
    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("latest TypeScript release notes")
      })
    );
    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("TypeScript Release")
      })
    );
    expect(response.text).toContain("latest TypeScript release notes");
    expect(response.text).toContain("TypeScript Release");
  });

  it("runs desktop actions from the dispatcher", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (): Promise<AskAiResponse> => ({
      text: "should not be used",
      configured: true
    }));
    const executeDesktop = vi.fn(async () => ({
      ok: true,
      status: "completed" as const,
      action: "open_app" as const,
      target: "code",
      message: "Desktop action completed."
    }));
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "should not search"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "open VS Code",
        locale: "en"
      },
      {
        askModel,
        executeDesktop,
        searchWeb
      }
    );

    expect(executeDesktop).toHaveBeenCalledWith("open VS Code");
    expect(searchWeb).not.toHaveBeenCalled();
    expect(askModel).not.toHaveBeenCalled();
    expect(response.text).toContain("Desktop action completed");
  });

  it("uses the dispatcher terminal command", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (): Promise<AskAiResponse> => ({
      text: "should not be used",
      configured: true
    }));
    const runTerminal = vi.fn(async (request: TerminalCommandRequest): Promise<TerminalCommandResult> => ({
      ok: true,
      command: request.command,
      cwd: "C:\\repo",
      exitCode: 0,
      stdout: request.command,
      stderr: "",
      durationMs: 42
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "run pnpm test",
        locale: "en"
      },
      {
        askModel,
        runTerminal
      }
    );

    expect(runTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "pnpm test"
      })
    );
    expect(response.text).toContain("pnpm test");
  });

  it("uses a Codex-style observe-then-answer path for current-information questions", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found one source",
      results: [
        {
          title: "Fresh source",
          url: "https://example.com/fresh"
        }
      ]
    }));
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: `synthesized: ${request.message}`,
      configured: true,
      model: "gpt-test"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest TypeScript release notes",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(searchWeb).toHaveBeenCalledTimes(1);
    expect(askModel).toHaveBeenCalledTimes(1);
    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("Fresh source")
      })
    );
    expect(response.text).toContain("Fresh source");
    expect(runtime.history()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            stepId: "web_search",
            agentId: "research_agent"
          })
        }),
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            stepId: "ask_model",
            agentId: "root_agent"
          })
        })
      ])
    );
  });

  it("keeps deterministic research on the fixed dispatch path", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: `answered with context: ${request.message}`,
      configured: true,
      model: "gpt-test"
    }));
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found release notes through fixed research dispatch",
      results: [
        {
          title: "Planner-free Search Result",
          url: "https://example.com/fixed-dispatch"
        }
      ]
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest TypeScript release notes",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(searchWeb).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "latest TypeScript release notes"
      })
    );
    expect(askModel).toHaveBeenCalledTimes(1);
    expect(response.text).toContain("Planner-free Search Result");
  });

  it("runs web search before asking the model for current-information questions", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found 2 current sources",
      results: [
        {
          title: "AI News One",
          url: "https://example.com/one",
          snippet: "Source one summary"
        }
      ]
    }));
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: `answer with context: ${request.message}`,
      configured: true,
      model: "gpt-test"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest AI news today",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(response.text).toContain("answer with context");
    expect(searchWeb).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "latest AI news today"
      })
    );
    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("AI News One")
      })
    );
    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("Agent observations:")
      })
    );
    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("Observation 1: web_search")
      })
    );
    const task = runtime.taskMachine.list()[0];
    expect(task).toMatchObject({
      status: "completed",
      result: {
        finalAnswer: expect.stringContaining("answer with context")
      }
    });
    expect(runtime.agentContext.readForAgent("verifier_agent", task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tool_result",
          payload: expect.objectContaining({
            toolName: "web_search",
            ok: true
          })
        }),
        expect.objectContaining({
          kind: "tool_result",
          payload: expect.objectContaining({
            toolName: "ask_model",
            ok: true
          })
        })
      ])
    );
  });

  it("allows research answers to execute a strict model-requested web search before finalizing", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async input => ({
      ok: true,
      summary: input.query === "second pass query" ? "Found follow-up sources" : "Found initial sources",
      results: [
        {
          title: input.query === "second pass query" ? "Follow-up Source" : "Initial Source",
          url: input.query === "second pass query" ? "https://example.com/follow-up" : "https://example.com/initial"
        }
      ]
    }));
    let modelCalls = 0;
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => {
      modelCalls += 1;
      return modelCalls === 1
        ? {
            text: 'JARVIS_TOOL_CALL:{"toolName":"web_search","input":{"query":"second pass query"}}',
            configured: true,
            model: "gpt-test"
          }
        : {
            text: `final: ${request.message}`,
            configured: true,
            model: "gpt-test"
          };
    });

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest dependency injection news",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(searchWeb).toHaveBeenCalledTimes(2);
    expect(searchWeb).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        query: "latest dependency injection news"
      })
    );
    expect(searchWeb).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        query: "second pass query"
      })
    );
    expect(askModel).toHaveBeenCalledTimes(2);
    expect(askModel.mock.calls[1]?.[0].message).toContain("Follow-up Source");
    expect(response.text).toContain("Follow-up Source");
    expect(response.text).not.toContain("JARVIS_TOOL_CALL");
  });

  it("records model-requested web search as runtime-visible tool context", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async input => ({
      ok: true,
      summary: input.query === "controlled trace query" ? "Controlled trace source" : "Initial trace source",
      results: [
        {
          title: input.query === "controlled trace query" ? "Controlled Trace" : "Initial Trace",
          url: "https://example.com/trace"
        }
      ]
    }));
    let modelCalls = 0;
    const askModel = vi.fn(async (_request: AskAiRequest): Promise<AskAiResponse> => {
      modelCalls += 1;
      return modelCalls === 1
        ? {
            text: 'JARVIS_TOOL_CALL:{"toolName":"web_search","input":{"query":"controlled trace query"}}',
            configured: true,
            model: "gpt-test"
          }
        : {
            text: "final trace answer",
            configured: true,
            model: "gpt-test"
          };
    });

    await askWithAgentLoop(
      runtime,
      {
        message: "latest traceable scheduling news",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    const task = runtime.taskMachine.list()[0];
    expect(runtime.agentContext.readForAgent("verifier_agent", task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tool_result",
          fromAgentId: "research_agent",
          payload: expect.objectContaining({
            stepId: "ask_model:controlled_tool:web_search:1",
            toolName: "web_search",
            ok: true,
            summary: "Controlled trace source"
          })
        })
      ])
    );
    expect(runtime.history()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool.status_changed",
          payload: expect.objectContaining({
            toolCallId: "ask_model:controlled_tool:web_search:1",
            toolName: "web_search",
            status: "completed"
          })
        })
      ])
    );
  });

  it("blocks model-requested tools outside the dispatch allowlist", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found safe research context",
      results: [
        {
          title: "Safe Research Source",
          url: "https://example.com/safe"
        }
      ]
    }));
    const runTerminal = vi.fn(async (): Promise<TerminalCommandResult> => ({
      ok: true,
      command: "echo should-not-run",
      cwd: "C:\\repo",
      exitCode: 0,
      stdout: "should not run",
      stderr: "",
      durationMs: 1
    }));
    let modelCalls = 0;
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => {
      modelCalls += 1;
      return modelCalls === 1
        ? {
            text: 'JARVIS_TOOL_CALL:{"toolName":"terminal.run","input":{"command":"echo should-not-run"}}',
            configured: true,
            model: "gpt-test"
          }
        : {
            text: `final after block: ${request.message}`,
            configured: true,
            model: "gpt-test"
          };
    });

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest dependency injection news",
        locale: "en"
      },
      {
        askModel,
        searchWeb,
        runTerminal
      }
    );

    expect(runTerminal).not.toHaveBeenCalled();
    expect(searchWeb).toHaveBeenCalledTimes(1);
    expect(askModel).toHaveBeenCalledTimes(2);
    expect(askModel.mock.calls[1]?.[0].message).toContain("model tool request was blocked");
    expect(response.text).toContain("final after block");
  });

  it("does not expose model tool control lines when the controlled loop limit is reached", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found loop source",
      results: [
        {
          title: "Loop Source",
          url: "https://example.com/loop"
        }
      ]
    }));
    const askModel = vi.fn(async (): Promise<AskAiResponse> => ({
      text: 'JARVIS_TOOL_CALL:{"toolName":"web_search","input":{"query":"keep searching"}}',
      configured: true,
      model: "gpt-test"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest dependency injection news",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(searchWeb).toHaveBeenCalledTimes(3);
    expect(askModel).toHaveBeenCalledTimes(3);
    expect(response.text).not.toContain("JARVIS_TOOL_CALL");
    expect(response).toMatchObject({
      configured: false,
      error: "model_tool_call_limit"
    });
  });

  it("degrades current-information search to the root agent when the research circuit is open", async () => {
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
          },
          {
            id: "verifier_agent",
            role: "verifier",
            capabilities: ["verify"]
          }
        ],
        maxAttempts: 1,
        circuitFailureThreshold: 1
      }
    });
    runtime.scheduler.recordResult({
      taskId: "seed",
      agentId: "research_agent",
      ok: false,
      retryable: true,
      error: "provider_unavailable"
    });
    const searchWeb = vi.fn(async () => ({
      ok: true,
      summary: "Found sources through fallback",
      results: [
        {
          title: "Fallback Search",
          url: "https://example.com/fallback"
        }
      ]
    }));
    const askModel = vi.fn(async (request: AskAiRequest): Promise<AskAiResponse> => ({
      text: request.message,
      configured: true,
      model: "gpt-test"
    }));

    await askWithAgentLoop(
      runtime,
      {
        message: "latest AI news today",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    const task = runtime.taskMachine.list()[0];
    expect(runtime.agentContext.readForAgent("verifier_agent", task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromAgentId: "root_agent",
          payload: expect.objectContaining({
            toolName: "web_search",
            ok: true
          })
        })
      ])
    );
    expect(runtime.history()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            status: "degraded",
            agentId: "root_agent",
            degradedFrom: "research_agent"
          })
        })
      ])
    );
  });

  it("fails the agent task when the model bridge returns an error", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (): Promise<AskAiResponse> => ({
      text: "provider failed",
      configured: true,
      error: "provider_error"
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "hello",
        locale: "en"
      },
      {
        askModel
      }
    );

    expect(response).toMatchObject({
      text: "provider failed",
      error: "provider_error"
    });
    expect(runtime.taskMachine.list()[0]).toMatchObject({
      status: "failed",
      error: "provider failed"
    });
  });

  it("does not ask the model when required web search fails permanently", async () => {
    const runtime = createJarvisRuntime();
    const searchWeb = vi.fn(async () => ({
      ok: false,
      summary: "Search provider unavailable",
      error: "search_provider_error",
      retryable: false
    }));
    const askModel = vi.fn(async (): Promise<AskAiResponse> => ({
      text: "should not be used",
      configured: true
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "latest AI news today",
        locale: "en"
      },
      {
        askModel,
        searchWeb
      }
    );

    expect(askModel).not.toHaveBeenCalled();
    expect(response).toMatchObject({
      text: expect.stringContaining("Search provider unavailable"),
      configured: false,
      error: "search_provider_error"
    });
    expect(runtime.taskMachine.list()[0]).toMatchObject({
      status: "failed",
      error: "Search provider unavailable"
    });
  });

  it("routes desktop actions through the desktop tool instead of asking the model", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (): Promise<AskAiResponse> => ({
      text: "should not be used",
      configured: true
    }));
    const executeDesktop = vi.fn(async () => ({
      ok: true,
      status: "completed" as const,
      action: "open_app" as const,
      target: "code",
      message: "Desktop action completed."
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "open VS Code",
        locale: "en"
      },
      {
        askModel,
        executeDesktop
      }
    );

    expect(askModel).not.toHaveBeenCalled();
    expect(executeDesktop).toHaveBeenCalledWith("open VS Code");
    expect(response).toMatchObject({
      text: expect.stringContaining("Desktop action completed"),
      configured: true
    });
    expect(runtime.agentContext.readForAgent("verifier_agent", runtime.taskMachine.list()[0].id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({
            toolName: "desktop.execute",
            ok: true
          })
        })
      ])
    );
  });

  it("routes safe terminal commands through terminal.run instead of desktop.execute", async () => {
    const runtime = createJarvisRuntime();
    const askModel = vi.fn(async (): Promise<AskAiResponse> => ({
      text: "should not be used",
      configured: true
    }));
    const executeDesktop = vi.fn(async () => ({
      ok: false,
      status: "failed" as const,
      action: "unsupported" as const,
      message: "should not be used"
    }));
    const runTerminal = vi.fn(async (): Promise<TerminalCommandResult> => ({
      ok: true,
      command: "pnpm test",
      cwd: "C:\\repo",
      exitCode: 0,
      stdout: "tests passed",
      stderr: "",
      durationMs: 42
    }));

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "run pnpm test",
        locale: "en"
      },
      {
        askModel,
        executeDesktop,
        runTerminal
      }
    );

    expect(executeDesktop).not.toHaveBeenCalled();
    expect(askModel).not.toHaveBeenCalled();
    expect(runTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "pnpm test"
      })
    );
    expect(response).toMatchObject({
      configured: true,
      text: expect.stringContaining("tests passed")
    });
    expect(runtime.agentContext.readForAgent("verifier_agent", runtime.taskMachine.list()[0].id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          payload: expect.objectContaining({
            toolName: "terminal.run",
            ok: true
          })
        })
      ])
    );
  });

  it("routes media workflow requests through a backend ask_model loop instead of a media workflow wrapper tool", async () => {
    const runtime = createJarvisRuntime();
    let callIndex = 0;
    const askModel = vi.fn(async (_request: AskAiRequest): Promise<AskAiResponse> => {
      callIndex += 1;
      if (callIndex === 1) {
        return {
          text: "Intake: product launch, 6 seconds, 16:9.",
          configured: true
        };
      }

      return {
        text: [
          "Generated autonomous video workflow.",
          "Structured output:",
          JSON.stringify({
            workflow: {
              id: "agent_workflow_loop",
              title: "Agent-designed launch workflow",
              goal: { prompt: "apple product launch", durationSeconds: 6, aspectRatio: "16:9" },
              nodes: [
                { id: "brief", title: "Brief", kind: "reasoning" },
                { id: "design", title: "Design", kind: "planning" }
              ],
              edges: [{ from: "brief", to: "design" }]
            }
          })
        ].join("\n"),
        configured: true
      };
    });

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "plan a 6 second 16:9 video workflow about apple product launch",
        locale: "en"
      },
      {
        askModel
      }
    );

    expect(askModel).toHaveBeenCalledTimes(2);
    const intakeMessage = (askModel.mock.calls[0]?.[0] as AskAiRequest).message;
    const designMessage = (askModel.mock.calls[1]?.[0] as AskAiRequest).message;
    expect(intakeMessage).toContain("Media workflow agent step: intake");
    expect(designMessage).toContain("Media workflow agent step: design");
    expect(designMessage).toContain("workflow.nodes[]");
    expect(designMessage).toContain("workflow.edges[]");
    expect(designMessage).toContain("Wan2.2 capability contract");
    expect(designMessage).toContain("t2v-A14B");
    expect(designMessage).toContain("i2v-A14B");
    expect(designMessage).toContain("s2v-14B");
    expect(designMessage).toContain("commandPreview");
    expect(designMessage).toContain('"wanTaskHint":"t2v-A14B"');
    expect(`${intakeMessage}\n${designMessage}`).not.toContain("plan.script");
    expect(`${intakeMessage}\n${designMessage}`).not.toContain("plan.shots");
    expect(`${intakeMessage}\n${designMessage}`).not.toContain("plan.template");
    expect(response).toMatchObject({
      text: expect.stringContaining("Generated autonomous video workflow"),
      configured: true
    });
    expect(response.toolResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "Agent loop: media_workflow_intake",
          content: expect.stringContaining("Tool: ask_model")
        }),
        expect.objectContaining({
          label: "Agent loop: media_workflow_design",
          content: expect.stringContaining("workflow.nodes detected")
        })
      ])
    );
    expect(runtime.history()).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "tool.status_changed",
          payload: expect.objectContaining({
            toolName: "media_workflow"
          })
        })
      ])
    );
    expect(runtime.taskMachine.list()[0]).toMatchObject({
      status: "completed",
      intent: "agent_conversation_task"
    });
  });

  it("runs explicit media workflow dispatch through ask_model", async () => {
    const runtime = createJarvisRuntime();
    let callIndex = 0;
    const askModel = vi.fn(async (_request: AskAiRequest): Promise<AskAiResponse> => {
      callIndex += 1;
      if (callIndex === 1) {
        return {
          text: "需求理解：生成一个自主视频工作流。",
          configured: true
        };
      }

      return {
        text: [
          "Generated autonomous video workflow.",
          "Structured output:",
          JSON.stringify({
            workflow: {
              id: "agent_workflow_1",
              title: "agent-designed workflow",
              goal: {
                prompt: "我让你生成工作流",
                durationSeconds: 6,
                aspectRatio: "16:9",
                maxAttempts: 2,
                budgetCents: 200
              },
              nodes: [
                {
                  id: "intent_map",
                  title: "Intent map",
                  kind: "reasoning",
                  detail: "Extract the user's video goal and constraints."
                },
                {
                  id: "asset_plan",
                  title: "Asset plan",
                  kind: "planning",
                  detail: "Choose only the assets this request actually needs."
                },
                {
                  id: "delivery_spec",
                  title: "Delivery spec",
                  kind: "output",
                  detail: "Return a runnable workflow specification."
                }
              ],
              edges: [
                { from: "intent_map", to: "asset_plan" },
                { from: "asset_plan", to: "delivery_spec" }
              ]
            },
            attempts: [],
            artifacts: [],
            totalCostCents: 0,
            stopReason: "drafted"
          })
        ].join("\n"),
        configured: true
      };
    });

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "我让你生成工作流",
        locale: "zh"
      },
      {
        askModel
      }
    );

    expect(askModel).toHaveBeenCalledTimes(2);
    expect(askModel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("我让你生成工作流")
      })
    );
    expect(response.text).toContain("Generated autonomous video workflow.");
    expect(runtime.history()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "scheduler.status_changed",
          payload: expect.objectContaining({
            stepId: "media_workflow_design",
            agentId: "root_agent"
          })
        })
      ])
    );
  });

  it("keeps explicit media workflow dispatch model-generated", async () => {
    const runtime = createJarvisRuntime();
    let callIndex = 0;
    const askModel = vi.fn(async (_request: AskAiRequest): Promise<AskAiResponse> => {
      callIndex += 1;
      return {
        text: callIndex === 1 ? "coffee workflow requirements understood" : "model generated coffee workflow",
        configured: true
      };
    });

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "plan a 6 second 16:9 video workflow about a coffee product ad",
        locale: "en"
      },
      {
        askModel
      }
    );

    expect(askModel).toHaveBeenCalledTimes(3);
    expect((askModel.mock.calls[2]?.[0] as AskAiRequest).message).toContain("Media workflow agent step: repair");
    expect(response.text).toContain("model generated coffee workflow");
  });

  it("passes dispatcher media requirements into the model generation prompt", async () => {
    const runtime = createJarvisRuntime();
    let callIndex = 0;
    const askModel = vi.fn(async (): Promise<AskAiResponse> => {
      callIndex += 1;
      return {
        text: callIndex === 1 ? "requirements captured" : "model generated workflow",
        configured: true
      };
    });

    const response = await askWithAgentLoop(
      runtime,
      {
        message: "plan a 6 second 16:9 video workflow about a coffee product ad",
        locale: "en"
      },
      {
        askModel
      }
    );

    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('"durationSeconds":6')
      })
    );
    expect(askModel).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('"aspectRatio":"16:9"')
      })
    );
    expect(response.text).toContain("model generated workflow");
  });
});

