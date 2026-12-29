import {useEffect,useRef,useState} from 'react';
import type {TimelineClip,VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {boundary,sampleMedia} from '../canvas/mediaCheck';
import {localVisual} from '../canvas/canvasEdits';

export function transitionLength(change:number,left:number,right:number,fps:number){
  if(![change,left,right,fps].every(Number.isFinite)||fps<=0||change<40)return 0;
  const frames=Math.floor(Math.min(.3*fps,left*fps/3,right*fps/3));
  return frames>=2?frames/fps:0;
}

export function CutAdvice({project,clip,next,disabled,choose}:{
  project:VideoProject;clip:TimelineClip;next:TimelineClip;disabled:boolean;choose(value:string):void;
}){
  const [report,setReport]=useState<{difference:number;seconds:number}>();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const active=useRef<AbortController>();
  const a=project.assetIndex[clip.assetId],b=project.assetIndex[next.assetId];
  useEffect(()=>{
    setReport(undefined);setBusy(false);setError('');
    return ()=>active.current?.abort();
  },[project.id,project.headRevision,clip.id,next.id,a?.uri,b?.uri,a?.localVideoUri,b?.localVideoUri]);
  if(!a||!b||!localVisual(project.id,a)||!localVisual(project.id,b))return null;
  async function check(){
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);setError('');setReport(undefined);
    try{
      const fps=project.timeline.fps;
      const left=await sampleMedia(a,controller.signal,Math.max(clip.sourceInSeconds,clip.sourceOutSeconds-1/fps));
      controller.signal.throwIfAborted();
      const right=await sampleMedia(b,controller.signal,next.sourceInSeconds);
      controller.signal.throwIfAborted();
      const difference=boundary(left.frames[0].pixels,right.frames[0].pixels).change;
      const seconds=transitionLength(difference,clip.sourceOutSeconds-clip.sourceInSeconds,next.sourceOutSeconds-next.sourceInSeconds,fps);
      setReport({difference,seconds});
    }catch{if(!controller.signal.aborted)setError('无法解码相邻素材的剪辑边界，未生成建议。');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  return <>
    <button type="button" disabled={disabled||busy} onClick={()=>void check()}>{busy?'正在读取边界…':'分析相邻镜头'}</button>
    {error&&<small role="alert">{error}</small>}
    {report&&<>
      <small role="status">边界灰度差 {report.difference.toFixed(1)} / 255 · {report.seconds?'建议短叠化':'建议硬切'}。按源素材剪辑点抽样，未计入变换、字幕或声音。</small>
      {report.seconds>0&&<button type="button" disabled={disabled} onClick={()=>choose(String(report.seconds))}>填入建议 {report.seconds.toFixed(2)} 秒</button>}
    </>}
  </>;
}
