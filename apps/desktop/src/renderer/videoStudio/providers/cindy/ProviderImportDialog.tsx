import {useRef,useState} from 'react';
import {ProviderModal} from './AddProviderWizard';
import {ProviderRow} from './ProviderRow';
import {ProviderLogoMark} from './ProviderLogoMark';
import {MEDIA_PROVIDER_PRESETS} from '@jarvis/runtime/videoStudio/browser';

import {readConnectionDrafts,readCodexToml,type ImportDraft} from './importDrafts';
export {readConnectionDrafts,type ImportDraft} from './importDrafts';

export function ProviderImportDialog({local,close,choose,load}:{local:boolean;close():void;choose(id:string):void;load(draft:ImportDraft):void}){
  const sequence=useRef(0);
  const [rows,setRows]=useState<ImportDraft[]>([]);
  const [error,setError]=useState('');
  return <ProviderModal title={local?'从本地应用导入':'从文件导入'} busy={false} close={close}>
    <div className="cy-import">
      {local && <>
        <ProviderRow name="Codex" icon={<ProviderLogoMark id="openai"/>} meta="检查本机登录" onClick={()=>choose('chatgpt-subscription')}/>
        {MEDIA_PROVIDER_PRESETS.filter(t=>t.baseUrl.startsWith('http://127.0.0.1:')).map(t=>
          <ProviderRow key={t.id} icon={<ProviderLogoMark id={t.id}/>} name={t.label} meta={t.baseUrl} onClick={()=>choose(t.id)}/>)}
      </>}
      <p>{local?'可选 Codex config.toml、OpenCode 或 Claude Code 的 JSON 配置。':''}仅读取名称、地址与兼容协议。选择后逐条核对，密钥需另行配置。</p>
      <input type="file" accept=".json,.toml,application/json" multiple aria-label="选择供应商配置文件" onChange={async e=>{
        const token=++sequence.current;
        const files=Array.from(e.target.files??[]);setRows([]);setError('');
        if(!files.length)return;
        if(files.length>20||files.reduce((n,f)=>n+f.size,0)>4*1024*1024){setError('最多 20 个文件，合计不能超过 4 MB。');return;}
        const next=new Map<string,ImportDraft>();
        let invalid=0;
        for(const file of files){
          try{
            const text=await file.text();
            if(token!==sequence.current)return;
            const list=/\.toml$/i.test(file.name)?readCodexToml(text):readConnectionDrafts(JSON.parse(text.replace(/^\uFEFF/,'')));
            if(!list.length)invalid++;
            for(const draft of list)next.set(JSON.stringify(draft),draft);
          }catch{invalid++;}
        }
        if(token!==sequence.current)return;
        setRows([...next.values()]);
        if(invalid)setError(`${invalid} 个文件中未找到兼容的连接，请核对格式及地址。`);
      }}/>
      {error&&<p role="alert">{error}</p>}
      {rows.map((row,i)=><ProviderRow key={i} icon={<ProviderLogoMark/>} name={row.name} meta={[row.protocol,row.url].filter(Boolean).join(' · ')} onClick={()=>load(row)}/>)}
    </div>
    <footer><button type="button" className="cy-button" onClick={close}>取消</button></footer>
  </ProviderModal>;
}
