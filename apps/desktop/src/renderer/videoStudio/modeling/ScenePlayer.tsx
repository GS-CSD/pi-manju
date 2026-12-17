import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {Box,Download,Ellipsis,Expand,Minimize,Pause,Play,Trash2,Volume2,VolumeX,X} from 'lucide-react';
import type {StudioNodeAgentAction} from '../canvas/StudioNodeAgentPanel';
import './scenePlayer.css';

export type ScenePreview={title:string;engine:'Three.js'|'Blender';movie?:string;versions?:ReactNode;
  onDelete?():void;deleteDisabled?:boolean;agentAction?:StudioNodeAgentAction};
export const ScenePreviewContext=createContext<ScenePreview|undefined>(undefined);
type Playback={seconds:number;playing:boolean;toggle():void;seek(time:number):void};
function clock(seconds:number){
  const t=Math.max(0,Math.floor(seconds||0));
  return [Math.floor(t/60),t%60].map(n=>String(n).padStart(2,'0')).join(':');
}

export function ScenePlayer({children,tools,movie,duration,fps,resolution,aspectRatio,live,primary,onMovieError,notice,kind}:{
  children?:ReactNode;tools?:ReactNode;movie?:string;duration:number;fps:number;resolution:string;aspectRatio:string;
  live?:Playback;primary?:ReactNode;onMovieError?():void;notice?:ReactNode;kind?:string;
}){
  const info:ScenePreview=useContext(ScenePreviewContext)??{title:'场景预览',engine:'Three.js'};
  const video=useRef<HTMLVideoElement>(null),root=useRef<HTMLDivElement>(null),more=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false),[full,setFull]=useState(false);
  const [time,setTime]=useState(0),[playing,setPlaying]=useState(false),[muted,setMuted]=useState(true);
  const [length,setLength]=useState(duration),[problem,setProblem]=useState('');
  useEffect(()=>{setTime(0);setLength(duration);setPlaying(false);setMuted(true);setProblem('');},[movie,duration]);
  useEffect(()=>{
    const change=()=>setFull(document.fullscreenElement===root.current);
    document.addEventListener('fullscreenchange',change);
    return ()=>document.removeEventListener('fullscreenchange',change);
  },[]);
  const playback:Playback|undefined=movie?{
    seconds:time,playing,
    toggle(){const el=video.current;if(!el)return;if(el.paused)void el.play().catch(()=>setProblem('视频暂时无法播放'));else el.pause();},
    seek(seconds){if(video.current)video.current.currentTime=seconds;}
  }:live;
  const close=()=>{setOpen(false);more.current?.focus();};
  const percent=playback&&length?Math.min(100,playback.seconds/length*100):0;
  const fullscreen=async()=>{
    if(full){
      if(document.fullscreenElement===root.current)await document.exitFullscreen().catch(()=>{});
      setFull(false);return;
    }
    // Embedded browsers may reject native fullscreen. Keep an in-app view
    // with the same controls and exit behavior in those windows.
    if(!document.fullscreenEnabled){setFull(true);return;}
    try{await root.current?.requestFullscreen();}
    catch{setFull(true);}
  };
  useEffect(()=>{
    if(!open&&!full)return;
    const hide=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(open)close();else void fullscreen();}
    };
    document.addEventListener('keydown',hide,true);
    return ()=>document.removeEventListener('keydown',hide,true);
  },[open,full]);
  return <div ref={root} className="scene-player" data-full={full} data-ratio={aspectRatio}
    onKeyDown={e=>{
      if(e.key==='Escape'&&(open||full)){e.preventDefault();e.stopPropagation();if(open)close();else void fullscreen();}
      if(!open&&playback&&e.target===root.current && e.key===' '){e.preventDefault();playback.toggle();}
    }} tabIndex={-1}>
    <header className="scene-player-header">
      <Box size={18} aria-hidden="true"/><strong title={info.title}>{info.title}</strong>
      <span className="scene-player-engine">{info.engine}</span><i/>
      {movie?<a className="scene-player-primary" download={info.title+'.mp4'} href={movie}><Download size={15}/>下载 MP4</a>:primary}
      <button type="button" className="scene-player-icon" ref={more} aria-label="更多操作" title="更多操作" aria-expanded={open}
        onClick={()=>setOpen(!open)}><Ellipsis size={19}/></button>
    </header>
    <div className="scene-player-stage">
      {movie?<video key={movie} ref={video} aria-label="成片预览" src={movie} autoPlay muted={muted} playsInline loop
        onClick={()=>playback?.toggle()} onPlay={()=>{setPlaying(true);setProblem('');}} onPause={()=>setPlaying(false)}
        onTimeUpdate={e=>setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={e=>{const d=e.currentTarget.duration;if(Number.isFinite(d)&&d>0)setLength(d);}}
        onError={()=>{if(onMovieError)onMovieError();else setProblem('视频不可用，请重新导出。');}}/>:children}
      {notice&&<div className="scene-player-notice">{notice}</div>}
      {problem&&<span role="alert" className="scene-player-notice">{problem}</span>}
    </div>
    <footer className="scene-player-bar">
      {playback&&<>
        <button className="scene-player-icon" type="button" aria-label={playback.playing?'暂停':'播放'} onClick={playback.toggle}>
          {playback.playing?<Pause size={17} fill="currentColor"/>:<Play size={17} fill="currentColor"/>}
        </button>
        <time>{clock(playback.seconds)}</time>
        <input type="range" aria-label="播放进度" min={0} max={length} step={1/fps} value={playback.seconds}
          onChange={e=>playback.seek(Number(e.target.value))} style={{background:'linear-gradient(to right,#9ce5ce '+percent+'%,#3a4448 '+percent+'%)'}}/>
        <time>{clock(length)}</time>
        {movie&&<button type="button" className="scene-player-icon" aria-label={muted?'打开声音':'静音'} onClick={()=>setMuted(!muted)}>{muted?<VolumeX size={17}/>:<Volume2 size={17}/>}</button>}
      </>}
      <span className="scene-player-spec" data-playback={!!playback}>{movie?'成片':kind??'实时预览'} · {resolution} · {fps} fps</span>
      <button className="scene-player-icon" type="button" aria-label={full?'退出全屏':'全屏'} onClick={()=>void fullscreen()}>{full?<Minimize size={16}/>:<Expand size={16}/>}</button>
    </footer>
    {open&&<>
      <div className="scene-player-shade" onClick={close}/>
      <aside aria-label="预览操作" className="scene-player-options">
        <header><strong>更多操作</strong><button type="button" aria-label="收起操作" className="scene-player-icon" onClick={close}><X size={16}/></button></header>
        {tools}
        {info.versions}
        {info.onDelete&&<button type="button" className="scene-remove" aria-label="删除此建模节点" disabled={info.deleteDisabled} onClick={info.onDelete}><Trash2 size={14}/>删除节点</button>}
      </aside>
    </>}
  </div>;
}
