import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render as testingLibraryRender, screen, waitFor, within } from "@testing-library/react";
import { createInitialJarvisState } from "@jarvis/runtime/state";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { ArtifactPanel } from "../agentHub/ArtifactPanel";
import { AgentHubSidebar } from "../agentHub/AgentHubSidebar";
import { AgentTaskWorkspace } from "../agentHub/AgentTaskWorkspace";
import { ProductionFloor } from "../agentHub/ProductionFloor";
import type { ProductionStageView } from "../agentHub/productionStages";
import { buildAgentPlan } from "../agentStrategy";
import type { AgentProgressEvent } from "../../llm";

function installJarvisBridge(overrides: Partial<NonNullable<typeof window.jarvis>> = {}) {
  window.jarvis = {
    getState: vi.fn().mockResolvedValue(createInitialJarvisState()),
    onState: vi.fn(() => () => undefined),
    askAi: vi.fn().mockResolvedValue({ text: "OK", configured: true }),
    discoverModels: vi.fn().mockResolvedValue([]),
    ...overrides
  };
  return window.jarvis;
}

function render(ui: ReactElement) { return testingLibraryRender(ui); }

function submitCommand(value: string): void {
  fireEvent.change(screen.getByLabelText("Command input"), {
    target: { value }
  });
  fireEvent.submit(screen.getByLabelText("Jarvis composer"));
}

