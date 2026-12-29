import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createInitialJarvisState } from "@jarvis/runtime/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import type { VideoStudioBridge } from "../../videoStudioBridge";

vi.mock("../videoStudio/VideoStudio", () => ({
  VideoStudio: ({ onExit, initialProjectCenter, initialCreationBrief, initialContinueId }: {
    onExit(): void; initialProjectCenter?: boolean; initialCreationBrief?: string; initialContinueId?: string;
  }) => (
    <main aria-label="AI Video Studio workspace" data-project-center={String(initialProjectCenter)}
      data-brief={initialCreationBrief} data-continue={initialContinueId}>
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

  it("shows creation controls without model calls", () => {
    const bridge = installJarvisBridge();

    render(<App />);

    const launcher = screen.getByLabelText("pi-漫剧 workspace launcher");
    expect(launcher).toBeInTheDocument();
    expect(screen.queryByLabelText("工作区选择")).not.toBeInTheDocument();
    expect(launcher.querySelector(".entry-plus")).toBeNull();
    expect(screen.queryByRole("button", { name: "General Agent" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开智能助手" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "AI Video Studio" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "对话创作" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "进入项目中心" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Jarvis AgentHub workspace")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("AI Video Studio workspace")).not.toBeInTheDocument();
    expect(bridge.askAi).not.toHaveBeenCalled();
    expect(bridge.discoverModels).not.toHaveBeenCalled();
    expect(bridge.listProviders).not.toHaveBeenCalled();
    expect(window.jarvis!.getState).not.toHaveBeenCalled();
    expect(window.jarvis!.onState).not.toHaveBeenCalled();
  });

  it("switches local stills without opening a workspace or playing media", () => {
    installJarvisBridge();
    const { container } = render(<App />);
    const poster = container.querySelector(".launch-art img");
    const first = screen.getByRole("radio", { name: "镜头 01：舱门开启" });
    const last = screen.getByRole("radio", { name: "镜头 04：机甲着陆" });
    expect(screen.getByRole("link", { name: "示例镜头" })).toHaveAttribute("href", "#creative-tools");
    expect(first).toBeChecked();
    expect(poster).toHaveAttribute("src", expect.stringContaining("ramp.webp"));

    fireEvent.click(last);
    expect(last).toBeChecked();
    expect(first).not.toBeChecked();
    expect(document.getElementById("creative-tools")).toBe(last);
    expect(poster).toHaveAttribute("src", expect.stringContaining("landing.webp"));
    expect(container.querySelector("video, audio")).toBeNull();
    expect(screen.getByRole("button", { name: "进入项目中心" })).toBeInTheDocument();
  });

  it.each([["新建空白画布", ""], ["用想法新建", "雨中的列车"]])("passes the creation brief for %s", (name, expected) => {
    const bridge = installJarvisBridge();
    render(<App />);
    expect(screen.getByRole("button", { name: "用想法新建" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " 雨中的列车 " } });
    fireEvent.click(screen.getByRole("button", { name }));
    const studio = screen.getByLabelText("AI Video Studio workspace");
    expect(studio).toHaveAttribute("data-project-center", "true");
    expect(studio).toHaveAttribute("data-brief", expected);
    expect(studio).not.toHaveAttribute("data-continue");
    expect(bridge.askAi).not.toHaveBeenCalled();
  });

  it("continues a recent project using only the catalog", async () => {
    installJarvisBridge();
    const bridge = window.jarvis!.videoStudio!;
    bridge.loadProjectLibrary = vi.fn();
    bridge.loadProjectCatalog = vi.fn().mockResolvedValue({ projects: [
      { id: "train", title: "夜车", status: "草稿", updatedAt: "2026-02-12" }
    ] });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "继续创作：夜车" }));
    expect(bridge.loadProjectLibrary).not.toHaveBeenCalled();
    const studio = screen.getByLabelText("AI Video Studio workspace");
    expect(studio).toHaveAttribute("data-project-center", "true");
    expect(studio).toHaveAttribute("data-continue", "train");
    expect(studio).not.toHaveAttribute("data-brief");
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
