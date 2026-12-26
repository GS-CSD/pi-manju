import {useHiddenModels,visibilityKey} from './cindy/modelVisibility';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Cpu, Search, X } from "lucide-react";
import type { PiStudioModel } from "../../../agent/pi/agentService";
import "./piModelPicker.css";

import {modelKey as piStudioModelKey} from './piEngineSelection';
export {piStudioModelKey};
const formatContext = new Intl.NumberFormat('en', {notation:'compact', maximumFractionDigits:1});
const defaultProviderName = (provider: string) => ({ deepseek: "DeepSeek", "openai-codex": "OpenAI Codex", openai: "OpenAI" }[provider] ?? provider);

export function PiModelPicker({ deepSeekConnection,models, value, onChange, onOpen, onManage, engine, disabled = false }: {
  engine?: "pi" | "codex" | "dsh";
  deepSeekConnection?:string; models: PiStudioModel[]; value: string; onChange(value: string): void; onOpen?():void; onManage?():void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Reset before the new trigger can be clicked, so a late reset cannot close its dialog.
  useLayoutEffect(() => { setOpen(false); setQuery(""); setProvider(""); }, [engine]);
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("");
  const [activeKey, setActiveKey] = useState(value);
  const [position, setPosition] = useState<CSSProperties>({ visibility: "hidden" });
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const hidden=useHiddenModels();
  const [showHidden,setShowHidden]=useState(false);
  const {catalog, byProvider} = useMemo(() => {
    const catalog = new Map(models.map(model => [piStudioModelKey(model), model]));
    const byProvider = new Map<string, {name:string; models:PiStudioModel[]}>();
    for (const model of catalog.values()) {
      if(!showHidden && hidden.has(visibilityKey(model.provider==='deepseek' && deepSeekConnection ? deepSeekConnection : model.provider.replace(/^studio-api-/,''),model.id)))continue;
      const group = byProvider.get(model.provider) ?? {name: model.providerLabel ?? defaultProviderName(model.provider), models: []};
      group.models.push(model);
      byProvider.set(model.provider, group);
    }
    return {catalog, byProvider};
  }, [models,hidden,showHidden,deepSeekConnection]);
  const providerName = (key: string) => byProvider.get(key)?.name ?? defaultProviderName(key);
  const providers = [...byProvider.keys()];
  const visibleCount = [...byProvider.values()].reduce((count, group) => count + group.models.length, 0);
  const allHidden = catalog.size > 0 && visibleCount === 0;
  const current = catalog.get(value);
  const filter = byProvider.has(provider) ? provider : '';
  const {groups, ordered, positions} = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const groups = [...byProvider].flatMap(([key, group], groupIndex) => {
      if (!open || (filter && key !== filter)) return [];
      const matches = group.models.filter(model => {
        const text = [model.name, model.id, key, group.name].join(' ').toLowerCase();
        return words.every(word => text.includes(word));
      });
      return matches.length ? [{key, groupIndex, models: matches}] : [];
    });
    const ordered = groups.flatMap(group => group.models);
    const positions = new Map(ordered.map((model, index) => [piStudioModelKey(model), index]));
    return {groups, ordered, positions};
  }, [open, byProvider, query, filter]);
  const activeIndex = positions.get(activeKey) ?? 0;
  const activeId = ordered.length ? `${id}-option-${activeIndex}` : undefined;

  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }
  function show() {
    onOpen?.();
    setShowHidden(false);setQuery(""); setProvider(""); setActiveKey(value); setOpen(true);
  }
  function choose(model: PiStudioModel) {
    onChange(piStudioModelKey(model)); close(true);
  }

  useLayoutEffect(() => {
    if (!open) return;
    function reposition() {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 12, gap = 8;
      const width = Math.min(384, window.innerWidth - margin * 2);
      const above = rect.top - margin - gap, below = window.innerHeight - rect.bottom - margin - gap;
      const upward = above > below;
      const height = Math.min(432, Math.max(0, upward ? above : below));
      setPosition({ left: Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin)),
        top: upward ? undefined : rect.bottom + gap,
        bottom: upward ? window.innerHeight - rect.top + gap : undefined, width, maxHeight: height });
    }
    reposition(); search.current?.focus();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => { window.removeEventListener("resize", reposition); window.removeEventListener("scroll", reposition, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && !panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside); };
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => { if (open && activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" }); }, [open, activeId, activeKey]);

  return <>
    <button ref={trigger} type="button" className="studio-model-trigger" aria-label="对话模型"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? `${id}-panel` : undefined} disabled={disabled}
      title={current ? `${providerName(current.provider)} · ${current.id}` : "选择对话模型"}
      onClick={() => open ? close() : show()} onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); show(); }
      }}>
      <Cpu size={14} aria-hidden="true" />
      <span className="studio-model-trigger-name">{current?.name || current?.id || "选择模型"}</span>
      {current && <span className="studio-model-trigger-provider">{providerName(current.provider)}</span>}
      <ChevronDown size={13} className={open ? "is-open" : ""} aria-hidden="true" />
    </button>
    {open && !disabled && createPortal(<div ref={panel} id={`${id}-panel`} style={position} role="dialog"
      aria-label="选择对话模型" className="studio-model-popover" onKeyDown={event => {
        event.stopPropagation();
        if (!event.nativeEvent.isComposing && event.key === "Escape") { event.preventDefault(); close(true); }
      }}>
      <header className="studio-model-popover-header">
        <div><Cpu size={15} /><strong>对话模型</strong></div>
        <span aria-live="polite">{query || filter ? `${ordered.length} / ${visibleCount} 个模型` : `${visibleCount} 个可用`}</span>
        <button type="button" aria-label="关闭对话模型选择" onClick={()=>close(true)}><X size={16}/></button>
      </header>
      <div className="studio-model-search"><Search size={15} aria-hidden="true" />
        <input ref={search} role="combobox" aria-label="搜索对话模型" aria-autocomplete="list" aria-expanded="true"
          aria-controls={`${id}-list`} aria-activedescendant={activeId} placeholder="搜索模型或服务商…" value={query}
          onChange={event => { setQuery(event.target.value); setActiveKey(""); }} onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && ordered.length) {
              event.preventDefault();
              const index = event.key === "Home" ? 0 : event.key === "End" ? ordered.length - 1
                : (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + ordered.length) % ordered.length;
              setActiveKey(piStudioModelKey(ordered[index]));
            } else if (event.key === "Enter") { event.preventDefault(); if (ordered[activeIndex]) choose(ordered[activeIndex]); }
          }} />
        {query && <button type="button" aria-label="清空模型搜索" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={13} /></button>}
      </div>
      <div className="studio-model-provider-filters" role="group" aria-label="按服务商筛选">
        {["", ...providers].map(key => <button type="button" key={key} aria-pressed={filter === key}
          onClick={() => { setProvider(key); setActiveKey(""); search.current?.focus(); }}>
          {key ? providerName(key) : "全部"}<span>{key ? byProvider.get(key)?.models.length : visibleCount}</span>
        </button>)}
      </div>
      <div className="studio-pi-model-list" role="listbox" id={`${id}-list`} aria-label="可用对话模型">
        {groups.map(group => <div role="group" aria-labelledby={`${id}-group-${group.groupIndex}`} key={group.key}>
          <div className="studio-model-group-heading" id={`${id}-group-${group.groupIndex}`}>{providerName(group.key)}<span>{group.models.length}</span></div>
          {group.models.map(model => {
            const key = piStudioModelKey(model), index = positions.get(key)!, selected = key === value;
            return <button type="button" tabIndex={-1} role="option" aria-selected={selected} id={`${id}-option-${index}`}
              className={`studio-model-option${index === activeIndex ? " is-active" : ""}`} key={key}
              onMouseMove={() => setActiveKey(key)} onClick={() => choose(model)} title={`${model.name || model.id} · ${model.provider} / ${model.id}`}>
              <span className="studio-model-option-copy"><strong>{model.name || model.id}</strong>
                {model.name && model.name.toLowerCase() !== model.id.toLowerCase() && <small>{model.id}</small>}
                {(engine || model.engine || model.version || model.reasoning || model.inputModalities?.length || model.contextWindow) && <span className="studio-pi-model-capabilities">
                  {(engine || model.engine) && <span>{(engine ?? model.engine) === "codex" ? "Codex" : (engine ?? model.engine) === "dsh" ? "DSH" : "Pi"}</span>}
                  {model.version && <span className="studio-model-version">{model.version}</span>}
                  {model.inputModalities?.includes("image") && <span>图片输入</span>}
                  {model.reasoning && <span>支持思考</span>}
                  {model.contextWindow && <span>{formatContext.format(model.contextWindow)} 上下文</span>}
                </span>}
              </span>
              {selected && <span className="studio-model-selected"><Check size={13} />当前</span>}
            </button>;
          })}
        </div>)}
      </div>
      {!ordered.length && <div className="studio-pi-model-empty" role="status"><Search size={22} />
          <strong>{allHidden ? "所有模型均已隐藏" : catalog.size ? "没有找到匹配模型" : "暂无可用模型"}</strong>
          <span>{allHidden ? "点击「已隐藏」临时查看模型" : catalog.size ? "试试其他关键词或服务商" : "请检查模型连接后刷新状态"}</span>
          {visibleCount > 0 && <button type="button" onClick={() => { setQuery(""); setProvider(""); search.current?.focus(); }}>重置筛选</button>}
      </div>}
      <footer className="studio-model-popover-footer">
        {models.some(m=>hidden.has(visibilityKey(m.provider==='deepseek' && deepSeekConnection ? deepSeekConnection : m.provider.replace(/^studio-api-/,''),m.id))) && <button type="button" aria-pressed={showHidden} onClick={()=>{setProvider('');setShowHidden(!showHidden);search.current?.focus();}}>{showHidden?'收起隐藏':'已隐藏'}</button>}{onManage?<button type="button" onClick={()=>{close();onManage();}}>管理模型供应商</button>:<span>仅切换后续对话使用的模型</span>}<span><kbd>↑</kbd><kbd>↓</kbd>选择 <kbd>↵</kbd>确认</span></footer>
    </div>, document.body)}
  </>;
}
