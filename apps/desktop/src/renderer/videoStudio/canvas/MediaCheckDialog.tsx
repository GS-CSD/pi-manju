import {useEffect,useRef,useState} from 'react';
import type {StudioAsset} from '@jarvis/runtime/videoStudio/browser';
import {boundary,sampleMedia} from './mediaCheck';
import './agentSelection.css';

type Report=Awaited<ReturnType<typeof sampleMedia>>;
export function MediaCheckDialog({assets,close}:{assets:StudioAsset[];close():void}){
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=modal.current!;el.showModal();return ()=>el.close();},[]);
  const [pair,setPair]=useState([assets[0]?.id,assets[1]?.id??'']);
  const [reports,setReports]=useState<Report[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const active=useRef<AbortController>();
  useEffect(()=>()=>active.current?.abort(),[]);
  async function check(){
    if(busy)return;
    const controller=new AbortController();
    active.current=controller;setBusy(true);setError('');setReports([]);
    try{
      const result=[];
      for(const id of pair.filter(Boolean)){
        const asset=assets.find(a=>a.id===id);
        if(!asset)throw Error('素材已更新，请重新选择。');
        result.push(await sampleMedia(asset,controller.signal));
      }
      if(!controller.signal.aborted)setReports(result);
    }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  const cut=reports.length===2?boundary(reports[0].frames.at(-1)!.pixels,reports[1].frames[0].pixels):undefined;
  return <dialog className="agent-selection media-check" ref={modal} aria-label="本地画面质检" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>本地画面质检</strong><button type="button" onClick={close}>关闭质检</button></header>
    <section>
      <small>按 A → B 的顺序检查衔接。只读取所选本地素材，不上传、不修改时间线。</small>
      {pair.map((id,side)=><div key={side}>
        <span>{side?'B':'A'}</span>
        <select aria-label={side?'后镜头':'前镜头'} value={id} disabled={busy} onChange={e=>{
          const next=e.target.value;setReports([]);setError('');
          setPair(pair.map((value,index)=>index===side?next:value===next?id:value));
        }}>
          {side===1&&<option value="">只检查 A</option>}
          {assets.map((a,i)=><option key={a.id} value={a.id}>{i+1} · {a.name} · {a.kind==='video'?'视频':'图片'}</option>)}
        </select>
      </div>)}
      <button type="button" disabled={busy||!pair[0]} onClick={()=>void check()}>{busy?'正在解码…':'检查画面'}</button>
      {error&&<p role="alert">{error}</p>}
    </section>
    {reports.map((r,i)=><section key={i} className="sample-report">
      <strong>{i?'B':'A'} · {r.name} · {r.width} × {r.height} {r.duration&&' · '+r.duration.toFixed(2)+' 秒'}</strong>
      {r.frames.map((frame,index)=><div key={index}>
        <span>{r.duration?frame.t.toFixed(2)+' s':'静帧'}</span>
        <span>亮度 {frame.mean.toFixed(1)} · 反差 {frame.deviation.toFixed(1)}</span>
        <b>{frame.warning||'—'}</b>
      </div>)}
    </section>)}
    {cut&&<section><strong>衔接差异 · {cut.change.toFixed(1)} / 255</strong><p>{cut.advice}</p></section>}
    <section><small>每帧缩至 64 × 36，亮度为灰度均值，反差为标准差。视频仅抽查开头、中间和接近结尾的画面。衔接差异为 A 末样本与 B 首样本的平均绝对灰度差。只供目测复核，无法判断角色、剧情或声音。</small></section>
  </dialog>;
}
