import {PictureList} from '../canvas/ReferencePictures';
import {ReferenceOrder} from '../canvas/ReferenceOrder';
import {seedanceReferenceLimit} from '@jarvis/runtime/videoStudio/browser';
import {mediaUsage} from './materialUsage';
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {VideoProject} from "@jarvis/runtime/videoStudio/browser";
import { ShieldCheck } from "lucide-react";
import "./toolActivity.css";
import type { PiToolApproval } from "../../../agent/tools/approvals";
import type { VideoStudioBridge } from "../../../videoStudioBridge";

function workflowScope(item:PiToolApproval, project?:VideoProject) {
  if(item.tool==='studio_libtv_generate'){
    const video=item.input.modelId?.startsWith('libtv-video-');
    let refs:unknown=[];
    if(seedanceReferenceLimit(item.input.modelId??'')){
      try{refs=JSON.parse(item.input.imageAssetIdsJson??'[]');}catch{refs=[];}
    }
    return <><p>LibTV · {item.input.modelId} · {video?'视频 1 段 · '+(item.input.duration||5)+' 秒':'图片 1 张'}</p>
      {Array.isArray(refs)&&refs.length>0&&<PictureList label="批准上传的图片" pictures={refs.map((id,i)=>{
        const asset=typeof id==='string'&&project?.id===item.projectId&&project.headRevision===item.baseRevision?project.assetIndex[id]:undefined;
        return {number:i+1,asset:asset?.kind==='image'?asset:undefined,uses:[]};
      })}/>}</>;
  }
  if(!project || project.id!==item.projectId || project.headRevision!==item.baseRevision)return;
  const batch=item.tool==='studio_workflow_start';
  if(!batch && !['studio_node_submit','studio_node_resume'].includes(item.tool))return;
  try {
    const ids=batch?JSON.parse(item.input.nodeIdsJson):[item.input.nodeId];
    if(!Array.isArray(ids)||!ids.length)return;
    const selected=project.graph.nodes.filter(n=>ids.includes(n.id));
    if(selected.length!==ids.length)return;
    const usage=mediaUsage(selected);
    const others=selected.filter(n=>!mediaUsage([n]).length).map(n=>n.title+' · '+(n.providerBinding?.modelId??'未指定型号'));
    return <><p>{batch?'整批':'本次'}共 {selected.length} 个节点，批准仅覆盖所列范围。</p>
      <ul>{[...usage,...others].map((text,index)=><li key={index}>{text}</li>)}</ul>
      {selected.filter(n=>n.params.continuousBoardId).map(n=><ReferenceOrder key={n.id} project={project} video={n} expanded/>)}</>;
  }catch{return;}
}

export function PiApprovalsPanel({ bridge, projectId, revision, active, requestId, project }: {
  project?:VideoProject;
  bridge: VideoStudioBridge; projectId: string; revision: string; active: boolean; requestId: string;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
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
    const tick=()=>{setNow(Date.now());void refresh();};
    const timer = setInterval(tick, 1000);
    window.addEventListener("focus",tick);
    document.addEventListener("visibilitychange",tick);
    return () => {
      disposed = true; generation.current++; clearInterval(timer);
      window.removeEventListener("focus",tick);
      document.removeEventListener("visibilitychange",tick);
    };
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
  const item=active ? pending.find(row=>row.requestId===requestId && row.projectId===projectId) : undefined;
  useEffect(()=>{
    const el=dialog.current;
    if(!el || !item)return;
    if(el.showModal) el.showModal(); else el.open=true;
    // Keyboard focus starts on the title. Enter in the composer cannot authorize a job.
    el.querySelector("h3")?.focus();
    return ()=>{el.close?.();};
  },[item?.id]);
  const feedback=<>
    {notice ? <p role="status">{notice}</p> : null}
    {queueError ? <p role="alert">{queueError}</p> : null}
    {decisionError ? <p role="alert">{decisionError}</p> : null}
  </>;
  if (!item) return queueError || decisionError || notice ?
    <section className="tool-approvals" aria-label="审批反馈">{feedback}</section> : null;

  const deadline=Date.parse(item.expiresAt);
  const seconds=Number.isFinite(deadline)?Math.max(0,Math.ceil((deadline-Math.max(now,Date.now()))/1000)):0;
  const scope=workflowScope(item,project);
  return createPortal(<dialog ref={dialog} key={item.id} aria-label="Pi 工具执行审批" className="tool-approvals studio-approval-dialog"
    onCancel={event=>{event.preventDefault();void decide(item,"reject");}}>
    <h3 tabIndex={-1}><ShieldCheck size={18}/>工具等待批准{pending.length>1&&<small>共 {pending.length} 项</small>}</h3>
    <div className="tool-approval-card">
      <strong>{item.label}</strong>
      {scope}
      {scope?<p>将发送对应提示词和参考素材。可能按实际用量计费，未批准不会提交。</p>:
        <p>批准仅限本次工具、参数和项目版本。生成或恢复任务可能产生费用。</p>}
      {["system_file_read", "system_path_list", "system_file_search"].includes(item.tool) && <p>批准后，读取或搜索到的工作区内容会发送给所选模型。</p>}
      <details open={item.tool!=="studio_workflow_start" || !scope}>
        <summary>执行参数 · {item.tool}</summary>
        <dl className="tool-arguments">{Object.entries(item.input).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
        <small>项目 {item.projectId} · 版本 {item.baseRevision}</small>
      </details>
      {feedback}
      {item.baseRevision !== revision && <p role="alert">画布已变化，不能批准旧快照。</p>}
    </div>
    <footer>
      <p className="tool-deadline">{seconds ? `审批剩余 ${seconds} 秒；超时不会执行。` : Number.isFinite(deadline) ? "审批已过期，不能批准；请重新提出请求。" : "当前服务未提供有效审批截止时间，不能批准。请重启最新版本后端。"}</p>
      <div className="tool-decisions">
        <button type="button" disabled={!!deciding} onClick={()=>void decide(item,"reject")}>拒绝</button>
        <button className="tool-approve" type="button" disabled={!!deciding || !seconds || item.baseRevision !== revision}
          onClick={()=>void decide(item,"approve")}>{deciding===item.id?"确认中…":"批准本次执行"}</button>
      </div>
    </footer>
  </dialog>,document.body);
}
