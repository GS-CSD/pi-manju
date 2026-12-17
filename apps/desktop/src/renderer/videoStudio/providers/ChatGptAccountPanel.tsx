import { AccountModels } from './cindy/ProviderRoutes';
import type { PiStudioModel } from '../../../agent/pi/agentService';
import { useEffect, useState } from 'react';
import { Check, UserRound, UsersRound, Plus } from 'lucide-react';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { ChatGptAccountState } from '../../../agent/pi/chatGptAccount';

import { LocalCodexLoginStatus } from './LocalCodexLoginStatus';
import type { SubscriptionAccount } from '../../../agent/pi/subscriptionAccounts';

type Props={models?:PiStudioModel[];bridge?:VideoStudioBridge;onChanged?:()=>void};
export function ChatGptAccountPanel({bridge,onChanged,models=[]}:Props) {
  const [rows,setRows]=useState<SubscriptionAccount[]>([]);
  const [selected,setSelected]=useState('studio-chatgpt');
  const [name,setName]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let live=true;
    bridge?.listChatGptAccounts?.().then(value=>{
      if(live){setRows(value);setSelected(value.find(account=>account.source==='local-codex' && account.linked)?.id??value[0]?.id??'');}
    }).catch(()=>{if(live)setError('读取账号列表失败。');});
    return ()=>{live=false};
  },[bridge]);
  async function mutate(change:()=>Promise<string|undefined>) {
    if(busy)return;
    setBusy(true);setError('');
    try{
      const nextId=await change();
      const accounts=await bridge!.listChatGptAccounts!();
      setRows(accounts);setSelected(nextId??accounts[0]?.id??'');onChanged?.();
    }catch{setError('账号变更失败，请检查名称和当前授权状态。');}
    finally{setBusy(false);}
  }
  const row=rows.find(a=>a.id===selected);
  const visible=models.filter(m=>m.provider===selected);
  return <section className="studio-provider-form subscription-manager" aria-label="ChatGPT 订阅账号管理">
    <LocalCodexLoginStatus bridge={bridge} onLinked={id=>mutate(async()=>id)}/>
    <div className="subscription-groups" aria-label="选择账号">
      {[false,true].map(pooled=>{
        const members=rows.filter(a=>a.pooled===pooled);
        if(!members.length)return null;
        const Icon=pooled?UsersRound:UserRound;
        return <section key={String(pooled)} aria-label={pooled?'账号池成员':'独立账号'}>
          <h4>{pooled?'账号池成员':'独立账号'}</h4>
          <div className="subscription-cards">{members.map(a=>
            <button key={a.id} type="button" aria-label={a.name} aria-pressed={selected===a.id} disabled={busy} onClick={()=>setSelected(a.id)}>
              <Icon size={16}/><span>{a.name}</span>{selected===a.id&&<Check size={15}/>}
            </button>)}</div>
        </section>;
      })}
    </div>
    <details className="cy-extra-account" open={rows.length===0 || undefined}>
      <summary><Plus size={14}/>添加独立账号</summary>
    <form className="subscription-add" onSubmit={e=>{e.preventDefault();if(name.trim())void mutate(async()=>{const added=await bridge!.addChatGptAccount!(name.trim());setName('');return added.id;});}}>
      <label>新账号名称<input maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="例如：工作账号"/></label>
      <button type="submit" disabled={busy||!name.trim()||!bridge?.addChatGptAccount}>确认添加</button>
    </form>
    </details>
    {row && <AccountDetails key={row.id} row={row} bridge={bridge} onChanged={onChanged} disabled={busy}
      onSave={(name,pooled)=>mutate(async()=>{await bridge!.updateChatGptAccount!({...row,name,pooled});return row.id;})}
      onRemove={()=>mutate(async()=>{await bridge!.removeChatGptAccount!(row.id);return undefined;})}/>}
    {error&&<p role="alert">{error}</p>}
    {visible.length>0 && <AccountModels models={visible} refresh={onChanged} brand="chatgpt-subscription"/>}
    <p>Codex Image 可在分镜首帧和图片节点中选择，生图取决于账号权限和额度。</p>
  </section>;
}

