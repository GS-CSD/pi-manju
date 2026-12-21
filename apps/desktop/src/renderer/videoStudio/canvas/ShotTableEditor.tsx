import { Fragment, useEffect, useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Code2, Copy, Plus, Trash2, PanelsTopLeft, SlidersHorizontal, BookOpen } from 'lucide-react';
import { separateCamera,formatShotTable, parseShotTable, parseTimedPrompt, storyboardTable, timeShotTable, type ShotTable, type ShotTableRow } from '@jarvis/runtime/videoStudio/browser';
import './shotTableEditor.css';

function emptyShot(description = ''): ShotTableRow {
  return { duration: 5, description, motion: '', source: '' };
}

function openDraft(text: string): { table: ShotTable; structured: boolean; error: string } {
  try {
    const parsed = parseShotTable(text) ?? parseTimedPrompt(text);
    const table = parsed ?? storyboardTable(text, false);
    return { table, structured: !!parsed, error: '' };
  } catch (error) {
    return { table: { shared: '', rows: [] }, structured: true, error: (error as Error).message };
  }
}

function preview(table: ShotTable) {
  try {
    // Blank draft cells still occupy time; never serialize these display placeholders.
    const rows = table.rows.map(row => row.description.trim() ? row : { ...row, description: '…' });
    return { timed: rows.length ? timeShotTable({ ...table, rows }) : [], error: '' };
  } catch (error) {
    return { timed: [], error: (error as Error).message };
  }
}

function serialize(table: ShotTable, structured: boolean) {
  const plain = !structured && !table.shared && table.rows.every(row =>
    row.duration === 5 && !row.motion && !row.action && !row.source && !row.framing && !row.analysis);
  return { structured: !plain, text: plain ? table.rows.map(row => row.description).join('\n') : formatShotTable(table) };
}

const fields = [['framing', '景别'], ['motion', '运镜'], ['description', '镜头描述'], ['analysis', '镜头分析']] as const;

