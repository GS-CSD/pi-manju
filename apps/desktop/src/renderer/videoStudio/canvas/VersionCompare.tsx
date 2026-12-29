import {useEffect,useRef,useState} from 'react';
import type {StudioAsset} from '@jarvis/runtime/videoStudio/browser';
import {previewMediaUri} from '../previewMediaUri';

export function VersionCompare({assets,close}:{assets:StudioAsset[];close():void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [pair,setPair]=useState([0,1]);
  const [error,setError]=useState('');
  const [focus,setFocus]=useState<number>();
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const both=pair.every(i=>assets[i]?.kind==='video') && focus===undefined;
  function sync(){
    const videos=Array.from(dialog.current!.querySelectorAll('video'));
    if(videos.some(v=>!v.paused)){videos.forEach(v=>v.pause());return;}
    videos.forEach(v=>{v.currentTime=0;v.muted=true;});
    void Promise.all(videos.map(v=>v.play())).catch(()=>{videos.forEach(v=>v.pause());setError('播放失败，请检查本地视频。');});
  }
  return <dialog className="version-compare" aria-label="版本对比" aria-modal="true" ref={dialog}
    onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>版本对比</strong>{both&&<button onClick={sync}>同步播放 / 暂停</button>}
      <button onClick={close}>关闭对比</button></header>
    <div>{pair.map((index,side)=>{
      const a=assets[index];
      if(!a || (focus!==undefined && focus!==side))return null;
      const src=previewMediaUri(a);
      return <section key={side}>
        <label>{side?'B':'A'}<select aria-label={side?'版本 B':'版本 A'} value={index} onChange={e=>{
          const value=Number(e.target.value);setError('');
          dialog.current?.querySelectorAll('video').forEach(v=>v.pause());
          setPair(pair.map((v,i)=>i===side?value:v===value?index:v));
        }}>{assets.map((item,i)=><option key={item.id} value={i}>{i+1} · {item.name}</option>)}</select>
        <button onClick={()=>setFocus(focus===undefined?side:undefined)}>{focus===undefined?'放大':'返回对比'}</button></label>
        {a.kind==='video'?<video key={src} src={src} muted controls playsInline onError={()=>setError('视频不可用，请检查本地文件。')}/>:
          <img src={src} alt={a.name} onError={()=>setError('图片不可用，请检查本地文件。')}/>}
      </section>;
    })}</div>
    {error&&<p role="alert">{error}</p>}
  </dialog>;
}