async function openArtifactWorkspace(): Promise<HTMLElement> {
  const existing = screen.queryByLabelText("Artifact workspace");
  if (existing instanceof HTMLElement) {
    return existing;
  }

  const trigger = await screen.findByRole("button", { name: /任务产物 \/ \d+/ });
  fireEvent.click(trigger);
  return screen.findByLabelText("Artifact workspace");
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function productionStage(overrides: Partial<ProductionStageView> = {}): ProductionStageView {
  return {
    id: "render",
    title: "Render hero shot",
    agentName: "Video Agent",
    operationId: "video.generate",
    status: "running",
    attempts: 0,
    outputArtifactIds: [],
    outputArtifacts: [],
    events: [],
    ...overrides
  };
}

function structuredWorkflowText(id = "media_job_123"): string {
  return `Structured output:
{
  "ok": true,
  "workflow": {
    "id": "${id}",
    "title": "Apple agent workflow",
    "goal": {
      "prompt": "create a video workflow",
      "durationSeconds": 6,
      "aspectRatio": "16:9",
      "maxAttempts": 2,
      "budgetCents": 200
    },
    "nodes": [
      {
        "id": "brief_intake",
        "title": "Brief intake",
        "kind": "analysis",
        "detail": "Extract the goal and constraints from the one-line request."
      },
      {
        "id": "visual_direction",
        "title": "Visual direction",
        "kind": "creative",
        "detail": "Choose a visual route for this specific product."
      },
      {
        "id": "prompt_pack",
        "title": "Prompt pack",
        "kind": "generation",
        "detail": "Generate model prompts for the selected workflow.",
        "prompt": "Apple on a clean table. Generate the key visual frame."
      },
      {
        "id": "delivery_spec",
        "title": "Delivery spec",
        "kind": "output",
        "detail": "Package the workflow instructions for execution."
      }
    ],
    "edges": [
      { "from": "brief_intake", "to": "visual_direction" },
      { "from": "visual_direction", "to": "prompt_pack" },
      { "from": "prompt_pack", "to": "delivery_spec" }
    ]
  },
  "wan": {
    "family": "Wan2.2",
    "task": "t2v-A14B",
    "model": "Wan2.2-T2V-A14B",
    "size": "1280*720",
    "inputs": {
      "prompt": "Apple on a clean table"
    },
    "promptExtend": {
      "enabled": true,
      "method": "local_qwen"
    },
    "inference": {
      "offload_model": true,
      "convert_model_dtype": true
    },
    "commandPreview": "python generate.py --task t2v-A14B --size 1280*720 --ckpt_dir ./Wan2.2-T2V-A14B --prompt \\"Apple on a clean table\\"",
    "missingInputs": [],
    "rationale": "Text-only request, so Wan2.2 text-to-video is the best fit."
  },
  "attempts": [
    { "attempt": 1, "stage": "brief_intake", "status": "passed" },
    { "attempt": 1, "stage": "prompt_pack", "qualityScore": 0.92, "status": "passed" }
  ],
  "artifacts": [
    { "id": "prompt_pack_json", "kind": "text", "url": "https://cdn.example.com/prompt-pack.json" }
  ],
  "totalCostCents": 40,
  "stopReason": "completed"
}`;
}

const legacyMediaWorkflowAgent = "media_" + "workflow_agent";
const legacyMediaWorkflowTool = "media_" + "workflow";
const legacyMediaWorkflowCompletedText = "Media " + "workflow completed: completed";

describe("Retained AgentHub presentation components", () => {
  afterEach(() => {
    delete window.jarvis;
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("traps artifact drawer focus, closes on Escape, and restores its opener", () => {
    function ArtifactHarness(): JSX.Element {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)} type="button">
            Open artifacts
          </button>
          {open ? (
            <ArtifactPanel count={1} metadata={<span>Metadata</span>} onClose={() => setOpen(false)} title="Hero">
              <button type="button">Preview action</button>
              <video aria-label="Video preview" controls tabIndex={0} />
              <audio aria-label="Audio preview" controls tabIndex={0} />
              <button hidden type="button">Hidden action</button>
              <button disabled type="button">Disabled action</button>
              <button tabIndex={-1} type="button">Non-tabbable action</button>
              <button style={{ display: "none" }} type="button">CSS-hidden action</button>
              <button aria-hidden="true" type="button">ARIA-hidden action</button>
            </ArtifactPanel>
          ) : null}
        </>
      );
    }

    render(<ArtifactHarness />);
    const opener = screen.getByRole("button", { name: "Open artifacts" });
    opener.focus();
    fireEvent.click(opener);

    const drawer = screen.getByRole("dialog", { name: "Artifact workspace" });
    const close = within(drawer).getByRole("button", { name: "关闭产物面板" });
    const previewAction = within(drawer).getByRole("button", { name: "Preview action" });
    const video = within(drawer).getByLabelText("Video preview");
    const audio = within(drawer).getByLabelText("Audio preview");
    expect(close).toHaveFocus();

    audio.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(close).toHaveFocus();

    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(audio).toHaveFocus();
    expect(video).toHaveAttribute("controls");
    expect(previewAction).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Artifact workspace" })).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("exposes task headings and plan statuses without rendering an inert artifact action", () => {
    render(
      <AgentTaskWorkspace
        artifactCount={1}
        command=""
        error="relay offline"
        isRunning={false}
        messages={null}
        onCommandChange={() => undefined}
        onCommandMode={() => undefined}
        onOpenProduction={() => undefined}
        onOpenSettings={() => undefined}
        onRetry={() => undefined}
        onSubmit={() => undefined}
        plan={buildAgentPlan("生成项目计划", "chat")}
        subtitle="General Q&A"
        title="生成项目计划"
      />
    );

    const chat = screen.getByLabelText("Chat workspace");
    expect(within(chat).getByRole("heading", { name: "生成项目计划" })).toBeInTheDocument();
    expect(within(chat).getByRole("alert")).toHaveTextContent("relay offline");
    expect(within(chat).queryByRole("button", { name: /任务产物/ })).not.toBeInTheDocument();
    const plan = within(chat).getByLabelText("Task plan");
    expect(within(plan).getByLabelText("Route intent：已完成")).toHaveTextContent("已完成");
    expect(within(plan).getByLabelText("Answer directly：待执行")).toHaveTextContent("待执行");
  });

  it("keeps artifact navigation disabled without a navigation capability even when artifacts exist", () => {
    render(
      <AgentHubSidebar
        artifactCount={1}
        onHome={() => undefined}
        onNewTask={() => undefined}
        onTask={() => undefined}
        tasks={[]}
        view="home"
      />
    );

    expect(within(screen.getByLabelText("Workspace Index")).getByRole("button", { name: /产物库/ })).toBeDisabled();
    expect(within(screen.getByLabelText("Mobile workspace navigation")).getByRole("button", { name: /产物/ })).toBeDisabled();
  });

  it("exposes a mobile production return command with an arrow icon", () => {
    render(<ProductionFloor onClose={() => undefined} stages={[productionStage()]} />);

    const back = screen.getByRole("button", { name: "返回任务", hidden: true });
    expect(back).toHaveTextContent("返回");
    expect(back.querySelector(".lucide-arrow-left")).not.toBeNull();
  });

  it("renders only known production evidence and presents terminal stages as a record", () => {
    render(
      <ProductionFloor
        onClose={() => undefined}
        stages={[
          productionStage({
            status: "succeeded",
            completedItems: 2,
            totalItems: 5,
            startedAt: "2026-07-12T00:00:01.000Z",
            finishedAt: "2026-07-12T00:00:09.000Z"
          })
        ]}
      />
    );

    const floor = screen.getByRole("dialog", { name: "生产车间" });
    expect(within(floor).getByText("制作记录")).toBeInTheDocument();
    expect(within(floor).queryByText("实时执行视图")).not.toBeInTheDocument();
    expect(within(floor).queryByText("实时事件")).not.toBeInTheDocument();
    expect(within(floor).getByText("2026-07-12T00:00:01.000Z")).toBeInTheDocument();
    expect(within(floor).getByText("2026-07-12T00:00:09.000Z")).toBeInTheDocument();
    expect(within(floor).getByText("2 / 5")).toBeInTheDocument();
    const attempts = within(floor).getByText("尝试").closest("div");
    expect(attempts).toHaveTextContent("未提供");
    expect(attempts).not.toHaveTextContent("尝试0");
    expect(within(floor).queryByText(/%/)).not.toBeInTheDocument();
  });

  it("copies complete real production diagnostics and reports success", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(
      <ProductionFloor
        onClose={() => undefined}
        stages={[
          productionStage({
            id: "design",
            title: "Design sequence",
            agentName: "Director Agent",
            operationId: "workflow.design",
            modelId: "gpt-video-2",
            connectionName: "relay-east",
            status: "succeeded",
            attempts: 2,
            startedAt: "2026-07-12T00:00:01.000Z",
            finishedAt: "2026-07-12T00:00:05.000Z",
            inputSummary: "Launch film in 16:9",
            completedItems: 3,
            totalItems: 3,
            providerProgressPercent: 100,
            outputArtifactIds: ["storyboard"],
            outputArtifacts: [
              { id: "storyboard", title: "Storyboard", kind: "image", url: "https://cdn.example.com/storyboard.png" }
            ],
            events: [
              { at: "2026-07-12T00:00:01.000Z", summary: "Design started" },
              { at: "2026-07-12T00:00:05.000Z", summary: "Design completed" }
            ]
          }),
          productionStage({
            id: "render",
            title: "Render master",
            status: "failed",
            events: [{ at: "2026-07-12T00:00:07.000Z", summary: "Provider rejected frame" }]
          })
        ]}
        workflowOutputs={[
          { id: "master", title: "Master video", kind: "video", url: "https://cdn.example.com/master.mp4" }
        ]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "复制诊断信息" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const diagnostics = String(writeText.mock.calls[0]?.[0]);
    expect(diagnostics).toContain("design");
    expect(diagnostics).toContain("Design sequence");
    expect(diagnostics).toContain("succeeded");
    expect(diagnostics).toContain("Director Agent");
    expect(diagnostics).toContain("workflow.design");
    expect(diagnostics).toContain("gpt-video-2");
    expect(diagnostics).toContain("relay-east");
    expect(diagnostics).toContain("Attempts: 2");
    expect(diagnostics).toContain("2026-07-12T00:00:01.000Z");
    expect(diagnostics).toContain("2026-07-12T00:00:05.000Z");
    expect(diagnostics).toContain("Launch film in 16:9");
    expect(diagnostics).toContain("Progress: 100%");
    expect(diagnostics).toContain("Items: 3 / 3");
    expect(diagnostics).toContain("storyboard.png");
    expect(diagnostics).toContain("Design started");
    expect(diagnostics).toContain("Design completed");
    expect(diagnostics).toContain("Render master");
    expect(diagnostics).toContain("failed");
    expect(diagnostics).toContain("Provider rejected frame");
    expect(diagnostics).toContain("master.mp4");
    expect(diagnostics).not.toContain("Attempts: 0");
    expect(screen.getByRole("status")).toHaveTextContent("诊断信息已复制");
  });

  it("reports clipboard rejection and disables copying when clipboard access is unavailable", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("permission denied"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const { rerender } = render(
      <ProductionFloor onClose={() => undefined} stages={[productionStage()]} />
    );

    fireEvent.click(screen.getByRole("button", { name: "复制诊断信息" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("复制失败，请检查剪贴板权限");

    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    rerender(<ProductionFloor onClose={() => undefined} stages={[productionStage()]} />);
    expect(screen.getByRole("button", { name: "复制诊断信息" })).toBeDisabled();
  });

  it("clears stale copy feedback when live diagnostics change", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const initialStage = productionStage({
      events: [{ at: "2026-07-12T00:00:01.000Z", summary: "Render started" }]
    });
    const { rerender } = render(
      <ProductionFloor onClose={() => undefined} stages={[initialStage]} />
    );

    fireEvent.click(screen.getByRole("button", { name: "复制诊断信息" }));
    expect(await screen.findByRole("status")).toHaveTextContent("诊断信息已复制");

    rerender(
      <ProductionFloor
        onClose={() => undefined}
        stages={[
          {
            ...initialStage,
            events: [
              ...initialStage.events,
              { at: "2026-07-12T00:00:04.000Z", summary: "Render frame 12" }
            ]
          }
        ]}
      />
    );
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("traps forward and reverse tab focus inside the production floor", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<ProductionFloor onClose={() => undefined} stages={[productionStage()]} />);

    const floor = screen.getByRole("dialog", { name: "生产车间" });
    const close = within(floor).getByRole("button", { name: "关闭生产车间" });
    const copy = within(floor).getByRole("button", { name: "复制诊断信息" });
    expect(close).toHaveFocus();

    copy.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(close).toHaveFocus();

    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(copy).toHaveFocus();
  });

  it("uses live and record icons for their matching production actions", () => {
    const plan = buildAgentPlan("create video", "media");
    const commonProps = {
      artifactCount: 0,
      command: "",
      isRunning: false,
      messages: null,
      onCommandChange: () => undefined,
      onCommandMode: () => undefined,
      onOpenProduction: () => undefined,
      onOpenSettings: () => undefined,
      onRetry: () => undefined,
      onSubmit: () => undefined,
      plan,
      subtitle: "Video production",
      title: "Create video"
    };
    const { rerender } = render(
      <AgentTaskWorkspace
        {...commonProps}
        productionActionLabel="查看制作记录"
        productionMode="live"
      />
    );
    expect(screen.getByRole("button", { name: "查看制作记录" }).querySelector(".lucide-activity")).not.toBeNull();

    rerender(
      <AgentTaskWorkspace
        {...commonProps}
        productionActionLabel="查看生产过程"
        productionMode="record"
      />
    );
    const recordTrigger = screen.getByRole("button", { name: "查看生产过程" });
    expect(recordTrigger.querySelector(".lucide-history")).not.toBeNull();
    expect(recordTrigger.querySelector(".lucide-activity")).toBeNull();
  });


});
