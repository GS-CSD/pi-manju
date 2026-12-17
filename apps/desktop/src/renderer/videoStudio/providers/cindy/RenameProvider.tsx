import {useState} from 'react';
import {Pencil} from 'lucide-react';
import {ProviderModal} from './AddProviderWizard';
import type {LayoutController} from './useProviderLayout';

export function RenameProvider({layout,id,title,disabled}:{layout?:LayoutController;id:string;title:string;disabled:boolean}){
  const [draft,setDraft]=useState<string>();
  const [error,setError]=useState(false);
  if(!layout)return null;
  const locked=layout.status!=='ready'||disabled;
  async function save(name:string|null){
    if(!layout||locked||name==='')return;
    const saved=await layout.update({kind:'rename',id,name});
    if(saved)setDraft(undefined);else setError(true);
  }
  return <>
    <button type="button" className="cy-icon" title="重命名供应商" aria-label="重命名供应商" disabled={locked}
      onClick={()=>{setDraft(title);setError(false);}}><Pencil size={14}/></button>
    {draft!==undefined&&<ProviderModal title="重命名供应商" busy={layout.status==='saving'} close={()=>setDraft(undefined)}>
      <form className="studio-provider-form cy-connection-form" onSubmit={e=>{e.preventDefault();void save(draft.trim());}}>
        <div className="cy-form-body">
          <label>供应商显示名称<input maxLength={160} value={draft} disabled={layout.status==='saving'} onChange={e=>setDraft(e.target.value)}/></label>
          {error && <p role="alert">未能确认保存，请关闭窗口并重新读取本机配置。</p>}
        </div>
        <div className="studio-provider-actions">
          {layout.data.aliases[id] && <button type="button" className="cy-button" disabled={locked} onClick={()=>void save(null)}>恢复原名</button>}
          <button type="button" className="cy-button" disabled={layout.status==='saving'} onClick={()=>setDraft(undefined)}>取消</button>
          <button className="studio-primary-button" type="submit" disabled={locked||!draft.trim()||draft.trim()===title}>保存名称</button>
        </div>
      </form>
    </ProviderModal>}
  </>;
}
