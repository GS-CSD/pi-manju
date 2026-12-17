import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Copy, X } from "lucide-react";
import type { ProductionOutputView, ProductionStageStatus, ProductionStageView } from "./productionStages";

const TERMINAL_STATUSES = new Set<ProductionStageStatus>(["succeeded", "failed", "cancelled"]);
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function usesMobileProductionCommand(): boolean {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(max-width: 759px)").matches
    : window.innerWidth < 760;
}

function isTabbable(element: HTMLElement, panel: HTMLElement): boolean {
  if (
    (element.classList.contains("production-back-command") && !usesMobileProductionCommand()) ||
    (element.classList.contains("production-close-command") && usesMobileProductionCommand())
  ) {
    return false;
  }
  let current: HTMLElement | null = element;
  while (current) {
    if (current.hidden || current.hasAttribute("inert") || current.getAttribute("aria-hidden") === "true") {
      return false;
    }
    const style = getComputedStyle(current);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.contentVisibility === "hidden"
    ) {
      return false;
    }
    if (current === panel) {
      break;
    }
    current = current.parentElement;
  }
  return true;
}

const STATUS_LABEL: Record<ProductionStageStatus, string> = {
  waiting: "等待",
  queued: "排队",
  running: "运行中",
  retrying: "重试中",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消"
};

type ProductionFloorProps = {
  stages: readonly ProductionStageView[];
  workflowOutputs?: readonly ProductionOutputView[];
  onClose(): void;
};

function preferredStageId(stages: readonly ProductionStageView[]): string {
  return stages.find(stage => stage.status === "running" || stage.status === "retrying")?.id ?? stages.at(-1)?.id ?? "";
}

function diagnosticOutput(output: ProductionOutputView): string {
  return `- id=${output.id}; title=${output.title}; kind=${output.kind ?? "未提供"}; url=${output.url ?? "未提供"}`;
}

function buildDiagnostics(
  stages: readonly ProductionStageView[],
  workflowOutputs: readonly ProductionOutputView[]
): string {
  const stageSections = stages.map((stage, index) => {
    const lines = [
      `Stage ${index + 1}`,
      `ID: ${stage.id}`,
      `Title: ${stage.title}`,
      `Status: ${stage.status} (${STATUS_LABEL[stage.status]})`,
      `Agent: ${stage.agentName}`,
      `Operation: ${stage.operationId ?? "未提供"}`,
      `Model: ${stage.modelId ?? "未提供"}`,
      `Connection: ${stage.connectionName ?? "未提供"}`
    ];
    if (stage.attempts > 0) {
      lines.push(`Attempts: ${stage.attempts}`);
    }
    if (stage.startedAt) {
      lines.push(`Started: ${stage.startedAt}`);
    }
    if (stage.finishedAt) {
      lines.push(`Finished: ${stage.finishedAt}`);
    }
    if (stage.inputSummary) {
      lines.push(`Input: ${stage.inputSummary}`);
    }
    if (stage.providerProgressPercent !== undefined) {
      lines.push(`Progress: ${stage.providerProgressPercent}%`);
    }
    if (stage.completedItems !== undefined || stage.totalItems !== undefined) {
      lines.push(`Items: ${stage.completedItems ?? "未提供"} / ${stage.totalItems ?? "未提供"}`);
    }
    if (stage.outputArtifacts.length > 0) {
      lines.push("Stage outputs:", ...stage.outputArtifacts.map(diagnosticOutput));
    }
    if (stage.events.length > 0) {
      lines.push("Events:", ...stage.events.map(event => `- ${event.at} ${event.summary}`));
    }
    return lines.join("\n");
  });
  if (workflowOutputs.length > 0) {
    stageSections.push(["Workflow outputs:", ...workflowOutputs.map(diagnosticOutput)].join("\n"));
  }
  return stageSections.join("\n\n");
}

