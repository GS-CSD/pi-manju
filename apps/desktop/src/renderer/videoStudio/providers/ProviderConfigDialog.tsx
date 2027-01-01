import {LibTVPanel} from './LibTVPanel';
import {RenameProvider} from './cindy/RenameProvider';
import type {LayoutController} from './cindy/useProviderLayout';
import {ProviderRail} from './cindy/ProviderRail';
import {ProviderUsage} from './cindy/ProviderUsage';
import {ProviderImportDialog,type ImportDraft} from './cindy/ProviderImportDialog';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { MEDIA_PROVIDER_PRESETS, matchMediaProviderTemplate } from '@jarvis/runtime/videoStudio/browser';
import type { DiscoveredModel } from '@jarvis/runtime/videoStudio/providerHub';
import { Search, Check, ChevronDown, Cpu, KeyRound, Plus, Route, ShieldCheck, Trash2, X, ArrowLeft, FileInput, MonitorDown } from 'lucide-react';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { ProviderConnectionSummary as Connection } from '../../../videoStudioService';
import type { PiStudioModel } from '../../../agent/pi/agentService';
import { CopilotAccountPanel } from './CopilotAccountPanel';
import { ChatGptAccountPanel } from './ChatGptAccountPanel';
import { ProviderModelCatalog } from './ProviderModelCatalog';
import {ProviderListEntry} from './cindy/ProviderListEntry';
import {ProviderAccountHeader} from './cindy/ProviderAccountHeader';
import {ProviderLogoMark} from './cindy/ProviderLogoMark';
import {AddProviderWizard,ProviderModal,OpenAiAccess} from './cindy/AddProviderWizard';
import {ProviderRoutes, AccountModels, type AgentRoutes} from './cindy/ProviderRoutes';
import { canPresentCatalog, type CatalogPresentation } from './catalogPresentation';
import {DiscoveryPreview,type DiscoverCatalog} from './cindy/DiscoveryPreview';
import './providerConfig.css';
import './cindy/providers.css';
import './providerControls.css';

type ProviderSummary = Connection & CatalogPresentation;
type Save = Parameters<VideoStudioBridge['saveProvider']>[0];
type Props = {
  storageBridge?: VideoStudioBridge;
  onAgentChanged?: () => void;
  onCatalogChanged?:()=>void;
  onContextChange?():void;
  bridgeAvailable: boolean;
  busy: boolean;
  error?: string;
  models: DiscoveredModel[];
  piModels?: PiStudioModel[];
  routes?:AgentRoutes;
  layout?:LayoutController;
  discoverCatalog?:DiscoverCatalog;
  piConfigured?: boolean;
  piThinkingLevel?: string;
  open: boolean;
  initialTemplateId?: string;
  providers: ProviderSummary[];
  onClose(): void;
  onDelete(id: string): Promise<boolean|void>;
  onDiscover(id: string): Promise<void>;
  onSave(input: Save): Promise<Connection>;
  onAddCredential(input: Parameters<VideoStudioBridge['addProviderCredential']>[0]): Promise<void>;
  onSetCredentialEnabled(input: Parameters<VideoStudioBridge['setProviderCredentialEnabled']>[0]): Promise<void>;
  onDeleteCredential(input: Parameters<VideoStudioBridge['deleteProviderCredential']>[0]): Promise<void>;
  onSetCapabilityStatus(input: Parameters<VideoStudioBridge['setModelCapabilityStatus']>[0]): Promise<void>;
};
const hasKey = (p: Connection) => p.credentials.some(c => c.enabled && c.health.status !== 'blocked');
const isLocal = (url: string) => {
  try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); } catch { return false; }
};
type View = { connection:string } | { preset:string };
function serviceOrigin(value:string) {
  try {return new URL(value).origin;}catch{return '自定义接口';}
}

