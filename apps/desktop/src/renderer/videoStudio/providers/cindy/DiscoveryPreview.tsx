import { useRef, useState, useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import type { AgentHubDiscoveredModel, DiscoverAgentHubModelsInput } from '../../../../modelDiscovery';

export type DiscoverCatalog = (input:DiscoverAgentHubModelsInput)=>Promise<AgentHubDiscoveredModel[]>;

// Test only the explicitly entered endpoint. Preview results never grant node capabilities.
export function DiscoveryPreview({discover,address,apiKey,disabled}:{
  discover: DiscoverCatalog; address:string; apiKey:string; disabled:boolean;
}){
  const [result,setResult]=useState<AgentHubDiscoveredModel[]>();
  const [error,setError]=useState(false);
  const [pending,setPending]=useState(false);
  const sequence=useRef(0);
  useEffect(()=>{
    setResult(undefined);setPending(false);setError(false);
    return ()=>{sequence.current++;};
  },[address,apiKey,disabled]);
  async function read(){
    if(disabled || pending)return;
    const version=++sequence.current;
    setPending(true);setError(false);setResult(undefined);
    try{
      const models=await discover({baseUrl:address,...(apiKey?{apiKey}:{})});
      if(sequence.current===version)setResult(models);
    }catch{
      if(sequence.current===version)setError(true);
    }finally{if(sequence.current===version)setPending(false);}
  }
  return <div className="cy-preview" aria-busy={pending}>
    <div className="cy-preview-heading"><strong>模型列表</strong><small>从当前接口读取；模型能力仍需单独确认。</small></div>
    <button className="cy-button" type="button" disabled={disabled||pending} onClick={()=>void read()}>
      <RefreshCw size={14} aria-hidden="true" className={pending?'is-spinning':undefined}/>{pending?'正在获取…':error?'重试获取':result?'刷新模型列表':'获取模型列表'}
    </button>
    {pending && <p role="status">正在读取接口返回的模型…</p>}
    {!pending && !result && !error && <p>{disabled?'填写地址与 API Key 后可获取模型列表。':'可先获取模型列表，也可直接保存连接。'}</p>}
    {error && <p role="alert">无法读取模型列表，请检查地址和凭据后重试。</p>}
    {result && (result.length ? <details open>
      <summary>接口返回 · 已读取 {result.length} 个模型</summary>
      <ul>{result.map(model=><li key={model.id}><span>{model.name}</span>{model.name!==model.id&&<small>{model.id}</small>}</li>)}</ul>
    </details>:<p role="status">接口未返回可用模型，请检查连接与账号权限后重试。</p>)}
  </div>;
}
