import {Image as Picture} from 'lucide-react';
import {NodeImagePreview} from '../NodeImagePreview';
import {tailFrameLabel,frameForRow, type StoryboardFrames} from './storyboardFrames';
import { useMemo } from 'react';
import { storyboardTable, type ShotTable } from '@jarvis/runtime/videoStudio/browser';
import './storyboardCard.css';

function readBoard(text: string, generated: boolean, awaitingResult: boolean): ShotTable | undefined {
  if (!text.trim()) return { shared: '', rows: [] };
  try { return storyboardTable(text, generated || awaitingResult); }
  catch {
    if (awaitingResult && !text.includes('|')) return {shared:'', rows:[]};
    return undefined;
  }
}

export function StoryboardCard({ frames, text, generated, status, awaitingResult }: {
  frames?: StoryboardFrames; text: string; generated: boolean; status: string; awaitingResult: boolean;
}) {
  const table = useMemo(() => readBoard(text, generated, awaitingResult), [text, generated, awaitingResult]);
  const total = table?.rows.reduce((ms, row) => ms + Math.round(row.duration * 1000), 0) ?? 0;
  const stills=useMemo(()=>table?.rows.map((row,i)=>frameForRow(frames,i+1,table.shared,row)) ?? [],[table,frames]);
  const ready=stills.filter(s=>s.asset).length;
  let elapsed = 0;
  return <section className="studio-storyboard-sheet board-card" aria-label="分镜卡片">
    <div className="board-caption">
      <strong>分镜表</strong>
      {!!stills.length && <span className="board-frames-count"><Picture size={13}/>{stills.some(s=>s.asset?.provenance.source==='upload')?'画面':'首帧'} {ready}/{stills.length}</span>}
      {generated && <span>{status}</span>}
      {table && <b><span>{table.rows.length} 个镜头</span> · {total / 1000} 秒</b>}
    </div>
    {table?.shared && <div className="board-shared"><b>共同设定</b><span title={table.shared}>{table.shared}</span></div>}
    <div className="board-scroll nodrag nowheel nopan" tabIndex={0} role="region" aria-label="查看分镜行">
      <table aria-label="分镜表">
        <colgroup><col/><col/><col/><col/><col/><col/><col/></colgroup>
        <thead><tr>{['编号','时长','景别','运镜','镜头描述','画面','镜头分析'].map(name => <th scope="col" key={name}>{name}</th>)}</tr></thead>
        <tbody>{table?.rows.map((row, index) => {
          const start = elapsed / 1000;
          elapsed += Math.round(row.duration * 1000);
          const frame=stills[index];
          return <tr key={index}>
            <th scope="row">{String(index + 1).padStart(2,'0')}</th>
            <td><b>{row.duration} 秒</b><small>{start}–{elapsed / 1000}s</small>
              <span className="board-time" aria-hidden="true"><i style={{left:(start*100000/total)+'%',width:(row.duration*100000/total)+'%'}}/></span></td>
            <td data-field="framing"><div title={row.framing}>{row.framing || '—'}</div></td>
            <td><div title={row.motion}>{row.motion || '—'}</div></td>
            <td data-field="description"><div title={row.description}>{row.description||'—'}</div>{row.action&&<small title={row.action}>动作与对白 · {row.action}</small>}</td>
            <td className="board-visual">
              {frame.asset?.provenance.source==='derived' && <small title={tailFrameLabel(frame.asset)}>{tailFrameLabel(frame.asset)}</small>}
              {frame.asset?.provenance.source==='upload' && <small>建模参考图</small>}
              {frame.asset ? <NodeImagePreview compact key={frame.asset.id+frame.asset.uri} uri={frame.asset.uri} title={`画布第 ${index+1} 镜首帧`}/>
                : <span className="board-pending"><Picture size={16}/>{frame.issue}</span>}
            </td>
            <td><div title={row.analysis || row.source}>{row.analysis || row.source || '—'}</div></td>
          </tr>;
        })}</tbody>
      </table>
      {!table?.rows.length && <p>{!table ? '分镜表格式有误，请打开编辑器核对原文' : awaitingResult ? '等待生成分镜表' : '接入文本和参考图，或点击「编辑分镜」添加镜头'}</p>}
    </div>
  </section>;
}