export function ShotTableEditor({ value, disabled, onChange, readOnly = false, footer, renderImage, renderPrompt }: {
  value: string; disabled: boolean; onChange(value: string): void; readOnly?: boolean; footer?: ReactNode;
  renderPrompt?(row: ShotTableRow, sequence: number, shared: string): ReactNode;
  renderImage?(row: ShotTableRow, sequence: number, shared: string): ReactNode;
}) {
  const [draft, setDraft] = useState(() => openDraft(value));
  const [raw, setRaw] = useState<string | null>(() => draft.error ? value : null);
  const [expanded,setExpanded]=useState<number>();
  const [sharedOpen,setSharedOpen]=useState(false);
  const [showOutput,setShowOutput]=useState(false);
  const saved = useRef(value);
  const [dirty, setDirty] = useState(false);
  const scrollArea = useRef<HTMLDivElement>(null);
  const focusAdded = useRef(false);
  const lastDescription = useRef<HTMLTextAreaElement>(null);
  const locked = disabled || readOnly;
  const { table } = draft;
  const { rows, shared } = table;
  const { timed, error } = preview(table);

  useEffect(() => {
    if (saved.current === value) return;
    const next = openDraft(value);
    saved.current = value;
    setDirty(false);
    setExpanded(undefined);
    setDraft(next);
    setRaw(next.error ? value : null);
  }, [value]);

  useEffect(() => {
    if (focusAdded.current) lastDescription.current?.focus();
    focusAdded.current = false;
  }, [rows.length]);

  useEffect(() => {
    const area = scrollArea.current;
    const row = area?.querySelector('tr[data-expanded=true]');
    if (!area || !row) return;
    const header = area.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    area.scrollTop += row.getBoundingClientRect().top - area.getBoundingClientRect().top - header;
  }, [expanded]);

  function save(text: string) {
    if (locked || saved.current === text) return;
    saved.current = text;
    onChange(text);
  }

  function commit(next: ShotTable) {
    if (locked) return;
    const invalid = preview(next).error;
    setDirty(!!invalid);
    if (invalid) {
      setDraft({ ...draft, table: next });
      return;
    }
    const { structured, text } = serialize(next, draft.structured);
    setDraft({ ...draft, table: next, structured });
    save(text);
  }

  function edit(next: ShotTable) {
    setDirty(true);
    setDraft({ ...draft, table: next });
  }

  function update(index: number, patch: Partial<ShotTableRow>) {
    edit({ shared, rows: rows.map((row, i) => i === index ? { ...row, ...patch } : row) });
  }

  function pasteTable(event: ClipboardEvent<HTMLTextAreaElement>) {
    const input = event.currentTarget;
    // Only replace a blank board or an explicitly selected full source document.
    if (locked || input.selectionStart !== 0 || input.selectionEnd !== input.value.length) return;
    if (raw === null && (shared || rows.length)) return;
    const text = event.clipboardData.getData('text/plain');
    const next = openDraft(text);
    if (!next.structured) return;
    event.preventDefault();
    setDirty(false);
    setExpanded(undefined);
    setDraft(next);
    setRaw(next.error ? text : null);
    save(text);
  }

  function move(index: number, offset: number) {
    const next = [...rows];
    const target = index + offset;
    [next[index], next[target]] = [next[target], next[index]];
    setExpanded(target);
    commit({ shared, rows: next });
  }

  function blur() {
    if (dirty) commit(table);
  }

  const issue = raw === null ? error : draft.error;
  const output = (!issue || readOnly) && (raw === null || readOnly) && footer;
  return <section className="studio-shot-editor shot-table nodrag nowheel" aria-label={readOnly ? '分镜结果' : '分镜列表编辑器'}>
    <div className={`shot-layout${output ? ' with-output' : ''}${output && showOutput ? ' show-output' : ''}`}>
    <header className="studio-shot-editor-heading">
      <strong><PanelsTopLeft size={15}/>{readOnly ? '分镜结果' : '分镜编排'}</strong>
      {raw === null && <small>{rows.length} 镜 · {error ? '—' : timed.at(-1)?.end ?? 0} 秒</small>}
      {output && <button className="shot-output-toggle" type="button" aria-pressed={showOutput} onClick={()=>setShowOutput(!showOutput)}>
        <SlidersHorizontal size={14}/>{showOutput?'返回分镜':'输出设置'}
      </button>}
      {!readOnly && <button type="button" className="shot-raw-switch" title={raw===null?'Markdown 原文':'返回表格'} aria-label={raw===null?'Markdown 原文':'返回表格'} disabled={disabled || (raw === null && !!error && dirty)} onClick={() => {
        setShowOutput(false);
        if (raw === null) setRaw(saved.current);
        else {
          const next = openDraft(raw);
          setDraft(next);
          if (!next.error) { save(raw); setRaw(null); }
        }
      }}><Code2 size={15}/><span>{raw === null ? 'Markdown 原文' : '返回表格'}</span></button>}
      {!readOnly && raw === null && <button type="button" className="shot-add" aria-label="添加镜头" title="添加镜头" disabled={disabled || rows.length >= 100}
        onClick={() => { setExpanded(undefined);setShowOutput(false); focusAdded.current = true; commit({ shared, rows: [...rows, emptyShot()] }); }}><Plus size={14} /><span>添加镜头</span></button>}
    </header>
    <div className="shot-sheet-main">
    {issue && <div className="shot-table-error" role="alert">{issue}</div>}
    {raw !== null ? <label className="shot-table-raw">
      {readOnly ? '分镜原文' : '粘贴时间段描述或完整 Markdown 表格，如 0–2秒｜核心启动'}
      <textarea aria-label="分镜原文" onPaste={pasteTable} rows={6} disabled={disabled && !readOnly} readOnly={readOnly} value={raw}
        onChange={event => { setRaw(event.target.value); setDraft(openDraft(event.target.value)); }} onBlur={() => save(raw)} />
    </label> : <>
      {(!readOnly || shared) && <div className="shot-table-shared" data-expanded={sharedOpen}>
        <button type="button" aria-expanded={sharedOpen} onClick={()=>setSharedOpen(!sharedOpen)} title="展开或收起共享设定">
          <BookOpen size={14}/>共享设定<ChevronDown size={13}/>
        </button>
        {readOnly ? <span title={shared}>{shared}</span> : <textarea rows={sharedOpen?4:1} aria-label="共享设定" onPaste={pasteTable} disabled={disabled} value={shared}
          placeholder="全片设定仅供规划，不会自动拼入逐镜请求…" onChange={event => edit({ ...table, shared: event.target.value })} onBlur={blur} />}
      </div>}
      <div className="shot-table-scroll" ref={scrollArea}>
        <table aria-label="分镜表" className={renderImage?'with-visuals':undefined}>
          <thead><tr><th scope="col">编号</th><th scope="col">时长</th>
            {fields.map(([field, title]) => <Fragment key={field}>
              <th scope="col">{title}</th>
              {field==='description'&&renderImage&&<th scope="col">画面</th>}
            </Fragment>)}
          </tr></thead>
          <tbody>{rows.map((row, index) => {
            const label = `镜头 ${index + 1}`;
            const timing = timed[index];
            const open=expanded===index;
            const toggle=()=>setExpanded(open?undefined:index);
            const fieldEditor = (field: typeof fields[number][0], title:string) => readOnly ? <div className="shot-value" title={row[field]}>{row[field] || '—'}</div> :
                <textarea rows={field==='framing'?1:open?6:4} disabled={disabled} value={row[field] ?? ''} placeholder={field==='motion'?'固定、推进、平移、跟拍…':field==='description'?'首帧主体、姿态、环境与光线':title}
                  ref={field === 'description' && index === rows.length - 1 ? lastDescription : undefined}
                  aria-label={field === 'description' ? label : `${label} ${title}`} onBlur={()=>{
                    if(!dirty||field!=='description')return blur();
                    const clean=separateCamera(row.description,row.motion);
                    if(clean.description===row.description)return blur();
                    commit({...table,rows:rows.map((r,i)=>i===index?{...r,...clean}:r)});
                  }}
                  onChange={event => update(index, { [field]: field === 'description' && !draft.structured
                    ? event.target.value.replace(/\n/g, ' ') : event.target.value })} />;
            return <tr key={index} data-expanded={open}>
              <th scope="row"><button className="shot-row-toggle" type="button" aria-label={`${open?'收起':'展开'}${label}`} aria-expanded={open} onClick={toggle}
                title={open?'收起镜头':'展开镜头完整内容'}>{String(index+1).padStart(2,'0')}<ChevronDown size={13}/></button></th>
              <td className="shot-table-duration">{readOnly ? `${row.duration} 秒` : <label className="shot-seconds"><input type="number" inputMode="decimal" min="0.1" max="120" step="0.001"
                aria-label={`${label} 时长秒`} value={Number.isNaN(row.duration) ? '' : row.duration} disabled={disabled}
                onChange={event => update(index, { duration: event.target.valueAsNumber })} onBlur={blur} /><span>秒</span></label>}
                <div className="shot-table-range">{timing ? `${timing.start} – ${timing.end}` : '—'}</div></td>
              {fields.map(([field, title]) => <Fragment key={field}>
              <td data-field={field} data-title={title}>
                {fieldEditor(field,title)}
                {field==='description'&&!issue&&renderPrompt?.(row,index+1,shared)}
                {field==='description' && (row.action||open) && <div className="shot-action">
                  <span>动作与对白</span>
                  {readOnly?<div>{row.action}</div>:<textarea rows={open?3:2} disabled={disabled} aria-label={label+' 动作与对白'}
                    value={row.action??''} placeholder="主体后续动作、对白和转场" onBlur={blur}
                    onChange={event=>update(index,{action:event.target.value})}/>}
                </div>}
                {field === 'analysis' && row.source && <div className="shot-table-source">原文依据：{row.source}</div>}
                {field === 'analysis' && !readOnly && <div className="shot-table-actions">
                <button type="button" disabled={disabled || !index} aria-label={`上移${label}`} title="上移" onClick={() => move(index, -1)}><ArrowUp /></button>
                <button type="button" disabled={disabled || index === rows.length - 1} aria-label={`下移${label}`} title="下移" onClick={() => move(index, 1)}><ArrowDown /></button>
                <button type="button" disabled={disabled || rows.length >= 100} aria-label={`复制${label}`} title="复制" onClick={() => { setExpanded(undefined);commit({ shared, rows: [...rows.slice(0, index), row, ...rows.slice(index)] }); }}><Copy /></button>
                <button type="button" disabled={disabled} aria-label={`删除${label}`} title="删除" onClick={() => { setExpanded(undefined);commit({ shared, rows: rows.filter((_, i) => i !== index) }); }}><Trash2 /></button>
                </div>}
              </td>
              {field==='description'&&renderImage&&<td data-field="visual" data-title="画面">
                {!issue&&renderImage(row,index+1,shared)}
              </td>}
              </Fragment>)}
            </tr>;
          })}</tbody>
        </table>
        {!rows.length && <p>{readOnly ? '暂无镜头' : '添加镜头，或在空白共享设定栏粘贴完整 Markdown 分镜表。'}</p>}
      </div>
    </>}
    </div>
    {output}
    </div>
  </section>;
}
