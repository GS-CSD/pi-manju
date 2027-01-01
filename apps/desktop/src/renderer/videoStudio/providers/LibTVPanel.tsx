import {useEffect,useRef,useState} from 'react';
import {Terminal} from 'lucide-react';
import type {DiscoveredModel,LibTVStatus,LibTVSpec,StudioNode} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import {UnifiedModelList} from './cindy/UnifiedModelList';
import './libtvPanel.css';
import type {LibTVInstallation} from '../../../libtvInstallTypes';
import {ProviderAccountHeader} from './cindy/ProviderAccountHeader';

const installing=(state?:LibTVInstallation)=>!!state&&['downloading','verifying','installing'].includes(state.stage);
function LibTVInstall({install,installed,onComplete,onBusy}:{install:VideoStudioBridge['libtvInstall'];installed:boolean;onComplete():Promise<void>;onBusy(value:boolean):void}){
  const [state,setState]=useState<LibTVInstallation>();
  const [error,setError]=useState('');
  const [checking,setChecking]=useState(!!install);
  const [submitting,setSubmitting]=useState(false);
  const starting=useRef(false);
  const completed=useRef(false);
  const alive=useRef(true);
  useEffect(()=>{
    alive.current=true;
    if(!install)return;
    install('status').then(value=>{if(alive.current)setState(value);}).catch(()=>{
      if(alive.current)setError('当前访问方式无法使用本机安装，请直接打开本机 Studio 或使用官方入口。');
    }).finally(()=>{if(alive.current)setChecking(false);});
    return ()=>{alive.current=false;onBusy(false);};
  },[install]);
  const active=installing(state);
  useEffect(()=>{onBusy(active||submitting);},[active,submitting,onBusy]);
  useEffect(()=>{
    if(!active||!install)return;
    let mounted=true;
    const timer=window.setTimeout(()=>{
      install('status').then(value=>{if(mounted)setState(value);}).catch(()=>{
        if(mounted){setError('安装进度暂时无法读取。重新打开此面板可恢复查看；请勿重复安装。');setState(undefined);}
      });
    },650);
    return ()=>{mounted=false;window.clearTimeout(timer);};
  },[active,state,install]);
  useEffect(()=>{
    if(state?.stage!=='succeeded'||completed.current)return;
    completed.current=true;
    void onComplete();
  },[state?.stage,onComplete]);
  async function start(){
    if(!install||starting.current||active)return;
    starting.current=true;completed.current=false;setError('');setSubmitting(true);
    try{const value=await install('start');if(alive.current)setState(value);}
    catch{if(alive.current)setError('未能开始安装，请检查本机服务或使用官方入口。');}
    finally{starting.current=false;if(alive.current)setSubmitting(false);}
  }
  const labels={idle:'',downloading:'正在下载官方发布包',verifying:'正在校验发布包',installing:'正在安装并验证版本',succeeded:'安装完成',failed:'安装未完成'};
  if(installed&&!active&&state?.stage!=='succeeded')return null;
  return <section className="libtv-install" aria-label="LibTV CLI 安装">
    <div className="libtv-install-actions">
      {!installed&&state?.supported&&<button type="button" className="cy-button primary" disabled={active||checking||submitting}
        onClick={()=>void start()}>{active?'正在安装…':state.stage==='failed'?'重试安装':'安装 LibTV CLI'}</button>}
      <a className="cy-button" href="https://www.libtv.com/plugin" target="_blank" rel="noopener noreferrer">官方安装入口</a>
    </div>
    <p>{checking?'正在检查本机安装能力…':state?.supported?'从官方发布源安装到 Studio 私有目录，不改全局 PATH。仅安装，不登录、不上传、不生成，也不消耗额度。':'当前宿主或访问方式不支持一键安装。请在运行 Studio 的电脑按官方说明安装，再点击「重新检测」。'}</p>
    {state&&state.stage!=='idle'&&<div role={state.stage==='failed'?'alert':'status'} aria-live="polite">
      <span>{labels[state.stage]}{state.stage==='downloading'&&state.total?' · '+Math.floor(state.received/state.total*100)+'%':''}</span>
      {active&&<progress aria-label="LibTV CLI 安装进度" max={state.total} value={state.stage==='downloading'?state.received:state.total}/>}
      {state.message&&<p>{state.message}</p>}
    </div>}
    {error&&<p className="cy-error" role="alert">{error}</p>}
  </section>;
}

