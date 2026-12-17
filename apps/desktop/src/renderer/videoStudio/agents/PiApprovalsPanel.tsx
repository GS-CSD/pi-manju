import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import "./toolActivity.css";
import type { PiToolApproval } from "../../../agent/tools/approvals";
import type { VideoStudioBridge } from "../../../videoStudioBridge";

export function PiApprovalsPanel({ bridge, projectId, revision, active, requestId }: {
  bridge: VideoStudioBridge; projectId: string; revision: string; active: boolean; requestId: string;
}) {
  const [pending, setPending] = useState<PiToolApproval[]>([]);
  const [queueError, setQueueError] = useState("");
  const [decisionError, setDecisionError] = useState("");
  const [notice, setNotice] = useState("");
  const [deciding, setDeciding] = useState("");
  const [now, setNow] = useState(Date.now());
  const generation = useRef(0), decisionLock = useRef("");
  const settled = useRef(new Set<string>());
  useEffect(() => { setNotice(""); }, [bridge, projectId, requestId]);
  useEffect(() => {
    const current = ++generation.current;
    setPending([]); setQueueError(""); setDecisionError(""); setDeciding(""); decisionLock.current = ""; settled.current.clear(); setNow(Date.now());
    if (!active || !bridge.getPiToolApprovals || !bridge.resolvePiToolApproval) return;
    let loading = false, disposed = false;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const rows = await bridge.getPiToolApprovals!(projectId);
        if (!disposed && current === generation.current) {
          setPending(rows.filter(row => row.requestId === requestId && row.projectId === projectId && !settled.current.has(row.id)));
          setQueueError("");
        }
      } catch { if (!disposed && current === generation.current) setQueueError("审批队列读取失败，可停止本轮后重试。"); }
      finally { loading = false; }
    };
    void refresh();
    const timer = setInterval(() => { setNow(Date.now()); void refresh(); }, 1000);
    return () => { disposed = true; generation.current++; clearInterval(timer); };
  }, [active, bridge, projectId, requestId]);
  async function decide(item: PiToolApproval, decision: "approve" | "reject") {
    if (decisionLock.current || !active || item.requestId !== requestId || item.projectId !== projectId) return;
    const deadline = Date.parse(item.expiresAt);
    if (decision === "approve" && (!Number.isFinite(deadline) || deadline <= Date.now() || item.baseRevision !== revision)) { setDecisionError("审批已过期或画布已变化，不能批准；请重新提出请求。"); return; }
    const current = generation.current;
    decisionLock.current = item.id; setDeciding(item.id); setDecisionError(""); setNotice("");
    try {
      await bridge.resolvePiToolApproval!({ id: item.id, projectId, baseRevision: revision, decision });
      if (current !== generation.current) return;
      settled.current.add(item.id);
      setPending(rows => rows.filter(row => row.id !== item.id));
      setNotice(decision === "approve" ? "已批准本次请求，Agent 将继续执行。是否成功请查看执行记录。" : "已拒绝本次请求，这次工具不会执行。Agent 将收到拒绝结果。");
    } catch { if (current === generation.current) setDecisionError("审批可能已过期、画布已变化或服务不可用。请查看执行记录；不要把确认失败当作操作未执行。"); }
    finally { if (current === generation.current) { decisionLock.current = ""; setDeciding(""); } }
  }
  if (!pending.length && !queueError && !decisionError && !notice) return null;
  return <section className="tool-approvals" aria-label="Pi 工具执行审批">
    <h3><ShieldCheck size={16}/>{pending.length ? "工具等待批准" : "审批反馈"}{pending.length>1&&<small>{pending.length} 项</small>}</h3>
    {pending.length ? <p>批准仅限本次工具、参数和项目版本。生成或恢复任务可能产生费用。</p> : null}
    {pending.some(item => ["system_file_read", "system_path_list", "system_file_search"].includes(item.tool)) ? <p>批准后，读取或搜索到的工作区内容会发送给所选模型。</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {queueError ? <p role="alert">{queueError}</p> : null}
    {decisionError ? <p role="alert">{decisionError}</p> : null}
    {pending.map(item => {
      const deadline = Date.parse(item.expiresAt), seconds = Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
      return <div className="tool-approval-card" key={item.id}>
        <strong>{item.label}</strong><code>{item.tool}</code>
        <dl className="tool-arguments">{Object.entries(item.input).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        <small>项目 {item.projectId} · 版本 {item.baseRevision}</small>
        <p className="tool-deadline">{seconds ? `审批剩余 ${seconds} 秒；超时不会执行。` : Number.isFinite(deadline) ? "审批已过期，不能批准；请重新提出请求。" : "当前服务未提供有效审批截止时间，不能批准。请重启最新版本后端。"}</p>
        {item.baseRevision !== revision ? <p role="alert">画布已变化，不能批准旧快照。</p> : null}
        <div className="tool-decisions"><button className="tool-approve" type="button" disabled={!!deciding || !seconds || item.baseRevision !== revision} onClick={() => void decide(item, "approve")}>{deciding === item.id ? "确认中…" : "批准本次执行"}</button>
        <button type="button" disabled={!!deciding} onClick={() => void decide(item, "reject")}>拒绝</button></div>
      </div>;
    })}
  </section>;
}
