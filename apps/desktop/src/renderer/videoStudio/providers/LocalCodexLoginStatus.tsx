import { useEffect, useState } from 'react';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { LocalCodexLogin } from '../../../agent/pi/localCodexLogin';

const labels: Record<LocalCodexLogin,string> = {
  chatgpt:'已检测到 ChatGPT 登录', 'api-key':'Codex 使用 API Key', 'signed-out':'Codex 未登录',
  unavailable:'未找到 Codex CLI', unknown:'暂时无法核实'
};
export function LocalCodexLoginStatus({bridge,onLinked}:{bridge?:VideoStudioBridge;onLinked?:(id:string)=>Promise<void>}) {
  const [last,setLast]=useState<LocalCodexLogin>();
  const [failed,setFailed]=useState(false);
  const [ticket,setTicket]=useState<{confirmationId:string;accountHint:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!ticket)return;
    const timeout=setTimeout(()=>{setTicket(undefined);setError('确认已过期，请重新核实。');},120000);
    return ()=>clearTimeout(timeout);
  },[ticket]);
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    if(!bridge?.getLocalCodexLogin)return;
    let live=true, pending=false;
    async function check(){
      if(!live||pending||document.hidden)return;
      pending=true;
      try {
        const value=await bridge!.getLocalCodexLogin!();
        if(live){
          if(value!=='chatgpt')setTicket(undefined);
          setFailed(value==='unknown');
          if(value!=='unknown')setLast(value);
        }
      }catch{if(live)setFailed(true);}
      finally{pending=false;}
    }
    void check();
    const timer=setInterval(check,30000);
    window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);};
  },[bridge,refresh]);
  if(!bridge?.getLocalCodexLogin)return null;
  return <section className="local-codex-status" aria-label="本机 Codex 登录状态">
    <div><strong>本机 Codex</strong><span role="status">{failed?'暂时无法核实'+(last?' · 上次：'+labels[last]:''):last?labels[last]:'正在检测…'}</span></div>
    <button type="button" onClick={()=>setRefresh(n=>n+1)}>重新检测</button>
    {last==='chatgpt'&&!failed&&bridge.prepareLocalCodexLink&&bridge.linkLocalCodexAccount&&onLinked&&
      <div className="local-codex-link">
        {ticket ? <>
          <span>允许 Studio 使用此设备上当前 Codex 账号的订阅额度？账号标识 {ticket.accountHint}</span>
          <button type="button" disabled={busy} onClick={async()=>{
            setBusy(true);setError('');
            try{const row=await bridge.linkLocalCodexAccount!(ticket.confirmationId);await onLinked(row.id);}
            catch{setError('账号状态已变化或确认已过期，请重新核实。');}
            finally{setTicket(undefined);setBusy(false);}
          }}>确认连接此账号</button>
          <button type="button" disabled={busy} onClick={()=>setTicket(undefined)}>取消</button>
        </> : <button type="button" disabled={busy} onClick={async()=>{
          setBusy(true);setError('');
          try{setTicket(await bridge.prepareLocalCodexLink!());}
          catch{setError('无法核实可复用的本机授权，请在 Codex 更新登录，或使用下方独立登录。');}
          finally{setBusy(false);}
        }}>连接已有登录</button>}
      </div>}
    {error&&<small role="alert">{error}</small>}
  </section>;
}
