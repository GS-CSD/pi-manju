import {useEffect,useRef,useState} from 'react';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import type {ChatGptAccountState} from '../../../agent/pi/chatGptAccount';

export function CopilotAccountPanel({bridge,onChanged}:{bridge?:VideoStudioBridge;onChanged?:()=>void}){
  const [state,setState]=useState<ChatGptAccountState & {catalogNotice?:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const revision=useRef(0);
  const updated=useRef(onChanged);updated.current=onChanged;
  useEffect(()=>{
    let live=true;
    let timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      const version=revision.current;
      try{
        const value=await bridge?.copilotAccount?.('status');
        if(!live || version!==revision.current || !value)return;
        setState(value);
        if(value.phase==='connected' && state?.phase==='connecting')updated.current?.();
        if(value.phase==='connecting')timer=setTimeout(refresh,1500);
      }catch{if(live)setError('无法读取 GitHub 授权状态');}
    }
    void refresh();
    return ()=>{live=false;clearTimeout(timer);};
  },[bridge,state?.phase]);
  async function act(action:'start'|'cancel'|'disconnect'){
    const version=++revision.current;setBusy(true);setError('');
    try{
      const value=await bridge?.copilotAccount?.(action);
      if(version!==revision.current)return;
      setState(value);if(action!=='start')updated.current?.();
    }catch{setError('账号操作失败，请重试。');}
    finally{setBusy(false);}
  }
  return <section className="subscription-details" aria-label="GitHub Copilot 账号">
    <h3>GitHub Copilot</h3>
    <p role="status">{!state?'正在读取授权状态…':{connected:'已连接 GitHub 账号',connecting:'等待 GitHub 确认',disconnected:'尚未连接 GitHub 账号',failed:'授权失败或设备码已过期'}[state.phase]}</p>
    {state?.userCode && state.verificationUrl && <p><a href={state.verificationUrl} target="_blank" rel="noreferrer">打开 GitHub 设备授权页</a>，输入 <code>{state.userCode}</code>。</p>}
    {state && <button type="button" disabled={busy} onClick={()=>void act(state.phase==='connected'?'disconnect':state.phase==='connecting'?'cancel':'start')}>
      {state.phase==='connected'?'断开 Studio 连接':state.phase==='connecting'?'取消授权':'连接 GitHub 账号'}
    </button>}
    {state?.catalogNotice && <p role="status">{state.catalogNotice}</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
