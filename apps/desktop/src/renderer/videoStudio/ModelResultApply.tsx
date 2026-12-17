import { useRef, useEffect, useState } from "react";
export function ModelResultApply({ jobId, disabled, apply }: { jobId: string; disabled: boolean; apply(): Promise<void> }) {
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const pending=useRef(false),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  return <section className="studio-node-execution" aria-label="模型结果回填"><strong>原GLB结果回填</strong><small>只读取并校验原成功任务 {jobId} 的文件；不提交生成或渲染。任务未成功、源图变化或文件损坏会拒绝。</small><button type="button" disabled={disabled||busy} onClick={()=>{if(pending.current)return;pending.current=true;setBusy(true);setError("");void apply().catch(e=>{if(mounted.current)setError(e instanceof Error?e.message:"回填失败")}).finally(()=>{pending.current=false;if(mounted.current)setBusy(false)})}}>{busy?"核验原GLB…":"核验并应用原GLB结果（不生成）"}</button>{error&&<p role="alert">{error}</p>}</section>;
}