function AccountDetails({row,bridge,onChanged,onSave,onRemove,disabled}:Props & {
  row:SubscriptionAccount;disabled:boolean;onSave:(name:string,pooled:boolean)=>Promise<void>;onRemove:()=>Promise<void>
}) {
  const [name,setName]=useState(row.name);
  const native=row.source==='local-codex';
  const [remove,setRemove]=useState(false);
  const [state,setState]=useState<ChatGptAccountState>();
  const [busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let live=true;
    let timer:ReturnType<typeof setTimeout>;
    let pending=false;
    let previous:ChatGptAccountState["phase"]|undefined;
    async function poll() {
      if(!live||pending)return;
      clearTimeout(timer);
      if(document.hidden)return;
      pending=true;
      try {
        const next=await bridge?.getChatGptAccount?.(row.id);
        if(!live || !next)return;
        setState(next);
        if(previous!==undefined && previous!==next.phase)onChanged?.();
        previous=next.phase;
      } catch {if(live)setState({phase:'failed'});}
      finally {pending=false;if(live)timer=setTimeout(poll,previous==='connecting'?1200:30000);}
    }
    void poll();
    window.addEventListener('focus',poll);document.addEventListener('visibilitychange',poll);
    return ()=>{live=false;clearTimeout(timer);window.removeEventListener('focus',poll);document.removeEventListener('visibilitychange',poll);};
  },[bridge,refresh,onChanged,row.id]);
  async function act(action: ((id:string)=>Promise<ChatGptAccountState>) | undefined) {
    if(!action||busy)return;
    setBusy(true);
    try {setState(await action(row.id));setRefresh(n=>n+1);onChanged?.();}
    catch{setState({phase:'failed'});}
    finally{setBusy(false);setConfirm(false);}
  }
  const phase=state?.phase;
  return <section className="subscription-details" aria-label="ChatGPT 订阅连接">
    <h4>{row.name} · {native?'本机登录':'独立授权'}</h4>
    <strong role="status">{({disconnected:'未连接',connecting:'等待 OpenAI 授权',connected:'已授权',failed:'连接状态读取或授权失败'} as const)[phase!]??'读取中…'}</strong>
    {phase==='connecting' ? <>
      {state?.verificationUrl && <p><a href={state.verificationUrl} target="_blank" rel="noreferrer">打开 OpenAI 官方登录页</a>{state.userCode && <>　一次性代码 <code>{state.userCode}</code></>}</p>}
      <button type="button" disabled={busy} onClick={()=>void act(bridge?.cancelChatGptLogin)}>取消登录</button>
    </> : phase==='connected' ? <>
      {confirm?<p>解除「{row.name}」在此 Studio 的授权？
        <button type="button" disabled={busy} onClick={()=>void act(bridge?.disconnectChatGptAccount)}>确认断开</button>
        <button type="button" onClick={()=>setConfirm(false)}>保留连接</button></p> :
        <button type="button" onClick={()=>setConfirm(true)}>断开连接</button>}
    </> : native ? <small>使用上方「连接已有登录」重新核实本机账号。</small> : <button className="studio-primary-button" type="button" disabled={busy||!bridge?.startChatGptLogin} onClick={()=>void act(bridge?.startChatGptLogin)}>使用 ChatGPT 登录</button>}
    <details className="cy-extra-account"><summary>账号名称与账号池</summary>
    <label>账号显示名称<input value={name} maxLength={80} onChange={e=>setName(e.target.value)}/></label>
    <button type="button" disabled={busy||disabled||!name.trim()||name.trim()===row.name} onClick={()=>void onSave(name.trim(),row.pooled)}>保存名称</button>
    <label className="subscription-membership"><input type="checkbox" checked={row.pooled} disabled={busy||disabled} onChange={e=>void onSave(row.name,e.target.checked)}/>加入 ChatGPT 账号池</label>
    <small>在右侧 Agent 选择具体账号可固定使用它。选择账号池时，Studio 按项目和模型从已授权成员中分配账号。</small>
    </details>
    {phase==='disconnected' && (remove?<p>移除「{row.name}」的连接配置？
      <button type="button" disabled={busy||disabled} onClick={()=>void onRemove()}>确认移除</button>
      <button type="button" onClick={()=>setRemove(false)}>保留账号</button></p>:
      <button type="button" disabled={busy||disabled} onClick={()=>setRemove(true)}>移除未授权账号</button>)}
    {phase==='failed' && <button type="button" disabled={busy||disabled} onClick={()=>setConfirm(true)}>{native?'断开 Studio 连接':'清除此账号的授权'}</button>}
    {phase==='failed' && confirm && <p>{native?'解除 Studio 与此本机登录的关联？':`清除「${row.name}」在此设备的授权？`}
      <button type="button" disabled={busy||disabled} onClick={()=>void act(bridge?.disconnectChatGptAccount)}>确认清除授权</button>
      <button type="button" onClick={()=>setConfirm(false)}>取消</button></p>}
  </section>;
}
