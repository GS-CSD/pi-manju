import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AskAiConfig } from "../../llm";
import type { AgentHubDiscoveredModel } from "../../modelDiscovery";
import { AgentHubSettingsDialog } from "../agentHub/AgentHubSettingsDialog";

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

function renderDialog(
  initialConfig: AskAiConfig,
  discoverModels: (input: { baseUrl: string; apiKey?: string }) => Promise<AgentHubDiscoveredModel[]>
) {
  const onConfigChange = vi.fn();

  function Harness(): JSX.Element {
    const [modelConfig, setModelConfig] = useState(initialConfig);

    return (
      <AgentHubSettingsDialog
        discoverModels={discoverModels}
        modelConfig={modelConfig}
        onClose={() => undefined}
        onConfigChange={(key, value) => {
          onConfigChange(key, value);
          setModelConfig(current => ({ ...current, [key]: value }));
        }}
      />
    );
  }

  return { ...render(<Harness />), onConfigChange };
}

async function advanceDiscovery(milliseconds: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(milliseconds);
    await Promise.resolve();
    await Promise.resolve();
  });
}

function modelOptionValues(): string[] {
  return Array.from(document.querySelectorAll<HTMLOptionElement>("#agenthub-model-name option:not(:disabled)")).map(option => option.value);
}

