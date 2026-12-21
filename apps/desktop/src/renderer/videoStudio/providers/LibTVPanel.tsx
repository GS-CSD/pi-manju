import {useEffect,useState} from 'react';
import {Terminal} from 'lucide-react';
import type {DiscoveredModel,LibTVStatus,LibTVSpec,StudioNode} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import {UnifiedModelList} from './cindy/UnifiedModelList';
import {ProviderAccountHeader} from './cindy/ProviderAccountHeader';

export function LibTVPanel({models,account,refresh}:{models:DiscoveredModel[];account:NonNullable<VideoStudioBridge['libtvAccount']>;refresh?:()=>void}){
  const [status,setStatus]=useState<LibTVStatus>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let mounted=true;
    account('status').then(result=>{if(mounted)setStatus(result);}).catch(()=>{if(mounted)setError('无法读取本机 CLI 状态。');});
    return ()=>{mounted=false;};
  },[account]);
  async function update(action:'login'|'refresh'){
    setBusy(true);setError('');
    try{setStatus(await account(action));refresh?.();}
    catch{setError('请检查本机 LibTV CLI 及登录状态。');}
    finally{setBusy(false);}
  }
  const linked=status?.loggedIn;
  return <>
    <ProviderAccountHeader icon={<Terminal size={19}/>} title="LibTV CLI" subtitle={status?.version?'本机 · v'+status.version:'本机命令行'}
      actions={<button type="button" className="cy-button primary" disabled={busy||!status?.installed}
        onClick={()=>void update('login')}>{busy?'请稍候…':linked?'重新登录':'浏览器登录'}</button>}/>
    <div className="cy-pane-scroll">
      <p role="status" className="studio-provider-endpoint">{linked?'已登录 · '+status.images+' 个图片模型 · '+status.videos+' 个视频模型':status?.installed?'等待登录':'请先在本机安装 LibTV CLI。'}</p>
      <p className="studio-provider-endpoint">复用本机账号，无需 API Key。向 Agent 说「用 LibTV 生成…」即可。批准后会在 LibTV 创建项目专用画布，上传所选参考图并消耗账号额度。</p>
      {(error||status?.error)&&<p className="cy-error" role="alert">{error||status?.error}</p>}
      <UnifiedModelList busy={busy} refresh={()=>void update('refresh')} brand="libtv-cli" items={models.filter(m=>m.connectionId===status?.connectionId).map(m=>({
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
