import {useLayoutEffect,useRef,useState} from 'react';
import {StudioPanelResize} from '../StudioPanelResize';

const key='jarvis.studio.storyboardPanel.v1';
type Size={width?:number;height?:number};
function readSize():Size{
  try{
    const saved=JSON.parse(localStorage.getItem(key)??'{}');
    return {width:Number.isFinite(saved.width)?saved.width:undefined,height:Number.isFinite(saved.height)?saved.height:undefined};
  }catch{return {};}
}

export function StoryboardResize(){
  const anchor=useRef<HTMLDivElement>(null);
  const [size,setSize]=useState(readSize);
  const [limits,setLimits]=useState({width:0,height:0,initialHeight:0});
  useLayoutEffect(()=>{
    const shell=anchor.current?.closest<HTMLElement>('.studio-canvas-shell');
    if(!shell)return;
    const measure=()=>setLimits({width:Math.max(0,shell.clientWidth-32),height:Math.max(0,shell.clientHeight-110),initialHeight:Math.min(610,Math.round(window.innerHeight*.64))});
    measure();
    const observer=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(measure);
    observer?.observe(shell,{box:'border-box'});
    window.addEventListener('resize',measure);
    return ()=>{observer?.disconnect();window.removeEventListener('resize',measure);};
  },[]);
  const width=Math.min(limits.width,Math.max(340,size.width??1420));
  const height=Math.min(limits.height,Math.max(260,size.height??limits.initialHeight));
  useLayoutEffect(()=>{
    const shell=anchor.current?.closest<HTMLElement>('.studio-canvas-shell');
    if(!shell||!height)return;
    // Keep the canvas and its floating toolbar clear of the new panel edge.
    shell.style.setProperty('--node-composer-height',height+'px');
    shell.style.setProperty('--shot-panel-width',width+'px');
    return ()=>{
      shell.style.removeProperty('--node-composer-height');
      shell.style.removeProperty('--shot-panel-width');
    };
  },[width,height]);
  function change(next:Size){
    setSize(next);
    try{localStorage.setItem(key,JSON.stringify(next));}catch{/* Session only. */}
  }
  return <div className="shot-resize" ref={anchor} title="拖动调整分镜面板，双击恢复默认大小" onDoubleClick={()=>change({})}>
    {limits.height>260&&<StudioPanelResize className="shot-resize-top" orientation="horizontal" reverse label="调整分镜面板高度"
      min={260} max={limits.height} value={height} onChange={height=>change({...size,height})}/>}
    {limits.width>340&&(['left','right'] as const).map(side=><StudioPanelResize key={side}
      className={'shot-resize-'+side} orientation="vertical" reverse={side==='left'} dragScale={2}
      label={side==='left'?'从左侧调整分镜面板宽度':'从右侧调整分镜面板宽度'}
      min={340} max={limits.width} value={width} onChange={width=>change({...size,width})}/>)}
  </div>;
}
