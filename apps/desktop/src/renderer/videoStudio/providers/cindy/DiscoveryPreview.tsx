import { useRef, useState, useEffect } from 'react';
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
  },[address,apiKey]);
  async function read(){
    const version=++sequence.current;
    setPending(true);setError(false);setResult(undefined);
    try{
      const models=await discover({baseUrl:address,...(apiKey?{apiKey}:{})});
      if(sequence.current===version)setResult(models);
    }catch{
      if(sequence.current===version)setError(true);
    }finally{if(sequence.current===version)setPending(false);}
  }
  return <div className="cy-preview">
    <button className="cy-button" type="button" disabled={disabled||pending} onClick={()=>void read()}>{pending?'正在获取…':'获取模型列表'}</button>
    {error && <p role="alert">无法读取模型列表，请检查地址和凭据。</p>}
    {result && (result.length ? <details open>
      <summary>已读取 {result.length} 个模型</summary>
      <ul>{result.map(model=><li key={model.id}>{model.name}{model.name!==model.id&&<small>{model.id}</small>}</li>)}</ul>
    </details>:<p role="status">没有读取到可用模型，请检查连接后重试。</p>)}
  </div>;
}
