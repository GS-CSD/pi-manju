// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(path.resolve(__dirname, "../../scripts/preview-with-ai.mjs"), "utf8");
const runner = source.slice(source.indexOf("async function runPreviewAgentLoop("), source.indexOf("function terminalCommandFromMessage("));

function harness() {
  const publish = vi.fn();
  const askModel = vi.fn(async (_request: unknown, options: { onDelta?: (delta: string) => void }) => {
    options.onDelta?.("你好");
    options.onDelta?.("世界");
    return { configured: true, text: "你好世界" };
  });
  const context = vm.createContext({
    MAX_PREVIEW_CONTROLLED_MODEL_TOOL_CALLS: 2,
    stringFromUnknown: (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined,
    recordFromUnknown: (value: unknown) => value && typeof value === "object" ? value : undefined,
    previewDispatchDecision: () => ({ kind: "direct_answer" }),
    createPreviewAgentPlan: () => ({ steps: [] }),
    requestWithPreviewMediaWorkflowGenerationPolicy: (value: unknown) => value,
    requestWithPreviewObservationContext: (value: unknown) => value,
    requestWithPreviewControlledToolPolicy: (value: unknown) => value,
    askConfiguredModel: askModel,
    parsePreviewControlledModelToolRequest: () => ({ kind: "none" }),
    responseWithPreviewControlledObservations: (value: unknown) => value,
    previewToolResultsFromRun: () => [],
    sendAgentProgress: publish,
    getPreviewAgentRuntime: () => ({
      createAgentLoop: (options: { tools: { ask_model(input: unknown): Promise<{ output: { text: string } }> } }) => ({
        run: async () => {
          const result = await options.tools.ask_model({ input: { message: "hello" }, observations: [], step: { id: "ask_model_2" } });
          return { taskId: "task", status: "succeeded", finalAnswer: result.output.text, plan: {}, observations: [] };
        }
      })
    })
  });
  vm.runInContext(runner + "\nglobalThis.run = runPreviewAgentLoop;", context);
  return { run: context.run as (request: unknown) => Promise<{ text: string }>, publish, askModel };
}

describe("preview model text streaming", () => {
  it("forwards model deltas with the request and actual step identity before returning the final answer", async () => {
    const h = harness();
    const result = await h.run({ message: "hello", agentRequestId: "request_1" });
    expect(h.publish.mock.calls.map(([event]) => event)).toEqual([
      { requestId: "request_1", kind: "model.delta", stepId: "ask_model_2", delta: "你好" },
      { requestId: "request_1", kind: "model.delta", stepId: "ask_model_2", delta: "世界" }
    ]);
    expect(h.askModel).toHaveBeenCalledOnce();
    expect(result.text).toBe("你好世界");
  });
  it("returns an answer without broadcasting when no request identity is supplied", async () => {
    const h = harness();
    const result = await h.run({ message: "hello" });
    expect(result.text).toBe("你好世界");
    expect(h.publish).not.toHaveBeenCalled();
    expect(h.askModel.mock.calls[0][1].onDelta).toBeUndefined();
  });
});