export function LibTVPanel({models,account,install,refresh}:{models:DiscoveredModel[];account:NonNullable<VideoStudioBridge['libtvAccount']>;install?:VideoStudioBridge['libtvInstall'];refresh?:()=>void}){
  const [status,setStatus]=useState<LibTVStatus>();
  const [busy,setBusy]=useState(false);
  const [installBusy,setInstallBusy]=useState(false);
  const updating=useRef(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let mounted=true;
    account('status').then(result=>{if(mounted)setStatus(result);}).catch(()=>{if(mounted)setError('无法读取本机 CLI 状态。');});
    return ()=>{mounted=false;};
  },[account]);
  async function update(action:'login'|'refresh'){
    if(updating.current)return;
    updating.current=true;setBusy(true);setError('');
    try{setStatus(await account(action));refresh?.();}
    catch{setError('请检查本机 LibTV CLI 及登录状态。');}
    finally{updating.current=false;setBusy(false);}
  }
  const linked=status?.loggedIn;
  return <>
    <ProviderAccountHeader icon={<Terminal size={19}/>} title="LibTV CLI" subtitle={status?.version?'本机 · v'+status.version:'本机命令行'}
      actions={<button type="button" className="cy-button primary" disabled={busy||installBusy||!status?.installed||(!status.loggedIn&&!!status.error)}
        onClick={()=>void update('login')}>{busy?'请稍候…':linked?'重新登录':'浏览器登录'}</button>}/>
    <div className="cy-pane-scroll">
      <p role="status" className="studio-provider-endpoint">{linked?'已登录 · '+status.images+' 个图片模型 · '+status.videos+' 个视频模型':status?.installed?(status.error&&!status.loggedIn?'已安装 · 账号状态不可用':'已安装 · 等待登录'):status?'请先在本机安装 LibTV CLI。':'正在检测本机 LibTV CLI…'}</p>
      <p className="studio-provider-endpoint">复用本机账号，无需 API Key。向 Agent 说「用 LibTV 生成…」即可。批准后会在 LibTV 创建项目专用画布，上传所选参考图并消耗账号额度。</p>
      <div className="libtv-recheck"><button type="button" className="cy-button" disabled={busy||installBusy} onClick={()=>void update('refresh')}>{busy?'正在检测…':'重新检测'}</button>{status?.installed&&status.error&&<a className="cy-button" href="https://www.libtv.com/plugin" target="_blank" rel="noopener noreferrer">官方升级说明</a>}</div>
      <LibTVInstall install={install} installed={!!status?.installed} onComplete={()=>update('refresh')} onBusy={setInstallBusy}/>
      {(error||status?.error)&&!installBusy&&<p className="cy-error" role="alert">{error||status?.error}</p>}
      <UnifiedModelList busy={busy||installBusy} refresh={()=>void update('refresh')} brand="libtv-cli" items={models.filter(m=>m.connectionId===status?.connectionId).map(m=>({
        provider:m.connectionId,providerName:'LibTV CLI',name:m.displayName,id:m.remoteId,kinds:[m.capabilities[0].id==='image.generate'?'图像':'视频']
      }))}/>
    </div>
  </>;
}

export function LibTVControls({node,query,disabled,onChange}:{node:StudioNode;query:VideoStudioBridge['libtvModel'];disabled:boolean;onChange(p:StudioNode['params']):void}){
  const [spec,setSpec]=useState<LibTVSpec>();
  const [error,setError]=useState(false);
  const {connectionId,modelId}=node.providerBinding!;
  useEffect(()=>{
    let mounted=true;
    setSpec(undefined);setError(false);
    if(query&&modelId)query({connectionId,modelId}).then(value=>{if(mounted)setSpec(value);}).catch(()=>{if(mounted)setError(true);});
    else setError(true);
    return ()=>{mounted=false;};
  },[query,connectionId,modelId]);
  if(!spec)return <small>{error?'请在供应商中刷新 LibTV CLI 模型。':'读取 LibTV 模型参数…'}</small>;
  const video=spec.kind==='video';
  function select(key:string,title:string,choices:(number|string)[],defaultValue=''){
    const value=String(node.params[key]??defaultValue);
    return <label className="studio-control-pill"><span><small>{title}</small><select aria-label={'LibTV '+title} disabled={disabled} value={value}
      onChange={e=>{const next={...node.params};if(!e.target.value)delete next[key];else next[key]=key==='duration'?Number(e.target.value):e.target.value;onChange(next);}}>
      {key!=='duration'&&<option value="">模型默认</option>}
      {value&&!choices.some(c=>String(c)===value)&&<option value={value} disabled>请重新选择</option>}
      {choices.map(c=><option key={c} value={c}>{c}{key==='duration'?' 秒':''}</option>)}
    </select></span></label>;
  }
  return <>
    {video&&!node.params.timedShot&&select('duration','时长',spec.durations,'5')}
    {(!!spec.resolutions.length||!!node.params[video?'resolution':'size'])&&select(video?'resolution':'size','分辨率',spec.resolutions)}
    {(!!spec.ratios.length||!!node.params.ratio)&&select('ratio','画幅',spec.ratios)}
    <small>通过本机 LibTV CLI 生成，使用当前登录账号的额度。</small>
  </>;
}
