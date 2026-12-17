import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createInitialJarvisState } from "@jarvis/runtime/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import type { VideoStudioBridge } from "../../videoStudioBridge";

vi.mock("../videoStudio/VideoStudio", () => ({
  VideoStudio: ({ onExit, initialProjectCenter }: { onExit(): void; initialProjectCenter?: boolean }) => (
    <main aria-label="AI Video Studio workspace" data-project-center={String(initialProjectCenter)}>
      <button onClick={onExit} type="button">
        Return to launcher
      </button>
    </main>
  )
}));

function installJarvisBridge() {
  const askAi = vi.fn().mockResolvedValue({ text: "OK", configured: true });
  const discoverModels = vi.fn().mockResolvedValue([]);
  const listProviders = vi.fn().mockResolvedValue([]);
  const videoStudio = {
    listProviders,
    saveProvider: vi.fn(),
    addProviderCredential: vi.fn(),
    setProviderCredentialEnabled: vi.fn(),
    deleteProviderCredential: vi.fn(),
    setModelCapabilityStatus: vi.fn(),
    deleteProvider: vi.fn(),
    discoverModels: vi.fn(),
    listModels: vi.fn(),
    submitNode: vi.fn(),
    pollJob: vi.fn(),
    resumeNode: vi.fn(),
    cancelJob: vi.fn(),
    getJob: vi.fn()
  } as VideoStudioBridge;

  window.jarvis = {
    getState: vi.fn().mockResolvedValue(createInitialJarvisState()),
    onState: vi.fn(() => () => undefined),
    getModelConfig: vi.fn().mockResolvedValue(undefined),
    askAi,
    discoverModels,
    videoStudio
  };

  return { askAi, discoverModels, listProviders };
}

describe("pi-漫剧 workspace launcher", () => {
  afterEach(() => {
    delete window.jarvis;
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("shows a presentation-only homepage without inputs or model calls", () => {
    const bridge = installJarvisBridge();

    render(<App />);

    const launcher = screen.getByLabelText("pi-漫剧 workspace launcher");
    expect(launcher).toBeInTheDocument();
    expect(screen.queryByLabelText("工作区选择")).not.toBeInTheDocument();
    expect(launcher.querySelector(".entry-plus")).toBeNull();
    expect(screen.queryByRole("button", { name: "General Agent" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开智能助手" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "AI Video Studio" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "进入项目中心" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Jarvis AgentHub workspace")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("AI Video Studio workspace")).not.toBeInTheDocument();
    expect(bridge.askAi).not.toHaveBeenCalled();
    expect(bridge.discoverModels).not.toHaveBeenCalled();
    expect(bridge.listProviders).not.toHaveBeenCalled();
    expect(window.jarvis!.getState).not.toHaveBeenCalled();
    expect(window.jarvis!.onState).not.toHaveBeenCalled();
  });

  it("opens project center from the main homepage entry", () => {
    const bridge = installJarvisBridge();
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "进入项目中心" }));
    expect(screen.getByLabelText("AI Video Studio workspace")).toHaveAttribute("data-project-center", "true");
    expect(bridge.askAi).not.toHaveBeenCalled();
  });

  it("opens project center and can return home", () => {
    installJarvisBridge();
    window.jarvis!.videoStudio!.loadProjectLibrary = vi.fn();
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "进入项目中心" }));
    expect(screen.getByLabelText("AI Video Studio workspace")).toHaveAttribute("data-project-center", "true");

    expect(screen.getByLabelText("AI Video Studio workspace")).toBeInTheDocument();
    expect(screen.queryByLabelText("Jarvis AgentHub workspace")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Return to launcher" }));
    expect(screen.getByLabelText("pi-漫剧 workspace launcher")).toBeInTheDocument();
  });
});