// Changing connections unmounts the form. Never move unsaved secrets between providers.
function ConnectionForm({ config, selected, preset, close, back, saved, deleted, draft, refreshNotice, refreshed }: {
  draft?:ImportDraft;
  refreshNotice?:string;
  refreshed?():void;
  config: Props; selected?: ProviderSummary; preset: string; close():void; back?():void; saved(connection: Connection, refreshFailed?:boolean): void; deleted():void;
}) {
  const { busy, bridgeAvailable, models, onSave, onDiscover, onDelete, onSetCapabilityStatus } = config;
  const contextChanged=useRef(config.onContextChange);
  contextChanged.current=config.onContextChange;
  const lifecycle=useRef({active:false,revision:0});
  const invalidate=()=>{lifecycle.current.revision++;refreshSequence.current++;setRefreshing(false);setRefreshError(undefined);contextChanged.current?.();};
  useLayoutEffect(()=>{
    lifecycle.current.active=true;
    return ()=>{lifecycle.current.active=false;lifecycle.current.revision++;};
  },[]);
  const initial = selected ? matchMediaProviderTemplate(selected) : MEDIA_PROVIDER_PRESETS.find(t => t.id === preset);
  const [detected,setDetected]=useState<typeof initial>();
  const [accepted,setAccepted]=useState(false);
  const template=accepted ? detected : initial;
  const custom=!selected && initial?.id==='openai-text';
  const layoutId=selected?'connection:'+selected.id:'';
  const alias=selected?config.layout?.data.aliases[layoutId]:undefined;
  const [name, setName] = useState(draft?.name ?? alias ?? selected?.name ?? (custom?'':initial?.label) ?? '');
  const [address, setAddress] = useState(draft?.url ?? selected?.baseUrl ?? template?.baseUrl ?? '');
  const initialProtocol=draft?.protocol ?? selected?.agentProtocol ?? template?.agentProtocol ?? (template?.id === 'openai-gpt' ? 'openai-responses' : 'openai-completions');
  const [protocol,setProtocol]=useState(initialProtocol);
  const endpoint=address.trim().replace(/\/(?:chat\/completions|responses|models)\/?$/, '').replace(/\/+$/, '');
  useEffect(()=>{
    if(!custom || !endpoint || accepted)return;
    const timer=setTimeout(()=>{
      const choices=MEDIA_PROVIDER_PRESETS.filter(t=>t.id!=='openai-compatible-custom' && t.baseUrl && t.defaultDiscoveryMode==='remote' && t.baseUrl.replace(/\/+$/, '')===endpoint);
      setDetected(choices.length===1 ? choices[0] : undefined);
    },400);
    return ()=>clearTimeout(timer);
  },[custom,endpoint,accepted]);
  const [key, setKey] = useState('');
  const [access, setAccess] = useState('');
  const [secret, setSecret] = useState('');
  const [editing,setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [refreshError,setRefreshError]=useState<string>();
  const [refreshing,setRefreshing]=useState(false);
  const refreshSequence=useRef(0);
  const refreshMessage=refreshError ?? refreshNotice;
  const [choices, setChoices] = useState<string[] | null>(null);
  const [includeMissing, setIncludeMissing] = useState(false);
  const catalog = selected && canPresentCatalog(selected) ? models.filter(m => m.connectionId === selected.id) : [];
  const mode = selected?.discoveryMode ?? template?.defaultDiscoveryMode ?? 'remote';
  const remote = mode === 'remote';
  const defaults = remote || (selected && selected.manifestId !== template?.createManifest().id) ? [] : template?.defaultModelIds ?? [];
  const picks = choices ?? defaults;
  const liblib=template?.id==='liblibai';
  const keyLabel=liblib?'LiblibAI':'即梦';
  const keyPair = liblib || template?.authMode === 'volcengine-ak-sk' || selected?.credentialType === 'access-key';
  const configured = selected && hasKey(selected);
  const local = isLocal(address);
  const official = template?.official;
  const showProtocol = template?.id === 'openai-gpt' || !official;
  const dsh = config.piConfigured && config.piModels?.some(m => m.engine === 'dsh');
  const disabled = busy || !bridgeAvailable;
  const [nameEdited,setNameEdited]=useState(false);
  const nameLocked=!!(selected && config.layout && config.layout.status!=='ready');
  const rename=()=>config.layout?.update({kind:'rename',id:layoutId,name:name.trim()===selected?.name?null:name.trim()});

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (disabled) return;
    const revision=lifecycle.current.revision;
    const current=()=>lifecycle.current.active && lifecycle.current.revision===revision;
    setError('');
    if (selected && !name.trim()) return setError('连接名称不能为空。');
    const changedName=selected && editing && nameEdited && config.layout && name.trim()!==(alias??selected.name);
    if(changedName && nameLocked)return setError('请等待供应商显示设置同步后再保存名称。');
    if(changedName && !key.trim() && !access.trim() && !secret.trim() && !includeMissing &&
        address===selected.baseUrl && protocol===initialProtocol){
      const renamed=await rename();
      if(!current())return;
      if(renamed)setEditing(false);
      else setError('未能确认名称保存，请关闭窗口并重新读取本机配置。');
      return;
    }
    if (!template && !selected) return setError('请先选择接入渠道。');
    if (keyPair && (!configured || access.trim() || secret.trim()) && (!access.trim() || !secret.trim())) return setError('请同时填写 Access Key 和 Secret Key。');
    if (!keyPair && !local && !configured && !key.trim()) return setError('请填写此连接的 API Key，当前没有可用凭据。');
    if (template?.id==='vidu' && /^(Token|Bearer)\s/i.test(key.trim())) return setError('请移除 Token 或 Bearer 前缀，只填写 Vidu API Key。');
    if (template?.id==='kling' && /^Bearer\s/i.test(key.trim())) return setError('只需填写可灵 API Key，请移除 Bearer 前缀。');
    if (!selected && defaults.length && !picks.length) return setError('请至少选择一个模型。');
    const baseUrl = accepted && detected ? detected.baseUrl : address.trim().replace(/\/(?:chat\/completions|responses|models)\/?$/, '');
    const sameAddress = selected?.baseUrl === baseUrl;
    let connection:Connection;
    try {
      connection = await onSave({
        id: selected?.id ?? `provider_${crypto.randomUUID()}`, name: selected && config.layout ? selected.name : name.trim() || template?.label || '兼容接口', baseUrl,
        ...(template && {templateId: template.id}), ...(showProtocol && {agentProtocol: !selected && /\/responses\/?$/.test(address.trim())?'openai-responses':protocol}),
        allowPrivateNetwork: sameAddress ? selected.allowPrivateNetwork : local,
        ...(sameAddress && {approvedOrigins: selected.approvedOrigins}),
        ...(selected && {fixedHeaders: selected.fixedHeaders, fixedQuery: selected.fixedQuery}),
        discoveryMode: mode,
        ...(!selected && template && {manifest: template.createManifest()}),
        ...(!selected && defaults.length > 0 && {manualModelIds: [...picks]}),
        ...(selected && includeMissing && {includePresetModels:true}),
        ...(keyPair && access.trim() ? {accessKeyId: access.trim(), secretAccessKey: secret.trim()} : {}),
        ...(!keyPair && key.trim() ? {apiKey: key.trim()} : {})
      });
      if(!connection?.id)throw new Error('Missing saved connection receipt');
    } catch { if(current())setError('请检查连接配置和服务端返回的错误。');return; }
    if(!current())return;
    // The connection is already persisted. Never retain secret inputs or retry
    // creation merely because its separate catalog request failed.
    setKey(''); setAccess(''); setSecret(''); setIncludeMissing(false);
    if(changedName){
      let renamed=false;
      try{renamed=Boolean(await rename());}catch{/* The connection still saved. */}
      if(!current())return;
      if(!renamed){setError('连接已保存，显示名称未能同步。请重新读取设置。');return;}
    }
    let refreshFailed=false;
    if (remote && (!sameAddress || !catalog.length)){
      try{await onDiscover(connection.id);}catch{refreshFailed=true;}
    }
    if(!current())return;
    setEditing(false);
    saved(connection,refreshFailed);
  }

  async function refreshCatalog(){
    if(!selected || disabled || refreshing)return;
    const revision=lifecycle.current.revision;
    const sequence=++refreshSequence.current;
    const current=()=>lifecycle.current.active && lifecycle.current.revision===revision && refreshSequence.current===sequence;
    setRefreshing(true);
    try{
      await onDiscover(selected.id);
      if(current()){setRefreshError('');refreshed?.();}
    }catch{
      if(current())setRefreshError(refreshNotice?'连接已保存，模型目录读取失败。':'模型目录读取失败，请检查连接与账号权限后重试。');
    }finally{if(current())setRefreshing(false);}
  }

  const modelList = (template || selected) && <ProviderModelCatalog catalogSummary={selected}
    operationIds={template && (!selected || selected.manifestId === template.createManifest().id) ? Object.keys(template.createManifest().operations) : undefined} agentModels={config.piModels?.filter(m=>m.provider==='studio-api-'+selected?.id ||
    (m.provider==='deepseek' && config.routes?.deepSeekConnection===selected?.id))} brand={template?.id} providerName={alias??selected?.name} models={catalog} defaults={defaults} chosen={picks} existing={!!selected}
      includeMissing={includeMissing} onIncludeMissing={setIncludeMissing}
      onChoose={ids => { setChoices(ids); setError(''); }} busy={disabled || refreshing} remote={remote} review={onSetCapabilityStatus}
      refresh={remote && selected ? () => void refreshCatalog() : undefined}/>;
  const title = alias ?? selected?.name ?? (custom&&!accepted?'自定义供应商':template?.label) ?? '自定义供应商';
  const usable = configured || local;
  const closeEditor=()=>{
    invalidate();
    setEditing(false);setError('');setKey('');setSecret('');setAccess('');
    setName(alias ?? selected?.name ?? ''); setAddress(selected?.baseUrl ?? '');
    setProtocol(selected?.agentProtocol ?? template?.agentProtocol ?? (template?.id === 'openai-gpt'?'openai-responses':'openai-completions'));
    if(!selected) close();
  };
  return <>
    {selected && <>
      <ProviderAccountHeader icon={<ProviderLogoMark id={template?.id} size={20}/>} title={title}
        subtitle={serviceOrigin(selected.baseUrl)} badges={<span className="cy-badge">{local ? '本机服务' : keyPair ? 'AK / SK' : 'API key'}</span>}
        actions={<>
          <span className="cy-status" data-ready={usable}>{usable && <Check size={13}/>}{configured?(keyPair?'已保存 AK/SK':'已保存 Key'):local?'本机连接':'需要凭据'}</span>
          <ProviderUsage key={selected.id} bridge={config.storageBridge} id={selected.id}/>
          <button className={usable?'cy-button':'cy-button primary'} type="button" disabled={disabled}
            onClick={()=>{invalidate();setNameEdited(false);setName(title);setEditing(true);}}>{usable?'编辑连接':'配置连接'}</button>
        </>}
        menu={<><RenameProvider layout={config.layout} id={layoutId} title={title} disabled={busy}/>
          <button type="button" className="cy-icon danger" disabled={disabled}
          onClick={()=>setConfirmDelete(true)} aria-label="删除连接" title="删除连接"><Trash2 size={15}/></button></>}/>
      <div className="cy-pane-scroll">
        {confirmDelete && <div className="studio-provider-delete-confirm" role="alert">
          <span>删除「{title}」及其在 Studio 中保存的密钥？</span>
          <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</button>
          <button type="button" disabled={disabled} onClick={async () => { if(await onDelete(selected.id)!==false)deleted(); }}>确认删除连接</button>
        </div>}
        {!editing && refreshMessage && <div className="cy-catalog-notice" role="alert"><p>{refreshMessage}</p>
          <button className="cy-button" type="button" disabled={disabled || refreshing} onClick={()=>void refreshCatalog()}>{refreshing?'正在读取…':'重试读取模型'}</button>
        </div>}
        {!editing && config.error && !refreshMessage && <p className="cy-error" role="alert">{config.error}</p>}
        {keyPair && catalog.some(m=>m.remoteId==='jimeng_ti2v_v30_pro') && <p className="studio-provider-endpoint">即梦视频 3.0 Pro 正在下线，仅适用于仍有权限的账号。</p>}
        {modelList}
        {includeMissing && <button className="cy-button primary cy-append" disabled={disabled} type="button"
          onClick={()=>{if(usable)void submit();else setEditing(true);}}>保存连接</button>}
        {!keyPair && <CredentialPool config={config} selected={selected}/>}
      </div>
    </>}
    {(!selected || editing) && <ProviderModal busy={busy} title={selected?'编辑连接':'添加 · '+title}
      close={closeEditor} back={accepted?()=>{invalidate();setAccepted(false);setProtocol(draft?.protocol??'openai-completions');}:selected?undefined:back?()=>{invalidate();back();}:undefined}>
      <form className="studio-provider-form cy-connection-form" onSubmit={submit} onChange={() => setError('')}>
        <div className="cy-form-body">
        {draft?.protocol && <small>导入协议 · {draft.protocol}</small>}
        <div className="cy-provider-kind"><ProviderLogoMark id={template?.id} size={18}/><strong>{local ? '本机模型' : keyPair ? 'AK / SK' : 'API key'}</strong>
          <span>{official ? serviceOrigin(address) : local?'本机服务':'兼容接口'}</span></div>
    {(selected||showProtocol||custom) && (template || selected) && <label>连接名称<input aria-label="连接名称" maxLength={160} value={editing && config.layout && !nameEdited ? title : name} disabled={busy||nameLocked} onChange={e => {setNameEdited(true);setName(e.target.value);}}/></label>}
    {!official && (template || selected) && <label>API 地址<input aria-label="API 地址" type="url" required disabled={busy || !!selected?.credentials.length} value={address} onChange={e => {invalidate();setAddress(e.target.value);setDetected(undefined);setAccepted(false);}} placeholder="https://服务商地址/v1"/></label>}
    {custom && detected && !accepted && <div className="cy-detected">
      <span>已识别为 {detected.label}</span>
      <button type="button" className="cy-button" onClick={()=>{invalidate();setAccepted(true);setProtocol(detected.agentProtocol ?? (detected.id==='openai-gpt'?'openai-responses':'openai-completions'));}}>使用此渠道</button>
    </div>}
    {template?.id === 'deepseek-text' && <div className="studio-provider-runtime-note" role="status">
      <div className="studio-provider-runtime-icon"><ShieldCheck size={15}/></div>
      <div><strong>DSH Agent</strong><span>{dsh ? '已连接 DeepSeek，后续规划使用 DSH' : configured ? 'Key 已保存，刷新 Agent 状态后使用 DSH' : '保存 DeepSeek Key 后启用 DSH'}</span></div>
      <em className={dsh ? 'is-ready' : ''}>{dsh ? '已就绪' : '待检查'}</em>
    </div>}
    {keyPair ? <>
      <label><span>Access Key {configured && <small>留空保留现有凭证</small>}</span><input aria-label={keyLabel+" Access Key"} disabled={busy} type="password" autoComplete="new-password" value={access} onChange={e => {invalidate();setAccess(e.target.value);}} placeholder={liblib?'LiblibAI AccessKey':'火山引擎 Access Key ID'}/></label>
      <label>Secret Key<input aria-label={keyLabel+" Secret Key"} disabled={busy} type="password" autoComplete="new-password" value={secret} onChange={e => {invalidate();setSecret(e.target.value);}} placeholder={liblib?'LiblibAI SecretKey':'火山引擎 Secret Access Key'}/></label>
    </> : (template || selected) && <label><span>API Key {configured && <small>留空保留现有密钥</small>}</span>
      <div className="studio-provider-key-input"><KeyRound size={15} aria-hidden="true"/><input aria-label="连接 API Key" disabled={busy} type="password" autoComplete="new-password" value={key} onChange={e => {invalidate();setKey(e.target.value);}}
        placeholder={configured ? '已配置，输入新 Key 可更新' : local ? '本机服务未启用鉴权时可留空' : '填写该平台的 API Key'}/></div>
    </label>}
    {selected && showProtocol && <label>右侧 Agent 协议<select aria-label="右侧 Agent 协议" disabled={busy} value={protocol} onChange={e => {invalidate();setProtocol(e.target.value as typeof protocol);}}>
      <option value="openai-responses">Responses</option><option value="openai-completions">Chat Completions</option><option value="anthropic-messages">Anthropic Messages</option>
    </select></label>}
    {template?.notice && <p className="studio-provider-endpoint">{template.notice}</p>}
    {!selected && remote && config.discoverCatalog && !local && !template?.id.startsWith('cindy-') ?
      <DiscoveryPreview address={endpoint} apiKey={key.trim()} discover={config.discoverCatalog} disabled={disabled||!key.trim()||!endpoint}/> :
      !selected && modelList}
    {error && <p className="studio-inline-error" role="alert">{error}</p>}
    {config.error && <p className="studio-inline-error" role="alert">{config.error}</p>}

        </div>
    <div className="studio-provider-actions">
      <button className="cy-button" type="button" disabled={busy} onClick={closeEditor}>取消</button>

      <button className="studio-primary-button" disabled={disabled || (!selected && !template)} type="submit"><Check size={15}/>{busy ? '处理中…' : '保存连接'}</button>
    </div>
  </form></ProviderModal>}
  </>;
}

