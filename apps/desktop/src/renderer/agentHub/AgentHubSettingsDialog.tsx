import { useEffect, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import type { AskAiConfig } from "../../llm";
import type { AgentHubDiscoveredModel, DiscoverAgentHubModelsInput } from "../../modelDiscovery";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const MODEL_DISCOVERY_DEBOUNCE_MS = 700;
const MODEL_DISCOVERY_ERROR_MESSAGE = "无法读取模型列表，请检查地址或 API Key。";

type DiscoveryStatus = "idle" | "loading" | "success" | "empty" | "error";

type AgentHubSettingsDialogProps = {
  discoverModels(input: DiscoverAgentHubModelsInput): Promise<AgentHubDiscoveredModel[]>;
  modelConfig: AskAiConfig;
  onClose(): void;
  onConfigChange(key: keyof AskAiConfig, value: string): void;
};

function discoveryInput(modelConfig: AskAiConfig): DiscoverAgentHubModelsInput | undefined {
  const baseUrl = modelConfig.baseUrl?.trim() ?? "";
  if (!baseUrl) {
    return undefined;
  }

  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return undefined;
    }
  } catch {
    return undefined;
  }

  const apiKey = modelConfig.apiKey?.trim();
  return {
    baseUrl,
    ...(apiKey ? { apiKey } : {})
  };
}

function sanitizeDiscoveredModels(models: AgentHubDiscoveredModel[]): AgentHubDiscoveredModel[] {
  const sanitized: AgentHubDiscoveredModel[] = [];
  const seen = new Set<string>();

  for (const model of models) {
    const id = model.id?.trim();
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    sanitized.push({
      id,
      name: model.name?.trim() || id
    });
  }

  return sanitized;
}

export function AgentHubSettingsDialog({
  discoverModels,
  modelConfig,
  onClose,
  onConfigChange
}: AgentHubSettingsDialogProps): JSX.Element {
  const [discoveredModels, setDiscoveredModels] = useState<AgentHubDiscoveredModel[]>([]);
  const [discoveryStatus, setDiscoveryStatus] = useState<DiscoveryStatus>("idle");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const discoverModelsRef = useRef(discoverModels);
  const modelRef = useRef(modelConfig.model ?? "");
  const onConfigChangeRef = useRef(onConfigChange);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const requestGenerationRef = useRef(0);

  discoverModelsRef.current = discoverModels;
  modelRef.current = modelConfig.model ?? "";
  onConfigChangeRef.current = onConfigChange;

  const validDiscoveryInput = discoveryInput(modelConfig);

  async function runDiscovery(input: DiscoverAgentHubModelsInput, generation: number): Promise<void> {
    setDiscoveryStatus("loading");

    try {
      const models = sanitizeDiscoveredModels(await discoverModelsRef.current(input));
      if (generation !== requestGenerationRef.current) {
        return;
      }

      setDiscoveredModels(models);
      if (models.length === 0) {
        setDiscoveryStatus("empty");
        return;
      }

      setDiscoveryStatus("success");
      const currentModel = modelRef.current.trim();
      if (!models.some(model => model.id === currentModel)) {
        onConfigChangeRef.current("model", models[0].id);
      }
    } catch {
      if (generation !== requestGenerationRef.current) {
        return;
      }
      setDiscoveredModels([]);
      setDiscoveryStatus("error");
    }
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    if (debounceTimerRef.current !== undefined) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = undefined;
    }
    setDiscoveredModels([]);
    setDiscoveryStatus("idle");

    const input = discoveryInput(modelConfig);
    if (!input) {
      return;
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = undefined;
      void runDiscovery(input, generation);
    }, MODEL_DISCOVERY_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current !== undefined) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = undefined;
      }
    };
  }, [modelConfig.apiKey, modelConfig.baseUrl]);

  useEffect(
    () => () => {
      requestGenerationRef.current += 1;
      if (debounceTimerRef.current !== undefined) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = undefined;
      }
    },
    []
  );

  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }

      event.stopImmediatePropagation();

      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []);
      const first = focusable.at(0);
      const last = focusable.at(-1);
      if (!first || !last) {
        return;
      }

      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialogRef.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialogRef.current?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      openerRef.current?.focus();
    };
  }, []);

  function refreshModels(): void {
    const input = discoveryInput(modelConfig);
    if (!input || discoveryStatus === "loading") {
      return;
    }

    if (debounceTimerRef.current !== undefined) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = undefined;
    }
    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    setDiscoveredModels([]);
    setDiscoveryStatus("idle");
    void runDiscovery(input, generation);
  }

  const discoveryMessage =
    discoveryStatus === "loading"
      ? "正在读取模型..."
      : discoveryStatus === "success"
        ? `已读取 ${discoveredModels.length} 个模型`
        : discoveryStatus === "empty"
          ? "未发现可用模型，请检查连接后刷新。"
          : discoveryStatus === "error"
            ? MODEL_DISCOVERY_ERROR_MESSAGE
            : "";

  return (
    <div
      className="agenthub-settings-backdrop"
      onClick={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        aria-label="模型配置"
        aria-modal="true"
        className="agenthub-settings-dialog"
        ref={dialogRef}
        role="dialog"
      >
        <header>
          <div>
            <span>MODEL</span>
            <strong>模型配置</strong>
            <small>统一模型与中转站</small>
          </div>
          <button aria-label="关闭模型配置" onClick={onClose} ref={closeRef} title="关闭模型配置" type="button">
            <X size={16} />
          </button>
        </header>
        <div className="agenthub-settings-form">
          <label>
            <span>模型/中转站地址</span>
            <input
              aria-label="模型/中转站地址"
              onChange={event => onConfigChange("baseUrl", event.target.value)}
              placeholder="https://relay.example.com/v1"
              value={modelConfig.baseUrl ?? ""}
            />
          </label>
          <div className="agenthub-settings-model-field">
            <label htmlFor="agenthub-model-name">模型名称</label>
            <div className="agenthub-model-discovery-control">
              <select
                id="agenthub-model-name"
                disabled={!discoveredModels.length}
                value={modelConfig.model?.trim() ?? ""}
                onChange={event => {
                  const id = event.target.value;
                  if (discoveredModels.some(model => model.id === id)) onConfigChange("model", id);
                }}
              >
                {!discoveredModels.length && (
                  <option value={modelConfig.model?.trim() ?? ""} disabled>
                    {modelConfig.model?.trim() || (discoveryStatus === "loading" ? "正在读取模型…" : "暂无可选模型")}
                  </option>
                )}
                {discoveredModels.map(model => (
                  <option key={model.id} value={model.id}>
                    {model.name === model.id ? model.name : `${model.name} · ${model.id}`}
                  </option>
                ))}
              </select>
              <button
                aria-label="刷新模型"
                disabled={!validDiscoveryInput || discoveryStatus === "loading"}
                onClick={refreshModels}
                title="刷新模型"
                type="button"
              >
                <RefreshCw
                  className={discoveryStatus === "loading" ? "agenthub-model-discovery-spinner" : undefined}
                  size={15}
                />
              </button>
            </div>
            {discoveryMessage ? (
              <p
                aria-live="polite"
                className={`agenthub-model-discovery-status ${discoveryStatus === "error" ? "is-error" : ""}`}
                role={discoveryStatus === "error" ? "alert" : "status"}
              >
                {discoveryMessage}
              </p>
            ) : null}
          </div>
          <label>
            <span>API Key</span>
            <input
              aria-label="API Key"
              onChange={event => onConfigChange("apiKey", event.target.value)}
              placeholder="sk-..."
              type="password"
              value={modelConfig.apiKey ?? ""}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