function OutputList({ outputs }: { outputs: readonly ProductionOutputView[] }): JSX.Element {
  return (
    <div className="production-output-list">
      {outputs.map(output => (
        <div className="production-output" key={output.id}>
          <strong>{output.title}</strong>
          <span>{output.kind ?? "类型未提供"}</span>
          {output.url ? (
            <a href={output.url} rel="noreferrer" target="_blank">
              {output.url}
            </a>
          ) : (
            <span>未提供 URL</span>
          )}
        </div>
      ))}
    </div>
  );
}

export function ProductionFloor({ stages, workflowOutputs = [], onClose }: ProductionFloorProps): JSX.Element {
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const [selectedId, setSelectedId] = useState(() => preferredStageId(stages));
  const [copyFeedback, setCopyFeedback] = useState<"success" | "error">();
  const selected = stages.find(stage => stage.id === selectedId) ?? stages.find(stage => stage.id === preferredStageId(stages));
  const isLive = stages.some(stage => !TERMINAL_STATUSES.has(stage.status));
  const counts = useMemo(
    () =>
      stages.reduce<Record<ProductionStageStatus, number>>(
        (result, stage) => ({ ...result, [stage.status]: result[stage.status] + 1 }),
        { waiting: 0, queued: 0, running: 0, retrying: 0, succeeded: 0, failed: 0, cancelled: 0 }
      ),
    [stages]
  );
  const diagnostics = useMemo(
    () => buildDiagnostics(stages, workflowOutputs),
    [stages, workflowOutputs]
  );
  const diagnosticsRef = useRef(diagnostics);
  diagnosticsRef.current = diagnostics;
  const canCopyDiagnostics =
    stages.length > 0 && typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function";

  const copyDiagnostics = async (): Promise<void> => {
    if (!canCopyDiagnostics) {
      return;
    }
    setCopyFeedback(undefined);
    const copiedDiagnostics = diagnostics;
    try {
      await navigator.clipboard.writeText(copiedDiagnostics);
      if (diagnosticsRef.current === copiedDiagnostics) {
        setCopyFeedback("success");
      }
    } catch {
      if (diagnosticsRef.current === copiedDiagnostics) {
        setCopyFeedback("error");
      }
    }
  };

  useEffect(() => {
    setCopyFeedback(undefined);
  }, [diagnostics]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    setSelectedId(current => (stages.some(stage => stage.id === current) ? current : preferredStageId(stages)));
  }, [stages]);

  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (usesMobileProductionCommand() ? backRef.current : closeRef.current)?.focus();
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const panel = panelRef.current;
      const focusable = panel
        ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(element => isTabbable(element, panel))
        : [];
      const first = focusable.at(0);
      const last = focusable.at(-1);
      if (!first || !last) {
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panelRef.current?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      openerRef.current?.focus();
    };
  }, []);

  return (
    <aside
      aria-label="生产车间"
      aria-modal={false}
      className="agenthub-context-panel production-floor"
      ref={panelRef}
      role="dialog"
    >
      <header>
        <div className="production-floor-heading">
          <span aria-hidden="true">PF</span>
          <div>
            <strong>生产车间</strong>
            <small>{isLive ? "实时执行视图" : "制作记录"}</small>
          </div>
        </div>
        <button
          aria-label="返回任务"
          className="production-back-command"
          onClick={onClose}
          ref={backRef}
          title="返回任务"
          type="button"
        >
          <ArrowLeft size={16} />
          <span>返回</span>
        </button>
        <button
          aria-label="关闭生产车间"
          className="production-close-command"
          onClick={onClose}
          ref={closeRef}
          title="关闭生产车间"
          type="button"
        >
          <X size={16} />
        </button>
      </header>

      <dl aria-label="生产状态摘要" aria-live="polite" className="production-summary">
        <div>
          <dt>已完成</dt>
          <dd>{counts.succeeded}</dd>
        </div>
        <div>
          <dt>运行中</dt>
          <dd>{counts.running}</dd>
        </div>
        <div>
          <dt>等待</dt>
          <dd>{counts.waiting + counts.queued}</dd>
        </div>
        <div>
          <dt>重试</dt>
          <dd>{counts.retrying}</dd>
        </div>
        <div>
          <dt>失败</dt>
          <dd>{counts.failed}</dd>
        </div>
        <div>
          <dt>已取消</dt>
          <dd>{counts.cancelled}</dd>
        </div>
      </dl>

      <div className="production-body">
        <ol aria-label="生产阶段" className="production-stages">
          {stages.map((stage, index) => (
            <li className={`status-${stage.status}${selected?.id === stage.id ? " selected" : ""}`} key={stage.id}>
              <button aria-pressed={selected?.id === stage.id} onClick={() => setSelectedId(stage.id)} type="button">
                <span aria-hidden="true">{stage.status === "succeeded" ? "✓" : index + 1}</span>
                <span>
                  <strong>{stage.title}</strong>
                  <small>
                    {stage.agentName} · {STATUS_LABEL[stage.status]}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ol>

        {selected ? (
          <section className="production-detail">
            <span>当前工位</span>
            <h2>{selected.title}</h2>
            <p>{selected.inputSummary ?? "未提供输入摘要"}</p>
            {selected.providerProgressPercent === undefined ? null : (
              <div className="production-provider-progress">
                <progress aria-label="供应商进度" max="100" value={selected.providerProgressPercent} />
                <span>{selected.providerProgressPercent}%</span>
              </div>
            )}
            <dl>
              <div>
                <dt>Agent</dt>
                <dd>{selected.agentName}</dd>
              </div>
              <div>
                <dt>操作</dt>
                <dd>{selected.operationId ?? "未提供"}</dd>
              </div>
              <div>
                <dt>模型</dt>
                <dd>{selected.modelId ?? "未提供"}</dd>
              </div>
              <div>
                <dt>连接</dt>
                <dd>{selected.connectionName ?? "未提供"}</dd>
              </div>
              <div>
                <dt>状态</dt>
                <dd>{STATUS_LABEL[selected.status]}</dd>
              </div>
              <div>
                <dt>尝试</dt>
                <dd>{selected.attempts > 0 ? selected.attempts : "未提供"}</dd>
              </div>
              {selected.startedAt ? (
                <div>
                  <dt>开始时间</dt>
                  <dd>{selected.startedAt}</dd>
                </div>
              ) : null}
              {selected.finishedAt ? (
                <div>
                  <dt>完成时间</dt>
                  <dd>{selected.finishedAt}</dd>
                </div>
              ) : null}
              {selected.completedItems !== undefined && selected.totalItems !== undefined ? (
                <div>
                  <dt>完成项</dt>
                  <dd>{selected.completedItems} / {selected.totalItems}</dd>
                </div>
              ) : selected.completedItems !== undefined ? (
                <div>
                  <dt>已完成项</dt>
                  <dd>{selected.completedItems}</dd>
                </div>
              ) : selected.totalItems !== undefined ? (
                <div>
                  <dt>总项</dt>
                  <dd>{selected.totalItems}</dd>
                </div>
              ) : null}
            </dl>
            {selected.outputArtifacts.length > 0 ? (
              <section aria-label="阶段输出" className="production-outputs">
                <strong>阶段输出</strong>
                <OutputList outputs={selected.outputArtifacts} />
              </section>
            ) : null}
          </section>
        ) : null}
      </div>

      {workflowOutputs.length > 0 ? (
        <section aria-label="工作流输出" className="production-workflow-outputs">
          <strong>工作流输出</strong>
          <OutputList outputs={workflowOutputs} />
        </section>
      ) : null}

      <footer>
        <strong>{isLive ? "实时事件" : "执行事件"}</strong>
        <div aria-label="阶段事件" className="production-events">
          {selected?.events.map(event => (
            <p key={`${event.at}_${event.summary}`}>
              <time>{event.at}</time>
              <span>{event.summary}</span>
            </p>
          ))}
        </div>
        {stages.length > 0 ? (
          <button disabled={!canCopyDiagnostics} onClick={() => void copyDiagnostics()} type="button">
            <Copy size={14} />
            复制诊断信息
          </button>
        ) : null}
        {copyFeedback === "success" ? <p role="status">诊断信息已复制</p> : null}
        {copyFeedback === "error" ? <p role="alert">复制失败，请检查剪贴板权限。</p> : null}
      </footer>
    </aside>
  );
}