function CredentialPool({ config, selected }: { config: Props; selected: Connection }) {
  const { busy, onAddCredential, onSetCredentialEnabled, onDeleteCredential } = config;
  const [alias, setAlias] = useState('');
  const [key, setKey] = useState('');
  const [failed, setFailed] = useState(false);
  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy || !config.bridgeAvailable || !alias.trim() || !key.trim()) return;
    try {
      await onAddCredential({ connectionId: selected.id, alias: alias.trim(), apiKey: key });
      setAlias(''); setKey(''); setFailed(false);
    } catch { setFailed(true); }
  }
  return <details aria-label="凭证池" className="studio-credential-pool">
    <summary><KeyRound size={14}/>更多密钥<span>备用 Key 与启用状态</span><ChevronDown size={14}/></summary>
    <div className="studio-credential-content">
      <div className="studio-model-heading"><strong>已保存凭证</strong><span>{selected.credentials.length}</span></div>
      <div className="studio-credential-list">{selected.credentials.map(c => {
        const action = c.enabled ? '停用' : '启用';
        const target = {connectionId: selected.id, alias: c.alias};
        return <article className="studio-credential-row" key={c.alias}>
          <span><strong>{c.alias}</strong><small>{!c.enabled ? '已停用' : c.health.status === 'blocked' ? '需重新填写' : c.health.status === 'healthy' ? '可用' : '待检测'}</small></span>
          <button aria-label={`${action}凭证 ${c.alias}`} className="studio-secondary-button" disabled={busy} onClick={() => void onSetCredentialEnabled({...target, enabled: !c.enabled})} type="button">{action}</button>
          <button aria-label={`删除凭证 ${c.alias}`} className="studio-icon-button danger" disabled={busy} onClick={() => void onDeleteCredential(target)} type="button"><Trash2 size={15}/></button>
        </article>;
      })}</div>
      <form className="studio-credential-form" onSubmit={add}>
        <label>凭证别名<input disabled={busy || !config.bridgeAvailable} aria-label="凭证别名" maxLength={160} onChange={e => setAlias(e.target.value)} placeholder="例如 chat-primary" required value={alias}/></label>
        <label>新 API Key<input disabled={busy || !config.bridgeAvailable} aria-label="新 API Key" autoComplete="new-password" onChange={e => setKey(e.target.value)} placeholder="仅本次提交可见" required type="password" value={key}/></label>
        <button className="studio-secondary-button" disabled={busy || !config.bridgeAvailable || !alias.trim() || !key.trim()} type="submit"><Plus size={15}/>添加凭证</button>
        {failed && <p role="alert">密钥未添加，请检查服务状态后重试。</p>}
      </form>
    </div>
  </details>;
}

