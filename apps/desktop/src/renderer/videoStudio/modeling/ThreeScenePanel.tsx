import {useContext,useEffect,useRef,useState} from 'react';
import {threeSceneSchema,type ThreeScenePlan} from '@jarvis/runtime/videoStudio/browser';
import {ScenePlayer,ScenePreviewContext} from './ScenePlayer';
import {Download,LoaderCircle,RotateCw,Sparkles} from 'lucide-react';
import {threeSceneDocument,validateThreeSceneVideo} from './threeSceneSandbox';
import './threeScenePanel.css';

export function ThreeScenePanel({value,goal,disabled,onSave,onGenerate,onVideo,onBackground,repair}:{repair?:{label:string;key:string;run:(signal:AbortSignal)=>Promise<string>};value?:unknown;goal?:string;disabled?:boolean;onSave(plan:ThreeScenePlan):void|boolean;onGenerate():void;onBackground?():void;onVideo(blob:Blob,plan:ThreeScenePlan,signal:AbortSignal):Promise<void>}) {
  const parsed=threeSceneSchema.safeParse(value),plan=parsed.success?parsed.data:undefined;
  const source=plan?.script??'';
  const scopeKey=JSON.stringify(plan);
  const info=useContext(ScenePreviewContext);
  const [unavailable,setUnavailable]=useState('');
  const [fileError,setFileError]=useState(false);
  const movie=info?.movie&&info.movie!==unavailable?info.movie:undefined;
  const [error,setError]=useState(''),[status,setStatus]=useState('');
  const [document,setDocument]=useState(''),[busy,setBusy]=useState(false);
  const [position,setPosition]=useState<{index:number;paused:boolean}>();
  const [autoRepair,setAutoRepair]=useState(false);
  const [repairing,setRepairing]=useState(false);
  const fixing=useRef<AbortController>();

  const frame=useRef<HTMLIFrameElement>(null);
  const request=useRef<{id:string;controller:AbortController;timer?:ReturnType<typeof setTimeout>;plan:ThreeScenePlan;record:boolean;repairKey?:string}>();
  const current=useRef({source,onVideo,onSave,repair,disabled});current.current={source,onVideo,onSave,repair,disabled};
  function stop(){const active=request.current;request.current=undefined;active?.controller.abort();clearTimeout(active?.timer);setPosition(undefined);setBusy(false);setDocument('');}
  useEffect(()=>{
    setStatus('');setError('');stop();setRepairing(false);setAutoRepair(false);

    return ()=>{
      fixing.current?.abort();fixing.current=undefined;
      const active=request.current;active?.controller.abort();clearTimeout(active?.timer);request.current=undefined;
    };
  },[scopeKey]);
  useEffect(()=>{setAutoRepair(false);},[repair?.key]);
  async function fix(){
    const before=current.current;
    if(!before.repair||before.disabled||fixing.current||!plan)return;
    const controller=new AbortController();fixing.current=controller;
    setBusy(true);setRepairing(true);setStatus('正在隔离试渲，如有源码错误将自动修复一次并复测…');
    try{
      const script=await before.repair.run(controller.signal);
      if(controller.signal.aborted)return;
      if(before.source!==current.current.source||before.repair.key!==current.current.repair?.key||current.current.disabled)
        throw Error('当前场景或模型已变化，未覆盖源码。');
      if(script===before.source){setError('隔离试渲通过，本页预览失败。请重试预览。');return;}
      const next=threeSceneSchema.parse({...plan,script});
      if(current.current.onSave(next)===false){throw Error('无法应用修复版本。');}
    }catch(e){
      if(!controller.signal.aborted){setStatus('');setError(e instanceof Error?e.message:'修复失败，保留原版本。');}
    }finally{
      if(fixing.current===controller){fixing.current=undefined;setBusy(false);setRepairing(false);}
    }
  }
  useEffect(()=>{
    const receive=(event:MessageEvent)=>{
      const active=request.current;
      if(!active || event.source!==frame.current?.contentWindow || event.data?.requestId!==active.id)return;
      if(event.data.type==='three-position' && !active.record){
        const {index,paused}=event.data;
        if(Number.isInteger(index)&&index>=0&&index<active.plan.fps*active.plan.durationSeconds&&typeof paused==='boolean')setPosition({index,paused});
      }
      if(event.data.type==='three-error'){
        setStatus('');setError(String(event.data.message).slice(0,1000));stop();
        if(active.repairKey && active.repairKey===current.current.repair?.key)void fix();
      }
      if(event.data.type==='three-ready'){setStatus(active.record?'正在录制 MP4…':'场景代码已运行');if(!active.record){clearTimeout(active.timer);setPosition({index:0,paused:false});setBusy(false);}}
      if(event.data.type==='three-video' && active.record && event.data.blob instanceof Blob){
        active.record=false;clearTimeout(active.timer);setStatus('正在验证并保存视频…');
        void (async()=>{
          await validateThreeSceneVideo(event.data.blob,active.plan,active.controller.signal);
          if(request.current!==active || current.current.source!==active.plan.script)throw Error('源码已变化，请重新导出');
          await current.current.onVideo(event.data.blob,active.plan,active.controller.signal);
          if(request.current===active){setStatus('MP4 已保存到画布');setBusy(false);}
        })().catch(cause=>{if(request.current===active){setStatus('');setError(cause instanceof Error?cause.message:'导出失败');stop();}});
      }
    };
    window.addEventListener('message',receive);return ()=>window.removeEventListener('message',receive);
  },[scopeKey]);
  async function run(record:boolean){
    if(!plan||(record&&(disabled||busy)))return;
    stop();setBusy(true);setError('');setStatus('准备 Three.js 运行环境…');
    const active={id:crypto.randomUUID(),controller:new AbortController(),timer:undefined as ReturnType<typeof setTimeout>|undefined,plan,record,repairKey:!record&&autoRepair?repair?.key:undefined};request.current=active;
    try{
      active.timer=setTimeout(()=>{
        if(request.current===active){stop();setStatus('');setError('加载预览超时，请重试。');}
      },15000);
      const response=await fetch('./runtime/three-sandbox.js',{signal:active.controller.signal,redirect:'error'});
      if(!response.ok)throw Error('Three.js 运行库未就绪，请重新构建前端');
      const runtime=await response.text();
      if(!runtime.includes('THREE')||runtime.startsWith('<'))throw Error('Three.js 运行库加载失败');
      if(request.current!==active)return;
      clearTimeout(active.timer);
      setDocument(threeSceneDocument(plan,runtime,active.id,record));
      active.timer=setTimeout(()=>{if(request.current===active){setStatus('');setError('场景运行或录制超时');stop();}},record?(plan.durationSeconds+20)*1000:15000);
    }catch(cause){if(request.current===active){setStatus('');setError(cause instanceof Error?cause.message:'运行失败');stop();}}
  }
  useEffect(()=>{
    if(!plan)return;
    if(movie){stop();return;}
    // The preview stays inside the existing network-disabled, opaque sandbox.
    const timer=setTimeout(()=>void run(false),0);
    return ()=>clearTimeout(timer);
  },[scopeKey,movie]);
  useEffect(()=>{
    if(autoRepair && request.current && !request.current.record)request.current.repairKey=repair?.key;
    else if(request.current)request.current.repairKey=undefined;
  },[autoRepair,repair?.key]);
  if(!plan)return <section className="three-scene-panel"><h3>Three.js 场景</h3><p>{goal||'还没有可播放的场景。'}</p>
    <button type="button" disabled={disabled} onClick={onGenerate}>生成场景</button></section>;
  const count=plan.durationSeconds*plan.fps;
  function seek(index?:number) {
    const active=request.current;
    if(!active||active.record||busy)return;
    frame.current?.contentWindow?.postMessage({type:index===undefined?'three-resume':'three-seek',requestId:active.id,index},'*');
  }
  const exportVideo=()=>{if(onBackground){stop();onBackground();}else void run(true);};
  const recording=!!request.current?.record;
  return <ScenePlayer movie={movie} onMovieError={()=>{setFileError(true);setUnavailable(movie??'');}} duration={plan.durationSeconds} fps={plan.fps} resolution={plan.output.resolution} aspectRatio={plan.output.aspectRatio}
    primary={<button type="button" className="scene-player-primary" disabled={busy||disabled} onClick={exportVideo}><Download size={15}/>导出 MP4</button>}
    live={position&&!busy?{seconds:position.index/plan.fps,playing:!position.paused,
      toggle:()=>seek(position.paused?undefined:position.index),seek:seconds=>seek(Math.min(count-1,Math.round(seconds*plan.fps)))}:undefined}
    tools={<>
      <button type="button" disabled={disabled||busy} onClick={onGenerate}><Sparkles size={15}/>让 Agent 调整场景</button>
      {movie&&<button type="button" onClick={()=>{setFileError(false);setUnavailable(movie);}}>查看实时预览</button>}
      {!movie&&info?.movie&&<button type="button" onClick={()=>{stop();setFileError(false);setUnavailable('');}}>播放已导出视频</button>}
      {fileError&&<p role="alert">上次导出的视频无法读取，当前显示实时画面。</p>}
      {!movie&&onBackground&&<button type="button" disabled={busy||disabled} onClick={()=>void run(true)}>实时录制</button>}
      {!movie&&repair&&<label><input type="checkbox" disabled={busy||disabled} checked={autoRepair} onChange={e=>setAutoRepair(e.target.checked)}/>
        预览出错时由 {repair.label} 修复一次，复测通过后保存（可能计费）</label>}
    </>}
    notice={recording?<><span role="status">{status}</span><button type="button" onClick={()=>{stop();setStatus('');void run(false);}}>取消录制</button></>:undefined}>
    {document&&<iframe ref={frame} title="Three.js 场景沙箱" sandbox="allow-scripts" srcDoc={document}/>}
    {(!document||!position)&&!recording&&<div className="scene-player-empty">
      {error&&!repairing?<><p role="alert">{error}</p>
        <button type="button" disabled={busy} onClick={()=>void run(false)}><RotateCw size={15}/>重试预览</button>
        {repair&&<button type="button" disabled={busy||disabled} onClick={()=>void fix()}>修复并复测（可能计费）</button>}</>:
        <><LoaderCircle className="scene-loading" size={26}/><p role="status">{status||'正在加载预览…'}</p></>}
      {repairing&&<button type="button" onClick={()=>{fixing.current?.abort();fixing.current=undefined;setRepairing(false);setBusy(false);setStatus('');}}>停止修复</button>}
    </div>}
  </ScenePlayer>;
}
