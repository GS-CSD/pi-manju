import { Film, Upload, LoaderCircle } from 'lucide-react';
import './videoStylePanel.css';
import { useEffect, useRef, useState } from 'react';
import type { DiscoveredModel, StudioNode } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { loadLocalAssetFile } from './localAssetStore';
import { sampleVideoBlob } from './sampleVideoFrames';
import { measureStyle, styleDirections, styleProfileSchema, type StyleProfile } from './styleProfile';

export function VideoStylePanel({ projectId, node, disabled, models, bridge, scenes, onApplyPalette, onSave, onCompose }: {
  projectId:string; node:StudioNode; disabled:boolean; models:DiscoveredModel[]; bridge?:VideoStudioBridge;
  scenes:StudioNode[]; onApplyPalette:(id:string,profile:StyleProfile)=>void;
  onSave:(value:StyleProfile)=>void; onCompose:(direction:string)=>void;
}) {
  const parsed=styleProfileSchema.safeParse(node.params.styleProfile);
  const profile=parsed.success?parsed.data:undefined;
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[choice,setChoice]=useState(''),[consent,setConsent]=useState(false);
  const options=models.filter(m=>m.capabilities.some(c=>c.id==='chat.completions' && c.verified && c.status!=='rejected'));
  const [loaded,setLoaded]=useState<{key:string;urls:string[]}>();
  const frameKey=JSON.stringify(profile?.frames.map(f=>f.assetId)??[]);
  useEffect(()=>{
    let closed=false;
    if(!profile)return;
    Promise.all(profile.frames.map(async frame=>{
      const blob=await loadLocalAssetFile(projectId,frame.assetId);
      if(!blob)throw Error('参考缩略图不在此浏览器中，请重新上传。');
      return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('读取参考帧失败。'));reader.readAsDataURL(blob)});
    })).then(urls=>{if(!closed)setLoaded({key:frameKey,urls})}).catch(e=>{if(!closed)setError(e.message)});
    return ()=>{closed=true};
  },[projectId,frameKey]);
  const urls=loaded?.key===frameKey?loaded.urls:undefined;
  const [subject,setSubject]=useState('');
  const [target,setTarget]=useState('');
  const active=useRef<AbortController>();
  useEffect(()=>()=>active.current?.abort(),[]);
  async function run(task:(signal:AbortSignal)=>Promise<StyleProfile>) {
    active.current?.abort();const call=new AbortController();active.current=call;setBusy(true);setError('');
    try {const result=await task(call.signal);if(!call.signal.aborted)onSave(result);}
    catch(e){if(!call.signal.aborted)setError(e instanceof Error?e.message:'参考画风读取失败。');}
    finally{if(!call.signal.aborted)setBusy(false);}
  }
  const filePicker=useRef<HTMLInputElement>(null);
  const [dragging,setDragging]=useState(false);
  function importReference(file?:File) {
    if(!file||disabled||busy)return;
    setConsent(false);
    void run(async signal=>{
      const {durationSeconds,frames}=await sampleVideoBlob(file,signal);
      return measureStyle(projectId,file.name,durationSeconds,frames);
    });
  }
  return <section className="video-style-panel" aria-label="视频画风参考" aria-busy={busy}>
    <input hidden ref={filePicker} type="file" aria-label="上传画风参考视频" accept="video/mp4,.mp4" disabled={disabled||busy} onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';importReference(file);
    }}/>
    <div className={`style-upload${dragging?' is-dragging':''}${profile?' has-reference':''}`}
      onDragOver={e=>{if(!e.dataTransfer.types.includes('Files'))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect=disabled||busy?'none':'copy';setDragging(!disabled&&!busy);}}
      onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDragging(false);}}
      onDrop={e=>{
        e.preventDefault();e.stopPropagation();setDragging(false);
        if(disabled||busy)return;
        if(e.dataTransfer.files.length!==1){setError('请每次拖入一个参考视频。');return;}
        importReference(e.dataTransfer.files[0]);
      }}>
      <span className="style-upload-icon" aria-hidden="true">{busy?<LoaderCircle size={23}/>:<Film size={23}/>}</span>
      <div className="style-upload-copy"><strong>{dragging?'松开以上传视频':profile?profile.source:'拖入参考视频'}</strong>
        <small>{profile?`${profile.duration.toFixed(1)} 秒 · 已提取 3 帧`:'MP4 · 最大 128 MiB · 最长 10 分钟'}</small>
      </div>
      <button className="style-file-action" type="button" disabled={disabled||busy} onClick={()=>filePicker.current?.click()}>
        <Upload size={15} aria-hidden="true"/>{profile?'更换视频':'选择视频'}
      </button>
    </div>
    {!profile&&!busy&&<small className="style-sampling-note">在本机提取前、中、后三帧，分析配色与明暗。</small>}
    {busy&&<span role="status">正在分析参考画面…</span>}{error&&<p role="alert">{error}</p>}
    {profile&&<><div className="style-frame-strip">{profile.frames.map((f,i)=><figure key={i}><img alt={'参考帧 '+(i+1)} src={urls?.[i]}/><figcaption>{f.seconds.toFixed(1)} 秒</figcaption></figure>)}</div>
    <div className="style-swatches" aria-label="参考配色">{profile.palette.map(c=><span key={c} title={c} style={{backgroundColor:c}}/>)}</div>
    <p>{profile.notes}</p>{profile.visualNotes&&<p>{profile.visualNotes}</p>}
    <details><summary>分析线条、材质与构图</summary>
      <select aria-label="画风分析模型" value={choice} disabled={disabled||busy} onChange={e=>{setChoice(e.target.value);setConsent(false);}}><option value="">选择支持图片的模型</option>{options.map(m=><option key={JSON.stringify([m.connectionId,m.remoteId])} value={JSON.stringify([m.connectionId,m.remoteId])}>{m.displayName}</option>)}</select>
      <label><input type="checkbox" disabled={!choice||busy||disabled} checked={consent} onChange={e=>setConsent(e.target.checked)}/>同意将三张参考缩略图发送给所选视觉模型</label>
      <button type="button" disabled={!urls||!choice||!consent||disabled||busy||!bridge?.analyzeShot} onClick={()=>void run(async()=>{
        const [connectionId,modelId]=JSON.parse(choice);const result=await bridge!.analyzeShot!({purpose:'style',connectionId,modelId,confirmedImageInput:true,shotPrompt:'提取可复用的视觉风格',durationSeconds:profile.duration,frames:profile.frames.map((f,i)=>({seconds:f.seconds,mimeType:'image/jpeg',dataUrl:urls![i]}))});
        return {...profile,visualNotes:result.summary};
      })}>分析画风细节</button>
    </details>{scenes.length>0&&<><label>已有建模场景<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">选择要调整的场景</option>{scenes.map(scene=><option key={scene.id} value={scene.id}>{scene.title}</option>)}</select></label><button type="button" disabled={!target||disabled||busy} onClick={()=>onApplyPalette(target,profile)}>应用参考配色并预览</button></>}
    <label>新场景内容<input value={subject} placeholder="例如：冰原上的行星发动机" onChange={e=>setSubject(e.target.value)}/></label><button type="button" disabled={disabled||busy||!subject.trim()} onClick={()=>onCompose(`用 Blender 创建一个可编辑的 3D 场景：${subject.trim()}。参考画风如下：\n${styleDirections(profile)}\n通过材质、配色、灯光和机位尽量还原上述视觉特征。请在画布上新增建模场景节点。`)}>用此画风在右侧 Agent 建模</button></>}
  </section>;
}
