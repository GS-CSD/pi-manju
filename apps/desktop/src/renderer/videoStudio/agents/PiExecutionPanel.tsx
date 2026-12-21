import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, CircleAlert, Clock3, LoaderCircle, Wrench } from "lucide-react";
import "./toolActivity.css";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { PiToolAudit, PiToolExecutionRef } from "../../../agent/tools/systemTools";
import { piToolErrorMessage } from "../../../agent/tools/errors";
const statuses: Record<string, string> = { validating: "校验参数", awaiting_approval: "等待你的批准", approval_expired: "审批已过期 · 工具未执行", running: "执行中", completed: "已完成", failed: "执行失败", denied: "已拒绝", cancelled: "已停止等待", unknown_tool: "未知工具", not_connected: "当前环境未接入", approval_not_connected: "审批执行链未接入", user_only: "仅用户控制面", rejected: "已拒绝" };

export function PiExecutionPanel({ bridge, requestId, active, onExecution, engine = "pi" }: { engine?: "pi"|"codex"|"dsh"; bridge: VideoStudioBridge; requestId: string; active: boolean; onExecution?(execution: PiToolExecutionRef): void }) {
  const notify = useRef(onExecution); notify.current = onExecution;
  const delivered = useRef(new Set<string>());
  useEffect(() => { delivered.current.clear(); }, [bridge, requestId]);
  const [reconnect,setReconnect]=useState<{attempt:number;limit:number;stage?:string;delayMs?:number}>();
  useEffect(()=>{
    setReconnect(undefined);
    if(!active || engine!=="codex" || !requestId || !bridge.getCodexReconnect)return;
    let closed=false, polling=false;
    const refresh=async()=>{
      if(polling)return;
      polling=true;
      try{
        const status=await bridge.getCodexReconnect!(requestId);
        if(!closed)setReconnect(status);
      }catch{if(!closed)setReconnect(undefined);}
      finally{polling=false;}
    };
    void refresh();
    const timer=setInterval(refresh,750);
    return ()=>{closed=true;clearInterval(timer);};
  },[bridge,requestId,active,engine]);
  const [rows, setRows] = useState<PiToolAudit[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { setRows([]); setError(""); }, [bridge, requestId]);
  useEffect(() => {
    let disposed = false, loading = false;
    if (!requestId || !bridge.getPiToolAudit) return;
    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await bridge.getPiToolAudit!(requestId);
        if (!disposed) {
          const rows = result.filter(row => row.requestId === requestId);
          setRows(previous => previous.length === rows.length && rows.every((row, i) =>
            row.id === previous[i].id && row.status === previous[i].status &&
            row.timestamp === previous[i].timestamp && row.archiveFailed === previous[i].archiveFailed &&
            row.durationMs === previous[i].durationMs && row.outputSummary === previous[i].outputSummary &&
            row.inputSummary === previous[i].inputSummary) ? previous : rows);
          setError("");
          for (const row of rows) if (row.execution && !delivered.current.has(row.id)) {
            delivered.current.add(row.id); notify.current?.(row.execution);
          }
        }
      } catch { if (!disposed) setError("执行记录读取失败；不能据此判断任务未执行。"); }
      finally { loading = false; }
    };
    void refresh();
    const interval = active ? setInterval(() => void refresh(), 1000) : undefined;
    const finalRefresh = !active ? setTimeout(() => void refresh(), 500) : undefined;
    return () => { disposed = true; clearInterval(interval); clearTimeout(finalRefresh); };
  }, [bridge, requestId, active]);
  const stage=reconnect?.stage==="resume"?"自动续跑":reconnect?.stage==="capacity"?"模型繁忙，等待重试":
    reconnect?.stage==="rate"?"短期限流，等待重试":"正在重连";
  const progress=active && reconnect ? <p className="tool-deadline" role="status">Codex {stage} · {reconnect.attempt}/{reconnect.limit}
    {reconnect.delayMs ? " · 本次等待 "+Math.ceil(reconnect.delayMs/1000)+" 秒" : ""}，保留当前对话，不重放已完成的工具。</p> : null;
  if (!rows.length && !error) return progress;
  const completed=rows.filter(row=>row.status==="completed").length;
  const failures=rows.filter(row=>row.status==="failed").length;
  return <>{progress}<details className="tool-activity" open={active} aria-label={`${engine === "dsh" ? "DSH" : engine === "codex" ? "Codex" : "Pi"} 工具执行记录`}>
    <summary><Wrench size={15} aria-hidden="true"/><strong>本轮工具执行 · {rows.length} 次调用</strong>
      {completed>0 && <small className="tool-success">已完成 {completed}</small>}
      {failures>0&&<small className="tool-fault">{failures} 次失败</small>}<ChevronDown className="tool-chevron" size={15}/></summary>
    {error && <p role="alert">{error}</p>}
    <ToolEventRows rows={rows}/>

    <small className="tool-note">耗时含审批等待。停止等待不代表已开始的操作已撤销。</small>
  </details></>;
}

