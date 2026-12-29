import { useEffect, useState } from 'react';
import type { StudioChatMessage } from '../../../projectDatabase';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { PiToolAudit } from '../../../agent/tools/systemTools';

export type ChatScope = {
  projectId:string;
  conversationId:string;
  messages:readonly Pick<StudioChatMessage,'id'|'role'|'localCommand'>[];
  activeRequest?:string;
  unavailable?:boolean;
};

const labels = new Map([
  ['completed','已完成'], ['failed','失败'], ['denied','已拒绝'], ['rejected','未通过'],
  ['cancelled','已停止等待'], ['approval_expired','审批过期'], ['running','记录为执行中'],
  ['awaiting_approval','记录为待审批'], ['not_connected','未接入'], ['validating','记录为校验中']
]);

function summarize(rows:PiToolAudit[],projectId:string,requestId:string) {
  // SQLite returns newest first. Never render arguments, tool output or execution links here.
  const seen = new Set<string>();
  const counts = new Map<string,number>();
  for (const row of rows) {
    if (!row.id || row.requestId!==requestId || seen.has(row.id) ||
        (row.execution && row.execution.projectId!==projectId)) continue;
    seen.add(row.id);
    const label = labels.get(row.status) ?? '其他状态';
    counts.set(label,(counts.get(label)??0)+1);
  }
  if (!seen.size) return '暂无已归档的工具记录。';
  return '工具调用 '+seen.size+' 次 · '+Array.from(counts,([label,n])=>label+' '+n).join(' · ');
}

function ToolSnapshot({projectId,requestId,bridge}:{
  projectId:string;requestId:string;bridge?:VideoStudioBridge;
}) {
  const [refresh,setRefresh] = useState(0);
  const [summary,setSummary] = useState('');
  useEffect(()=>{
    if (!bridge?.loadToolHistory) return;
    let closed = false;
    setSummary('');
    void (async()=>{
      try {
        const rows = await bridge.loadToolHistory!({projectId,requestId});
        if (!closed) setSummary(summarize(rows,projectId,requestId));
      } catch {
        if (!closed) setSummary('读取失败，工具状态未知。');
      }
    })();
    return ()=>{closed=true;};
  },[bridge,projectId,requestId,refresh]);
  if (!bridge?.loadToolHistory) return <small>当前环境无法读取工具记录。</small>;
  return <div>
    <p role="status">{summary||'正在读取本地记录…'}</p>
    <button type="button" disabled={!summary} onClick={()=>setRefresh(n=>n+1)}>刷新记录</button>
  </div>;
}

export function ChatTaskProgress({scope,projectId,bridge}:{
  scope:ChatScope;projectId:string;bridge?:VideoStudioBridge;
}) {
  const [choice,choose] = useState('');
  if (scope.projectId!==projectId) return null;
  const ids = scope.messages.filter(m=>m.role==='user'&&!m.localCommand&&/^(pi_request_|iteration_)/.test(m.id))
    .slice(-10).reverse().map(m=>m.id);
  const selected = ids.includes(choice) ? choice : ids[0];
  return <section aria-label="对话任务">
    <div><strong>对话任务</strong><small>当前会话 · 最近 10 轮 Agent 请求</small></div>
    {scope.unavailable ? <small>当前会话记录暂不可用。</small> : !selected ?
      <small>当前会话没有可核对的 Agent 请求。</small> : <>
        <div>
          <select aria-label="对话任务轮次" value={selected} onChange={e=>choose(e.target.value)}>
            {ids.map((id,i)=><option key={id} value={id}>
              {i?'前 '+i+' 轮':'最近一轮'} · {id.startsWith('iteration_')?'建模优化':'项目对话'}
              {scope.activeRequest===id?' · 请求中':''}
            </option>)}
          </select>
        </div>
        <ToolSnapshot key={JSON.stringify([projectId,scope.conversationId,selected])}
          bridge={bridge} projectId={projectId} requestId={selected}/>
        <small>只读本地归档。工具完成不代表生成成功，未归档的进度请查看对话。</small>
      </>}
  </section>;
}