export function ProviderConfigDialog(props: Props) {
  return props.open ? <ProviderSettings {...props}/> : null;
}

// Layout adapted from Cindy ProvidersSection (59ac4ce6). Studio keeps the local
// bridge and its credential boundary, media adapters and capability decisions.
function ProviderSettings(config:Props) {
  const {providers,models,piModels=[],storageBridge,onAgentChanged,onClose,busy,initialTemplateId}=config;
  const cli=providers.find(p=>p.manifestId==='studio-libtv-cli');
  const find=(id:string)=>providers.find(p=>matchMediaProviderTemplate(p)?.id===id);
  const dialog=useRef<HTMLDialogElement>(null);
  // Open before a nested connection wizard so the browser stacks focus correctly.
  useLayoutEffect(()=>{
    const el=dialog.current!;
    if(el.showModal) el.showModal();
    else { el.open=true; el.querySelector<HTMLButtonElement>('.cy-close')?.focus(); }
    return ()=>el.close?.();
  },[]);
  const providerSearch=useRef<HTMLInputElement>(null);
  const [chosen,setView]=useState<View>();
  const view:View=chosen ?? (() => {
    const match=initialTemplateId ? find(initialTemplateId) : providers[0];
    if(match?.manifestId==='studio-libtv-cli')return {preset:'libtv-cli'};
    return match ? {connection:match.id} : {preset:initialTemplateId ?? (piModels.some(m=>m.provider.startsWith('studio-config-'))?'configured':'routes')};
  })();
  const [importDraft,setImportDraft]=useState<ImportDraft>();
  const [step,setWizard]=useState<string|null>(()=>initialTemplateId && !find(initialTemplateId) &&
    MEDIA_PROVIDER_PRESETS.some(t=>t.id===initialTemplateId)?initialTemplateId:null);
  const wizard=step;
  const notifyContext=useRef(config.onContextChange);
  notifyContext.current=config.onContextChange;
  const viewKey=chosen?('connection' in chosen?'connection:'+chosen.connection:'preset:'+chosen.preset):'initial';
  useLayoutEffect(()=>{
    notifyContext.current?.();
    return ()=>notifyContext.current?.();
  },[viewKey,wizard]);
  const closeSettings=()=>{notifyContext.current?.();onClose();};
  const [search,setSearch]=useState('');
  const [recent,setRecent]=useState<Connection>();
  const [savedId,setSavedId]=useState('');
  const [savedRefreshFailedId,setSavedRefreshFailedId]=useState('');
  useEffect(()=>{
    if(!savedId)return;
    const timer=setTimeout(()=>setSavedId(''),3200);
    return ()=>clearTimeout(timer);
  },[savedId]);
  const [mobileDetail,setMobileDetail]=useState(!!initialTemplateId);
  const [collapsed,setCollapsed]=useState(false);
  const [filter,setFilter]=useState('');
  const matches=(name:string)=>name.toLowerCase().includes(filter.trim().toLowerCase());
  const add=useRef<HTMLButtonElement>(null);
  const current='connection' in view ? providers.find(p=>p.id===view.connection) ?? (recent?.id===view.connection?recent:undefined) : undefined;
  const preset='preset' in view ? view.preset : '';
  const configured=piModels.filter(m=>m.provider.startsWith('studio-config-'));
  const accounts=piModels.filter(m=>m.provider.startsWith('studio-chatgpt') && m.provider!=='studio-chatgpt-pool');
  const copilot=piModels.filter(m=>m.provider==='studio-copilot');
  const official=MEDIA_PROVIDER_PRESETS.filter(t=>t.official&&!t.legacy&&!find(t.id));
  function navigate(next:View){
    setSavedId('');setSavedRefreshFailedId('');setRecent(undefined);setView(next);setMobileDetail(true);setWizard(null);
  }
  function choose(id:string){
    setImportDraft(undefined);
    if(['chatgpt-subscription','github-copilot','routes','configured'].includes(id))navigate({preset:id});
    else setWizard(id);
  }
  function saved(connection:Connection,refreshFailed=false){
    setFilter('');navigate({connection:connection.id});setRecent(connection);setSavedId(connection.id);
    if(refreshFailed)setSavedRefreshFailedId(connection.id);
  }
  function closeWizard(){setImportDraft(undefined);setWizard(null);requestAnimationFrame(()=>add.current?.focus());}
  function row(key:string,title:string,brand:string|undefined,count:number,active:boolean,status:string,onSelect:()=>void,ariaLabel?:string){
    const color=status==='已配置'?'var(--mint)':'transparent';
    return <ProviderListEntry key={key} title={title} icon={<ProviderLogoMark id={brand}/>} selected={active} aria-pressed={active}
      aria-label={ariaLabel ?? [title,count+' 个模型',status].join('，')} statusColor={color} disabled={busy} onSelect={onSelect}
      annotation={ariaLabel ? <Plus size={15} aria-hidden/> : <small>{count>0 ? `${count} 个模型` : status}</small>}/>;
  }
  const activePreset=MEDIA_PROVIDER_PRESETS.find(t=>t.id===wizard);
  const accountPane=preset==='chatgpt-subscription'||preset==='github-copilot';
  const subscription=preset==='chatgpt-subscription';
  const accountModels=subscription?accounts:copilot;
  const aliases=config.layout?.data.aliases??{};
  const configuredTitle=aliases.configured??configured[0]?.providerLabel??'GPT · 模型配置';
  const subscriptionTitle=aliases.subscription??'OpenAI Codex';
  const copilotTitle=aliases.copilot??'GitHub Copilot';
  const visibleChannels=official.filter(t=>matches(t.label));
  function openDirectory(){setImportDraft(undefined);setSearch('');setWizard('');}
  function returnToList(){
    setMobileDetail(false);
    requestAnimationFrame(()=>{
      const active=dialog.current?.querySelector<HTMLButtonElement>('.cy-rail [aria-current=true]');
      (active ?? providerSearch.current)?.focus();
    });
  }
  return <dialog ref={dialog} aria-label="模型与中转配置" aria-modal="true" className="studio-provider-dialog studio-provider-simple cy-settings" role="dialog"
      onCancel={e=>{e.preventDefault();if(wizard===null)closeSettings();}}
      onMouseDown={e=>{if(e.currentTarget===e.target&&wizard===null)closeSettings();}}
      onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();if(wizard!==null)closeWizard();else closeSettings();}}}>
      <button aria-label="关闭配置" title="关闭" className="cy-icon cy-close" type="button" onClick={closeSettings}><X size={17}/></button>
      <div className="cy-panes" data-detail={mobileDetail}>
        <aside className="cy-rail" aria-label="供应商列表">
          <div className="cy-routing-bar"><strong>供应商与模型</strong></div>
          <div className="cy-rail-scroll">
            <ProviderListEntry icon={<Route size={16}/>} title="智能路由" selected={preset==='routes'} onSelect={()=>choose('routes')}
              statusColor="transparent" disabled={busy}/>
            <label className="cy-search cy-rail-search"><Search size={14}/><input ref={providerSearch} aria-label="筛选我的供应商" type="search" placeholder="搜索供应商或官方渠道" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
            <ProviderRail layout={config.layout} clearFilter={()=>{setFilter('');providerSearch.current?.focus();}} filtered={!!filter.trim()} items={[
              ...(configured.length&&matches(configuredTitle)?[{id:'configured',row:row('configured',configuredTitle,undefined,configured.length,preset==='configured','已配置',()=>choose('configured'))}]:[]),
              ...providers.filter(p=>p.manifestId!=='studio-libtv-cli' && matches(aliases['connection:'+p.id]??p.name)).map(p=>({id:'connection:'+p.id,row:row(p.id,aliases['connection:'+p.id]??p.name,matchMediaProviderTemplate(p)?.id,canPresentCatalog(p)?models.filter(m=>m.connectionId===p.id).length:0,current?.id===p.id,
                hasKey(p)?'已配置':isLocal(p.baseUrl)?'本机服务':'需要凭据',()=>navigate({connection:p.id}))})),
              ...(storageBridge?.libtvAccount&&matches('LibTV CLI 登录')?[{id:'connection:libtv-cli',row:row('libtv-cli','LibTV CLI 登录','libtv-cli',
                models.filter(m=>m.connectionId===cli?.id).length,preset==='libtv-cli',cli?'已配置':'本机登录',()=>navigate({preset:'libtv-cli'}))}]:[]),
              ...(storageBridge?.listChatGptAccounts&&matches(subscriptionTitle)?[{id:'subscription',row:row('subscription',subscriptionTitle,'chatgpt-subscription',accounts.length,subscription,accounts.length?'已配置':'订阅账号',()=>choose('chatgpt-subscription'))}]:[]),
              ...(storageBridge?.copilotAccount&&matches(copilotTitle)?[{id:'copilot',row:row('copilot',copilotTitle,'github-copilot',copilot.length,preset==='github-copilot',copilot.length?'已配置':'设备授权',()=>choose('github-copilot'))}]:[])
            ]}/>
            {visibleChannels.length>0 && <section aria-label="官方渠道接入">
              <button className="cy-group" type="button" aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>
                官方渠道 <small>{visibleChannels.length}</small><ChevronDown size={14}/></button>
              {!collapsed&&visibleChannels.map(t=>row(t.id,t.label,t.id,0,false,'未配置',()=>choose(t.id),'配置 '+t.label))}
            </section>}
          </div>
          <div className="cy-rail-footer">
            <button type="button" className="cy-button" ref={add} disabled={busy} onClick={openDirectory}><Plus size={16}/>添加供应商</button>
            <button type="button" className="cy-button" disabled={busy} onClick={()=>setWizard('file-import')}><FileInput size={15}/>从文件导入</button>
            <button type="button" className="cy-button" disabled={busy} onClick={()=>setWizard('app-import')}><MonitorDown size={15}/>从本地应用导入</button>
          </div>
        </aside>
        <div className="cy-detail" key={current?.id ?? preset} onChange={()=>setSavedId('')}>
          <button className="cy-return" type="button" onClick={returnToList}><ArrowLeft size={16}/>返回供应商与模型</button>
          {!config.bridgeAvailable && <p className="cy-error" role="alert">模型连接服务暂不可用，请检查本机服务状态。</p>}
          {preset==='libtv-cli' && storageBridge?.libtvAccount ?
            <LibTVPanel models={models} account={storageBridge.libtvAccount} install={storageBridge.libtvInstall} refresh={config.onCatalogChanged}/> : current ? <>
            {savedId===current.id && savedRefreshFailedId!==current.id && <p role="status" className="cy-toast"><Check size={14}/>{hasKey(current)||isLocal(current.baseUrl)?'连接已保存':'连接已保存，但凭据不可用，请重新填写。'}</p>}
            <ConnectionForm config={config} selected={current} preset="" close={()=>{}} saved={saved}
              refreshNotice={savedRefreshFailedId===current.id?'连接已保存，模型目录读取失败。':undefined}
              refreshed={()=>setSavedRefreshFailedId('')} deleted={()=>navigate({preset:'routes'})}/>
          </> : accountPane ? <>
            <ProviderAccountHeader icon={<ProviderLogoMark id={preset} size={20}/>} title={subscription?subscriptionTitle:copilotTitle}
              menu={<RenameProvider layout={config.layout} disabled={busy} id={subscription?'subscription':'copilot'} title={subscription?subscriptionTitle:copilotTitle}/>}
              badges={<span className="cy-badge">{subscription?'ChatGPT 订阅':'设备授权'}</span>}
              subtitle={subscription?'本机登录或独立登录':'GitHub 账号'} actions={accountModels.length>0 && <span className="cy-status" data-ready="true"><Check size={13}/>已连接</span>}/>
            <div className="cy-pane-scroll">
              {subscription ? <ChatGptAccountPanel models={accounts} bridge={storageBridge} onChanged={onAgentChanged}/> : <CopilotAccountPanel bridge={storageBridge} onChanged={onAgentChanged}/>}
              {!subscription && accountModels.length>0 && <AccountModels models={accountModels} refresh={onAgentChanged} brand={preset}/>}
            </div>
          </> : preset==='configured' ? <>
            <ProviderAccountHeader icon={<Cpu size={18}/>} title={configuredTitle}
              menu={<RenameProvider layout={config.layout} disabled={busy} id="configured" title={configuredTitle}/>} subtitle="来自本机模型配置"
              badges={<span className="cy-badge">API key</span>}/>
            <div className="cy-pane-scroll"><AccountModels models={configured} refresh={onAgentChanged}/></div>
          </> : <ProviderRoutes models={piModels} routes={config.routes} emptyActions={!piModels.length && <section className="cy-connect" aria-label="接入对话模型">
            <h3>接入对话模型</h3>
            <p>登录已有账号，或使用供应商的 API Key。接入后即可为引擎选择模型。</p>
            <div>
              {storageBridge?.listChatGptAccounts && <button type="button" className="cy-button" disabled={busy} onClick={()=>choose('chatgpt-subscription')}><ProviderLogoMark id="chatgpt-subscription"/>登录 {subscriptionTitle}</button>}
              {storageBridge?.copilotAccount && <button type="button" className="cy-button" disabled={busy} onClick={()=>choose('github-copilot')}><ProviderLogoMark id="github-copilot"/>授权 {copilotTitle}</button>}
              <button type="button" className="cy-button primary" disabled={busy} onClick={openDirectory}><KeyRound size={15}/>配置 API 连接</button>
            </div>
          </section>}/>}
        </div>
      </div>
      {wizard==='' && <AddProviderWizard busy={busy} search={search} setSearch={setSearch} choose={choose} cancel={closeWizard}/>}
      {wizard==='openai-access' && <OpenAiAccess busy={busy} choose={choose} back={()=>setWizard('')} cancel={closeWizard}/>}
      {(wizard==='file-import'||wizard==='app-import') && <ProviderImportDialog local={wizard==='app-import'} close={closeWizard} choose={choose}
        load={draft=>{setImportDraft(draft);setWizard('openai-text');}}/>}
      {activePreset && <ConnectionForm draft={importDraft} key={activePreset.id} config={config} preset={activePreset.id} close={closeWizard} back={()=>{setImportDraft(undefined);setWizard('');}} saved={saved} deleted={()=>{}}/>}
  </dialog>;
}