function ToolEventRows({rows}:{rows:PiToolAudit[]}) {
  return <ol className="tool-events">{rows.map(row=>{
      const waiting=row.status==="awaiting_approval", working=["running","validating"].includes(row.status);
      const Icon=working?LoaderCircle:waiting?Clock3:row.status==="completed"?Check:CircleAlert;
      const tone=working?"working":waiting?"waiting":row.status==="completed"?"done":"attention";
      return <li key={row.id} className={`tool-event ${tone}`}>
        <span className="tool-marker"><Icon size={14} aria-hidden="true"/></span>
        <div className="tool-event-body">
          <strong>{row.label||row.tool}</strong>
          <div className="tool-event-meta"><span>{statuses[row.status]??"状态未知"}</span>
            {row.durationMs!==undefined&&<small title="含审批等待">{row.durationMs<1000?`${row.durationMs} ms`:`${(row.durationMs/1000).toFixed(1)} 秒`}</small>}
          </div>
          {row.label&&<code>{row.tool}</code>}
          {(row.inputSummary||row.outputSummary)&&<dl className="tool-call-summary">
            <dt>输入</dt><dd>{row.inputSummary??"未留存"}</dd>
            <dt>输出</dt><dd>{row.outputSummary??(waiting?"等待审批":working?"等待工具返回":"未留存")}</dd>
          </dl>}
          {row.archiveFailed&&<p className="tool-fault">本次执行记录未能保存。</p>}
          {row.failureCode&&<p className="tool-fault">{piToolErrorMessage(row.failureCode)??row.failureCode}</p>}
          {row.failureIssues?.length ? <ul className="tool-issues">{row.failureIssues.map((issue,index)=>
            <li key={index}><code>{issue.path}</code> {issue.message}</li>)}</ul>:null}
        </div>
      </li>;
    })}</ol>;
}

/** Read-only past calls. Never attach execution refs or restore an approval prompt. */
export function HistoricalToolActivity({bridge,projectId,requestId}:{bridge:VideoStudioBridge;projectId:string;requestId:string}) {
  const [open,setOpen]=useState(false);
  const [rows,setRows]=useState<PiToolAudit[]>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    if(!open||!bridge.loadToolHistory)return;
    let live=true;
    setError(false);setRows(undefined);
    bridge.loadToolHistory({projectId,requestId}).then(result=>{
      if(live)setRows(result.filter(row=>row.requestId===requestId));
    }).catch(()=>{if(live)setError(true)});
    return ()=>{live=false};
  },[bridge,open,projectId,requestId]);
  return <details className="tool-activity" aria-label="历史工具记录" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><Wrench size={15}/><strong>查看本轮工具记录{rows?.length ? ` · ${rows.length} 次` : ""}</strong><ChevronDown className="tool-chevron" size={15}/></summary>
    {open&&(error?<p role="alert">读取失败，请收起后重试。</p>:!rows?<p role="status">正在读取…</p>:rows.length?<ToolEventRows rows={rows}/>:<p>没有已留存的调用记录。</p>)}
  </details>;
}
