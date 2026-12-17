import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GeneralAgentWorkspace } from "../GeneralAgentWorkspace";

function installJarvisBridge(response: {
  text: string;
  configured: boolean;
  toolResults?: Array<{ label: string; content: string }>;
}) {
  const askAi = vi.fn().mockResolvedValue(response);
  return askAi;
}

function enterGeneralAndSubmit(message: string): void {
  fireEvent.change(screen.getByLabelText("Command input"), { target: { value: message } });
  fireEvent.submit(screen.getByLabelText("Jarvis composer"));
}

function renderGeneralWorkspace(askAi: ReturnType<typeof installJarvisBridge>): void {
  render(
    <GeneralAgentWorkspace
      askAi={askAi}
      discoverModels={vi.fn().mockResolvedValue([])}
      onReturnToLauncher={vi.fn()}
      persistModelConfig={vi.fn()}
      prepareRequestMessage={message => message}
      runTerminal={vi.fn().mockResolvedValue({
        ok: false, command: "", cwd: "", stdout: "", stderr: "Unavailable", durationMs: 0
      })}
      terminalMessages={[]}
    />
  );
}

describe("General Agent workspace boundaries", () => {
  afterEach(() => {
    delete window.jarvis;
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("keeps a greeting in the chat-first General workspace", async () => {
    const askAi = installJarvisBridge({ text: "你好，我能帮你分析问题或执行任务。", configured: true });
    renderGeneralWorkspace(askAi);

    enterGeneralAndSubmit("你好");

    await waitFor(() => expect(askAi).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("你好，我能帮你分析问题或执行任务。")).toBeInTheDocument();
    expect(screen.getByLabelText("Jarvis AgentHub workspace")).toBeInTheDocument();
    expect(screen.queryByLabelText("AI Video Studio")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Studio canvas workspace")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Studio timeline workspace")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Artifact workspace")).not.toBeInTheDocument();
  });

  it("keeps a generated image collapsed until the user opens its artifact", async () => {
    const askAi = installJarvisBridge({ text: "![Hero](https://cdn.example.com/hero.png)", configured: true });
    renderGeneralWorkspace(askAi);

    enterGeneralAndSubmit("生成一张产品图片");

    const artifactButton = await screen.findByRole("button", { name: "任务产物 / 1" });
    expect(screen.queryByLabelText("Artifact workspace")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Studio canvas workspace")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Studio timeline workspace")).not.toBeInTheDocument();

    fireEvent.click(artifactButton);
    expect(await screen.findByLabelText("Artifact workspace")).toBeInTheDocument();
  });

  it("keeps model and tool process details collapsed by default", async () => {
    const askAi = installJarvisBridge({
      text: "你好，我已经完成回答。",
      configured: true,
      toolResults: [{ label: "Agent plan", content: "root_agent -> ask_model" }]
    });
    renderGeneralWorkspace(askAi);

    enterGeneralAndSubmit("你好");

    const processSummary = await screen.findByText("Agent plan");
    const details = processSummary.closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");

    fireEvent.click(processSummary);
    expect(details).toHaveAttribute("open");
  });
});
