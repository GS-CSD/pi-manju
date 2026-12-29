import { useState, type ReactNode } from 'react';

const storageKey = 'pi-manju.frame-draft.motion-presets.v1';
type Preset = { name: string; prompt: string };
type Props = {
  presets: readonly (readonly [string, string])[];
  prompt: string;
  locked: boolean;
  edit(prompt: string): void;
  children: ReactNode;
};

function load(): Preset[] | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === null) return [];
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items) || !items.every(item => typeof item?.name === 'string' && item.name.trim()
      && typeof item.prompt === 'string' && item.prompt.trim())) return null;
    if (new Set(items.map(item => item.name)).size !== items.length) return null;
    return items;
  } catch {
    return null;
  }
}

export function MotionPresets({ presets, prompt, locked, edit, children }: Props) {
  const [items, setItems] = useState(load);
  const [name, setName] = useState('');
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState<{ action: '覆盖' | '替换' | '删除'; item: Preset }>();
  const label = name.trim();

  function persist(next: Preset[]) {
    setPending(undefined);
    try {
      if (JSON.stringify(load()) !== JSON.stringify(items)) {
        setFailure('本地运镜列表已变化或无法读取，未写入。请重新打开草稿窗口。');
        return;
      }
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setItems(next);
      setFailure('');
      setName('');
    } catch {
      setFailure('无法写入本地存储，运镜列表未更改。请检查存储权限或可用空间。');
    }
  }

  function save() {
    if (!items || !label || !prompt.trim()) return;
    const item = { name: label, prompt: prompt.trim() };
    if (items.some(entry => entry.name === label)) setPending({ action: '覆盖', item });
    else persist([...items, item]);
  }

  function apply(item: Preset) {
    if (prompt.trim() && prompt !== presets[0][1] && prompt !== item.prompt) {
      setPending({ action: '替换', item });
    } else {
      setPending(undefined);
      edit(item.prompt);
    }
  }

  function confirm() {
    if (!pending) return;
    const { action, item } = pending;
    setPending(undefined);
    if (action === '替换') edit(item.prompt);
    else if (items) persist(action === '删除' ? items.filter(entry => entry !== item)
      : items.map(entry => entry.name === item.name ? item : entry));
  }

  return <div onChange={() => setPending(undefined)}>
    <div className="fd-presets">{presets.map(([name, text]) =>
      <button type="button" key={name} disabled={locked} aria-pressed={prompt === text}
        onClick={() => apply({ name, prompt: text })}>{name}</button>)}</div>
    {children}
    <div className="fd-presets">
      <input aria-label="自定义运镜名称" placeholder="自定义运镜名称" maxLength={40} disabled={locked || !items}
        value={name} onChange={event => setName(event.target.value)}/>
      <button type="button" disabled={locked || !items || !label || !prompt.trim()} onClick={save}>保存运镜</button>
      {name.length > 0 && !label && <span role="status">运镜名称不能只包含空格。</span>}
      <small>仅保存在此浏览器，本站所有项目共用，不跨设备同步。</small>
      {items?.map(item => <div className="fd-custom" key={item.name}>
        <button type="button" disabled={locked} aria-label={`应用运镜 ${item.name}`} title={item.prompt}
          aria-pressed={prompt === item.prompt} onClick={() => apply(item)}>{item.name}</button>
        <button type="button" disabled={locked} aria-label={`删除运镜 ${item.name}`}
          onClick={() => setPending({ action: '删除', item })}>删除</button>
      </div>)}
      {pending && <div className="fd-confirm" ref={element => element?.scrollIntoView?.({ block: 'nearest' })}>
        <span role="status">{pending.action === '替换' ? `用「${pending.item.name}」替换当前镜头的提示词？`
          : `${pending.action}已保存的运镜「${pending.item.name}」？`}</span>
        <button type="button" disabled={locked} onClick={confirm}>确认{pending.action}</button>
        <button type="button" onClick={() => setPending(undefined)}>取消{pending.action}</button>
      </div>}
    </div>
    {!items ? <p role="alert">无法读取本地运镜，已暂停保存以保护原数据。请检查存储权限或数据格式。</p>
      : failure && <p role="alert">{failure}</p>}
  </div>;
}