describe("AgentHubSettingsDialog model discovery", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("debounces discovery for exactly 700ms and trims the request", async () => {
    vi.useFakeTimers();
    const discoverModels = vi.fn().mockResolvedValue([]);
    renderDialog(
      {
        baseUrl: "  https://relay.example.com/v1  ",
        apiKey: "  secret-key  ",
        model: "manual-model"
      },
      discoverModels
    );

    await advanceDiscovery(699);
    expect(discoverModels).not.toHaveBeenCalled();

    await advanceDiscovery(1);
    expect(discoverModels).toHaveBeenCalledTimes(1);
    expect(discoverModels).toHaveBeenCalledWith({
      baseUrl: "https://relay.example.com/v1",
      apiKey: "secret-key"
    });
  });

  it("preserves the current model when discovery returns it", async () => {
    vi.useFakeTimers();
    const discoverModels = vi.fn().mockResolvedValue([
      { id: "first-model", name: "First" },
      { id: "current-model", name: "Current" }
    ]);
    const { onConfigChange } = renderDialog(
      { baseUrl: "https://relay.example.com/v1", model: "current-model" },
      discoverModels
    );

    await advanceDiscovery(700);

    expect(screen.getByText("已读取 2 个模型")).toBeInTheDocument();
    expect(screen.getByLabelText("模型名称")).toHaveValue("current-model");
    expect(onConfigChange).not.toHaveBeenCalledWith("model", expect.any(String));
  });

  it("selects the first discovered model exactly once when the current model is missing", async () => {
    vi.useFakeTimers();
    const discoverModels = vi.fn().mockResolvedValue([
      { id: "  first-model  ", name: " First " },
      { id: "first-model", name: "Duplicate" },
      { id: "second-model", name: "Second" }
    ]);
    const { onConfigChange } = renderDialog(
      { baseUrl: "https://relay.example.com/v1", model: "missing-model" },
      discoverModels
    );

    await advanceDiscovery(700);

    expect(modelOptionValues()).toEqual(["first-model", "second-model"]);
    expect(screen.getByLabelText("模型名称")).toHaveValue("first-model");
    expect(onConfigChange).toHaveBeenCalledTimes(1);
    expect(onConfigChange).toHaveBeenCalledWith("model", "first-model");
  });

  it("allows choosing only discovered models without rediscovery", async () => {
    vi.useFakeTimers();
    const discoverModels = vi.fn().mockResolvedValue([{ id: "first-model", name: "First" },{ id:"second-model",name:"Second" }]);
    renderDialog({ baseUrl: "https://relay.example.com/v1", model: "first-model" }, discoverModels);

    await advanceDiscovery(700);
    expect(screen.queryByRole("textbox",{name:"模型名称"})).toBeNull();
    fireEvent.change(screen.getByRole("combobox",{name:"模型名称"}), { target: { value: "second-model" } });
    await advanceDiscovery(700);

    expect(screen.getByLabelText("模型名称")).toHaveValue("second-model");
    expect(discoverModels).toHaveBeenCalledTimes(1);
  });

  it("does not rediscover when the callback changes and refreshes with the latest callback", async () => {
    vi.useFakeTimers();
    const firstDiscoverModels = vi.fn().mockResolvedValue([]);
    const latestDiscoverModels = vi.fn().mockResolvedValue([]);
    const modelConfig = { baseUrl: "https://relay.example.com/v1", model: "manual-model" };
    const onConfigChange = vi.fn();
    const { rerender } = render(
      <AgentHubSettingsDialog
        discoverModels={firstDiscoverModels}
        modelConfig={modelConfig}
        onClose={() => undefined}
        onConfigChange={onConfigChange}
      />
    );

    await advanceDiscovery(700);
    expect(firstDiscoverModels).toHaveBeenCalledTimes(1);

    rerender(
      <AgentHubSettingsDialog
        discoverModels={latestDiscoverModels}
        modelConfig={modelConfig}
        onClose={() => undefined}
        onConfigChange={onConfigChange}
      />
    );
    await advanceDiscovery(1_000);

    expect(latestDiscoverModels).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "刷新模型" }));
    await advanceDiscovery(0);
    expect(latestDiscoverModels).toHaveBeenCalledTimes(1);
  });

  it("clears loaded models immediately and debounces discovery when the API key changes", async () => {
    vi.useFakeTimers();
    const discoverModels = vi
      .fn()
      .mockResolvedValueOnce([{ id: "old-model", name: "Old" }])
      .mockResolvedValueOnce([{ id: "new-model", name: "New" }]);
    renderDialog(
      { baseUrl: "https://relay.example.com/v1", apiKey: "old-key", model: "old-model" },
      discoverModels
    );

    await advanceDiscovery(700);
    expect(modelOptionValues()).toEqual(["old-model"]);
    expect(screen.getByText("已读取 1 个模型")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: " new-key " } });
    expect(modelOptionValues()).toEqual([]);
    expect(screen.queryByText("已读取 1 个模型")).not.toBeInTheDocument();

    await advanceDiscovery(699);
    expect(discoverModels).toHaveBeenCalledTimes(1);
    await advanceDiscovery(1);

    expect(discoverModels).toHaveBeenCalledTimes(2);
    expect(discoverModels).toHaveBeenLastCalledWith({
      baseUrl: "https://relay.example.com/v1",
      apiKey: "new-key"
    });
    expect(modelOptionValues()).toEqual(["new-model"]);
  });

  it("ignores an older response after the API key changes", async () => {
    vi.useFakeTimers();
    const older = deferred<AgentHubDiscoveredModel[]>();
    const newer = deferred<AgentHubDiscoveredModel[]>();
    const discoverModels = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { onConfigChange } = renderDialog(
      { baseUrl: "https://relay.example.com/v1", apiKey: "old-key", model: "missing-model" },
      discoverModels
    );

    await advanceDiscovery(700);
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "new-key" } });
    await advanceDiscovery(700);

    await act(async () => {
      newer.resolve([{ id: "new-model", name: "New" }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(modelOptionValues()).toEqual(["new-model"]);
    expect(screen.getByLabelText("模型名称")).toHaveValue("new-model");

    await act(async () => {
      older.resolve([{ id: "old-model", name: "Old" }]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(modelOptionValues()).toEqual(["new-model"]);
    expect(screen.getByLabelText("模型名称")).toHaveValue("new-model");
    expect(onConfigChange.mock.calls.filter(([key]) => key === "model")).toEqual([["model", "new-model"]]);
  });

  it("shows pending state and disables refresh until the request resolves", async () => {
    vi.useFakeTimers();
    const pending = deferred<AgentHubDiscoveredModel[]>();
    const discoverModels = vi.fn().mockReturnValue(pending.promise);
    renderDialog({ baseUrl: "https://relay.example.com/v1", model: "manual-model" }, discoverModels);

    await advanceDiscovery(700);

    const refreshButton = screen.getByRole("button", { name: "刷新模型" });
    expect(screen.getByText("正在读取模型...")).toBeInTheDocument();
    expect(refreshButton).toBeDisabled();
    expect(refreshButton).toHaveAttribute("title", "刷新模型");

    await act(async () => {
      pending.resolve([]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(refreshButton).toBeEnabled();
  });

  it("refreshes immediately and cancels the pending debounced request", async () => {
    vi.useFakeTimers();
    const discoverModels = vi.fn().mockResolvedValue([{ id: "first-model", name: "First" }]);
    renderDialog({ baseUrl: "https://relay.example.com/v1", model: "first-model" }, discoverModels);

    await advanceDiscovery(500);
    fireEvent.click(screen.getByRole("button", { name: "刷新模型" }));
    await advanceDiscovery(0);

    expect(discoverModels).toHaveBeenCalledTimes(1);
    await advanceDiscovery(700);
    expect(discoverModels).toHaveBeenCalledTimes(1);
  });

  it("never requests models for an empty or non-http URL", async () => {
    vi.useFakeTimers();
    const discoverModels = vi.fn().mockResolvedValue([]);
    renderDialog({ baseUrl: "", model: "manual-model" }, discoverModels);

    await advanceDiscovery(700);
    fireEvent.change(screen.getByLabelText("模型/中转站地址"), {
      target: { value: "ftp://relay.example.com/v1" }
    });
    await advanceDiscovery(700);
    fireEvent.change(screen.getByLabelText("模型/中转站地址"), { target: { value: "not a url" } });
    await advanceDiscovery(700);

    expect(discoverModels).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "刷新模型" })).toBeDisabled();
  });

  it("disables selection and offers refresh when discovery returns no models", async () => {
    vi.useFakeTimers();
    const discoverModels = vi.fn().mockResolvedValue([]);
    const { onConfigChange } = renderDialog(
      { baseUrl: "https://relay.example.com/v1", model: "" },
      discoverModels
    );

    await advanceDiscovery(700);

    expect(screen.getByText("未发现可用模型，请检查连接后刷新。")).toBeVisible();
    expect(screen.getByRole("combobox",{name:"模型名称"})).toBeDisabled();
    expect(screen.getByRole("button",{name:"刷新模型"})).toBeEnabled();
    expect(onConfigChange).not.toHaveBeenCalled();
  });

  it("shows a fixed safe error without exposing the provider failure", async () => {
    vi.useFakeTimers();
    const leakedSecret = "sk-never-render-this";
    const discoverModels = vi.fn().mockRejectedValue(new Error(`provider echoed ${leakedSecret}`));
    renderDialog(
      { baseUrl: "https://relay.example.com/v1", apiKey: leakedSecret, model: "manual-model" },
      discoverModels
    );

    await advanceDiscovery(700);

    expect(screen.getByText("无法读取模型列表，请检查地址或 API Key。")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(leakedSecret))).not.toBeInTheDocument();
    expect(screen.queryByText(/provider echoed/)).not.toBeInTheDocument();
  });

  it("ignores an older response after the URL changes", async () => {
    vi.useFakeTimers();
    const older = deferred<AgentHubDiscoveredModel[]>();
    const newer = deferred<AgentHubDiscoveredModel[]>();
    const discoverModels = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { onConfigChange } = renderDialog(
      { baseUrl: "https://old.example.com/v1", model: "missing-model" },
      discoverModels
    );

    await advanceDiscovery(700);
    fireEvent.change(screen.getByLabelText("模型/中转站地址"), {
      target: { value: "https://new.example.com/v1" }
    });
    await advanceDiscovery(700);

    await act(async () => {
      newer.resolve([{ id: "new-model", name: "New" }]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(modelOptionValues()).toEqual(["new-model"]);
    expect(screen.getByLabelText("模型名称")).toHaveValue("new-model");

    await act(async () => {
      older.resolve([{ id: "old-model", name: "Old" }]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(modelOptionValues()).toEqual(["new-model"]);
    expect(screen.getByLabelText("模型名称")).toHaveValue("new-model");
    expect(onConfigChange.mock.calls.filter(([key]) => key === "model")).toEqual([["model", "new-model"]]);
  });

  it("ignores a late response after unmount", async () => {
    vi.useFakeTimers();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pending = deferred<AgentHubDiscoveredModel[]>();
    const discoverModels = vi.fn().mockReturnValue(pending.promise);
    const { onConfigChange, unmount } = renderDialog(
      { baseUrl: "https://relay.example.com/v1", model: "missing-model" },
      discoverModels
    );

    await advanceDiscovery(700);
    expect(discoverModels).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      pending.resolve([{ id: "late-model", name: "Late" }]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onConfigChange).not.toHaveBeenCalledWith("model", expect.any(String));
    expect(consoleError).not.toHaveBeenCalled();
  });
});
