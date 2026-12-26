import {useHiddenModels,visibilityKey} from './cindy/modelVisibility';
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, Settings2, Cpu, Check, FileText, ChevronUp, Plus, X } from "lucide-react";
import "./nodeModelPicker.css";
import { MEDIA_PROVIDER_PRESETS, matchMediaProviderTemplate, supportsNodeCapability } from "@jarvis/runtime/videoStudio/browser";
import type { DiscoveredModel, StudioNode } from "@jarvis/runtime/videoStudio/browser";
import type { ProviderConnectionSummary } from "../../../videoStudioService";

export function modelCategory(capability: string): string {
  if (capability.startsWith("image.")) return "图片";
  if (capability.startsWith("video.")) return "视频";
  if (capability === "audio.tts") return "语音";
  if (capability === "audio.music") return "音乐";
  if (capability.startsWith("audio.")) return "音频";
  if (["brief.input", "code.video", "chat.completions", "responses", "script.write", "storyboard.plan", "character.design", "scene.design"].includes(capability)) return "文本";
  return "其他";
}

export function NodeModelPicker({ node, models, providers, disabled, onBind, onConfigure }: {
  node: StudioNode; models: DiscoveredModel[]; providers: ProviderConnectionSummary[]; disabled: boolean;
  onBind(binding: NonNullable<StudioNode["providerBinding"]> | undefined): void;
  onConfigure(templateId?: string): void;
}): JSX.Element {
  const hidden=useHiddenModels();
  const [showHidden,setShowHidden]=useState(false);
  const category = modelCategory(node.capabilityId);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const binding = node.providerBinding;
  const key = (connectionId: string, modelId: string, operationId?: string) => JSON.stringify([connectionId, modelId, operationId]);
  const selected = binding ? key(binding.connectionId, binding.modelId ?? "", binding.operationId) : "";
  const available = models.flatMap(model => model.capabilities.filter(cap => cap.status !== "rejected" && modelCategory(cap.id) === category
    && supportsNodeCapability(node.capabilityId, cap.id) && Boolean(cap.operationId)).map(cap => ({
    value: key(model.connectionId, model.remoteId, cap.operationId), model, cap
  })));
  const missingTemplates = !open ? [] : MEDIA_PROVIDER_PRESETS.filter(template => template.official && !template.legacy
    && Object.values(template.createManifest().operations).some(operation => modelCategory(operation.capability) === category && supportsNodeCapability(node.capabilityId, operation.capability)))
    .map(template => ({ template, connections: providers.filter(provider => matchMediaProviderTemplate(provider)?.id === template.id) }))
    .filter(({ connections }) => !available.some(item => connections.some(connection => connection.id === item.model.connectionId)));
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [highlight, setHighlight] = useState('');
  const current = available.find(item => item.value === selected);
  const provider = providers.find(item => item.id === binding?.connectionId);
  const term = query.toLowerCase().trim();
  const groups = !open ? [] : providers.map(provider => ({
    provider,
    items: available.filter(({ model }) => (showHidden||!hidden.has(visibilityKey(model.connectionId,model.remoteId))) && model.connectionId === provider.id &&
      [provider.name, model.displayName, model.remoteId].some(name => name.toLowerCase().includes(term)))
  })).filter(group => group.items.length);
  const items = groups.flatMap(group => group.items);
  const indices = new Map(items.map((item, i) => [item, i]));
  const active = Math.max(0, items.findIndex(item => item.value === highlight));
  const label = current?.model.displayName ?? binding?.modelId ?? `选择${category}模型`;
  const state = binding && (!provider || !current ? '不可用' : !current.cap.verified ? '待确认' : '');
  const hasHidden = available.some(({model}) => hidden.has(visibilityKey(model.connectionId, model.remoteId)));
  function show() {
    setQuery(''); setHighlight(selected); setShowHidden(false); setOpen(true);
  }
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  function choose(item?: typeof available[number]) {
    if (disabled) return;
    close();
    onBind(item && { connectionId: item.model.connectionId, modelId: item.model.remoteId, operationId: item.cap.operationId });
  }

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = trigger.current, panel = popup.current;
    if (!anchor || !panel || disabled) { setOpen(false); return; }
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const above = rect.top - 18, below = window.innerHeight - rect.bottom - 18;
      const up = above >= below;
      Object.assign(panel.style, {
        left: Math.max(10, Math.min(rect.left, window.innerWidth - panel.offsetWidth - 10)) + 'px',
        top: up ? 'auto' : rect.bottom + 8 + 'px',
        bottom: up ? window.innerHeight - rect.top + 8 + 'px' : 'auto',
        maxHeight: Math.min(430, Math.max(above, below)) + 'px'
      });
    };
    const dismiss = (event: Event) => {
      const target = event.target as Node;
      if (!panel.contains(target) && !anchor.contains(target)) setOpen(false);
    };
    position();
    search.current?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(position) : undefined;
    observer?.observe(anchor);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer?.disconnect();
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open, disabled]);
  useLayoutEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [id, active, open, query]);

  if (["asset.import", "timeline.compose", "document.extract"].includes(node.capabilityId)) return <section className="node-model-local" aria-label="节点模型配置">
    <FileText size={16} />本地节点 · 无需模型
  </section>;
  return <>
    <button type="button" ref={trigger} className="node-model-trigger" disabled={disabled}
      aria-label="选择节点模型" title={provider ? `${provider.name} · ${label}` : label}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={() => open ? close() : show()} onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); }
      }}>
      <Cpu size={16}/><span>{label}</span>{state && <small>{state}</small>}<ChevronUp size={14}/>
    </button>
    {open && createPortal(<section className="studio-model-popover node-model-menu" role="dialog" aria-label="节点模型配置" id={id} ref={popup}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.target !== search.current) return;
        if (event.key === 'Enter') { event.preventDefault(); if (items.length) choose(items[active]); }
        if (!items.length) return;
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          setHighlight(items[event.key === 'Home' ? 0 : items.length - 1].value);
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          setHighlight(items[(active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].value);
        }
      }}>
      <header><strong>{category}模型</strong><span>选择后保存，不会自动运行</span>
        <button type="button" aria-label="关闭模型选择" onClick={close}><X size={16}/></button>
      </header>
      <div className="node-model-search"><Search size={16}/><input ref={search} placeholder="搜索模型或供应商" aria-label="搜索节点模型"
        role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={id+'-list'}
        aria-activedescendant={items.length ? `${id}-${active}` : undefined}
        value={query} onChange={event => { setQuery(event.target.value); setHighlight(''); }}/>
        {query && <button type="button" aria-label="清空节点模型搜索" onClick={()=>{setQuery('');setHighlight(selected);search.current?.focus();}}><X size={14}/></button>}
      </div>
      <div className="node-model-scroll">
        <div role="listbox" id={id+'-list'} aria-label="节点模型">
          {groups.map(({provider,items: group}) => <div key={provider.id} role="group" aria-label={provider.name}>
            <h4>{provider.name}</h4>
            {group.map(item => <button type="button" key={item.value} aria-selected={item.value === selected} role="option"
              id={`${id}-${indices.get(item)}`} tabIndex={-1} className={items[active] === item ? 'is-active' : ''}
              onClick={() => choose(item)}>
              <span>{item.model.displayName}{item.model.displayName !== item.model.remoteId && <small>{item.model.remoteId}</small>}</span>
              {!item.cap.verified && <em>待确认</em>}{item.value === selected && <Check size={16}/>}
            </button>)}
          </div>)}
        </div>
        {!items.length && <p role="status">{term ? '没有匹配的模型，请调整搜索条件。' : hasHidden && !showHidden ? `所有${category}模型均已隐藏，点击「已隐藏」查看。` : `暂无${category}模型，请先配置对应接口。`}</p>}
        {node.capabilityId==='image.generate' && !providers.some(p=>p.manifestId==='studio-codex-image') &&
          (!term || 'codex image chatgpt'.includes(term)) && <button type="button" onClick={()=>{close();onConfigure('chatgpt-subscription');}}>
            <Plus size={14}/>连接 Codex Image<small>ChatGPT 订阅</small>
          </button>}
        {!term && missingTemplates.length > 0 && <section aria-label={`可接入的${category}渠道`}>
          <h4>接入更多{category}模型</h4>
          {missingTemplates.map(({ template, connections }) => <button type="button" key={template.id}
            onClick={() => { close(); onConfigure(template.id); }}><Plus size={14}/>{template.label}{connections.length > 0 && <small>完善配置</small>}</button>)}
        </section>}
      </div>
      <footer>{hasHidden && <button type="button" aria-pressed={showHidden} onClick={()=>{setShowHidden(!showHidden);search.current?.focus();}}>{showHidden?'收起隐藏':'已隐藏'}</button>}
        <button type="button" onClick={() => { close(); onConfigure(); }}><Settings2 size={15}/>管理模型与凭证</button>
        {binding && <button type="button" onClick={() => choose()}>解除绑定</button>}
      </footer>
    </section>, document.body)}
  </>;
}
