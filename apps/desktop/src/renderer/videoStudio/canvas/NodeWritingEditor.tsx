import { useEffect, useRef, useState } from 'react';
import { Braces, FileUp, LoaderCircle } from 'lucide-react';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
import './nodeWritingEditor.css';

const templates: Record<string, { label: string; text: string }> = {
  'brief.input': { label: '创作需求', text: '创作目标：\n受众与用途：\n内容要点：\n风格要求：\n必须保留：' },
  'script.write': { label: '场次结构', text: '场次（填写编号）\n地点 / 时间：\n出场人物：\n画面与动作：\n对白：\n镜头提示：' },
  'character.design': { label: '角色要素', text: '角色名称：\n身份与性格：\n外貌与标志特征：\n服装与道具：\n跨镜头必须保持：' },
  'scene.design': { label: '场景要素', text: '场景名称：\n地点与时代：\n空间布局：\n时间与天气：\n光线与色调：\n固定物件与连续性：' },
  'audio.music': { label: '音乐描述', text: '音乐用途：\n情绪与节奏：\n曲风与乐器：\n希望出现的变化：\n需要避免的元素：' }
};
export const WRITING_NODE_TYPES = new Set(Object.keys(templates));
const musicWords = ['温暖治愈', '悬疑紧张', '轻快明亮', '钢琴', '弦乐', '电子氛围'];
export async function readWritingTextFile(file: File): Promise<string> {
  if (!/\.(txt|md|markdown)$/i.test(file.name) || !file.size || file.size > 1024 * 1024) throw Error('请选择 1 MB 以内的非空 TXT 或 Markdown 文件。');
  const text = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(Error('文本读取失败，请重新选择文件。')); reader.onload = () => resolve(String(reader.result)); reader.readAsText(file, 'UTF-8'); });
  if (!text.trim() || /[\u0000\ufffd]/.test(text) || text.length > 200_000) throw Error('请使用有效的 UTF-8 文本，正文最多 20 万字符。');
  return text.replace(/^\uFEFF/, "");
}
export function NodeWritingEditor({ node, label, placeholder, disabled = false, onChange }: { node: StudioNode; label: string; placeholder: string; disabled?: boolean; onChange(value: string): void }) {
  const value = String(node.params.prompt ?? ''), [draft, setDraft] = useState(value), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null), editor = useRef<HTMLTextAreaElement>(null), alive = useRef(true), reading = useRef(false);
  const latest = useRef({ nodeId: node.id, draft, disabled, onChange }); latest.current = { nodeId: node.id, draft, disabled, onChange };
  useEffect(() => { setDraft(value); setError(''); }, [node.id, value]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const template = templates[node.capabilityId], importable = ['brief.input', 'script.write'].includes(node.capabilityId), locked = disabled || busy;
  function append(text: string) {
    if (locked) return;
    const next = draft ? `${draft}\n\n${text}` : text;
    setDraft(next); setError(''); onChange(next); editor.current?.focus();
  }
  async function importFile(file?: File) {
    if (!file || locked || reading.current) return;
    const before = latest.current; reading.current = true; setBusy(true); setError('');
    try {
      const text = await readWritingTextFile(file);
      if (!alive.current) return;
      const current = latest.current;
      if (current.nodeId !== before.nodeId || current.draft !== before.draft || current.disabled) throw Error('读取期间内容已变化，导入未应用，请重新选择文件。');
      const next = before.draft ? `${before.draft}\n\n${text}` : text;
      if (next.length > 200_000) throw Error('追加后正文超过 20 万字符，未应用导入。');
      setDraft(next); current.onChange(next);
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : '文本未导入。'); }
    finally { reading.current = false; if (alive.current) setBusy(false); }
  }
  return <section className={`studio-writing-editor writing-${node.capabilityId.replace('.', '-')}`} aria-label={`${label}编辑`}>
    <header><strong>{label}</strong><span>{draft.length.toLocaleString()} 字 · {draft ? draft.split('\n').length : 0} 行</span></header>
    <div className="studio-writing-actions">
      {template && <button type="button" disabled={locked} title="追加结构要素，保留已有内容" onClick={() => append(template.text)}><Braces size={13}/>{draft ? '追加' : '插入'}{template.label}</button>}
      {importable && <><input ref={input} type="file" className="studio-writing-file" aria-label="导入节点文本" accept=".txt,.md,.markdown,text/plain,text/markdown" disabled={locked} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void importFile(file); }}/><button type="button" disabled={locked} onClick={() => input.current?.click()}>{busy ? <LoaderCircle size={13} className="is-spinning"/> : <FileUp size={13}/>} {draft ? '追加文本' : '导入文本'}</button></>}
      {node.capabilityId === 'audio.music' && musicWords.map(word => <button type="button" key={word} disabled={locked || draft.includes(word)} title={`将“${word}”加入音乐描述`} onClick={() => append(word)}>{word}</button>)}
    </div>
    <textarea ref={editor} aria-label="节点内容" data-editor-kind={node.capabilityId} value={draft} disabled={locked} placeholder={placeholder} spellCheck={false} onChange={event => setDraft(event.target.value)} onBlur={() => { if (!locked && draft !== value) onChange(draft); }}/>
    {error && <p role="alert">{error}</p>}
  </section>;
}
