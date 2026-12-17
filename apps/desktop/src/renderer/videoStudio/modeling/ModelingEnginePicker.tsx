import {Box,RefreshCw} from 'lucide-react';
import {useEffect,useState} from 'react';
import type {BlenderCapability} from '../../../blenderSceneRenderService';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import './modelingEnginePicker.css';

type Preference='auto'|'blender'|'three';
const storageKey='jarvis.studio.modelingEngine';
export function useModelingEngine(bridge?:VideoStudioBridge) {
  const [preference,setPreference]=useState<Preference>(()=>{
    try { const value=localStorage.getItem(storageKey);return value==='blender'||value==='three'?value:'auto'; }
    catch {return 'auto';}
  });
  const [attempt,setAttempt]=useState(0);
  const [capability,setCapability]=useState<BlenderCapability & {threeFrameExport?:boolean}>();
  const [checking,setChecking]=useState(true);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let live=true;
    setFailed(false);setCapability(undefined);
    if(!bridge?.getModelingEngineCapabilities){setChecking(false);return;}
    setChecking(true);
    async function probe(){
      try{const result=await bridge?.getModelingEngineCapabilities?.(attempt?{refresh:true}:undefined);if(live)setCapability(result);}
      catch{if(live)setFailed(true);}
      finally{if(live)setChecking(false);}
    }
    void probe();return ()=>{live=false;};
  },[bridge,attempt]);
  const usable=Boolean(capability?.available && capability.formats.includes('mp4') && bridge?.renderModelingScene);
  const engine=preference==='blender'||(preference==='auto'&&usable)?'blender' as const:'three' as const;
  return {preference,engine,usable,checking,failed,capability,
    blocked:preference==='auto'&&checking || engine==='blender'&&!usable,
    choose(value:Preference){setPreference(value);try{localStorage.setItem(storageKey,value);}catch{/* Optional. */}},
    refresh(){setAttempt(value=>value+1);}
  };
}

export function ModelingEnginePicker({state,disabled=false,compact=false}:{compact?:boolean;state:ReturnType<typeof useModelingEngine>;disabled?:boolean}) {
  const {checking,capability,usable,failed}=state;
  const status=checking?'正在检测本机 Blender…':failed?'Blender 检测失败':capability?.available
    ? `${capability.version??'已检测到 Blender'} · ${usable?'支持 MP4':'MP4 导出不可用'}`:'未检测到可用的本机 Blender';
  if(compact)return <div className="studio-compact-engine" title={status}>
    <label><Box size={13} aria-hidden="true"/>
      <select aria-label="选择建模引擎" value={state.preference} disabled={disabled}
        onChange={e=>state.choose(e.target.value as Preference)}>
        <option value="auto">自动</option>
        <option value="blender" disabled={!usable}>Blender</option>
        <option value="three">Three.js</option>
      </select>
    </label>
    <button type="button" aria-label="重新检测建模引擎" title={status+' · 重新检测'} disabled={disabled||checking}
      data-warning={!checking&&state.blocked} onClick={state.refresh}><RefreshCw size={12}/></button>
    <span className="studio-engine-status" role="status">{status}</span>
  </div>;
  return <div className="modeling-engine-picker">
    <label>建模引擎<select aria-label="选择建模引擎" value={state.preference} disabled={disabled} onChange={e=>state.choose(e.target.value as Preference)}>
      <option value="auto">自动选择{checking?'':state.engine==='blender'?' · Blender':' · JavaScript'}</option>
      <option value="blender" disabled={!usable}>Blender · 本机</option><option value="three">JavaScript · Three.js</option>
    </select></label>
    <button type="button" disabled={disabled||checking} onClick={state.refresh}>重新检测</button>
    <small role="status">{status}。场景在网页中编辑和预演，MP4 由所选引擎导出。</small>
  </div>;
}
