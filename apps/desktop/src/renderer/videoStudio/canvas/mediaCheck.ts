import type {StudioAsset} from '@jarvis/runtime/videoStudio/browser';
import {previewMediaUri} from '../previewMediaUri';

export function luminance(rgba:Uint8ClampedArray){
  if(!rgba.length||rgba.length%4)throw Error('无法读取像素。');
  const pixels=new Uint8Array(rgba.length/4);
  let sum=0,squares=0;
  for(let i=0;i<pixels.length;i++){
    const offset=i*4;
    const y=Math.round(.2126*rgba[offset]+.7152*rgba[offset+1]+.0722*rgba[offset+2]);
    pixels[i]=y;sum+=y;squares+=y*y;
  }
  const mean=sum/pixels.length;
  const deviation=Math.sqrt(Math.max(0,squares/pixels.length-mean*mean));
  return {pixels,mean,deviation,warning:mean<12?'接近全黑':mean>243?'接近全白':deviation<5?'反差很低':''};
}

export function boundary(first:Uint8Array,second:Uint8Array){
  if(!first.length||first.length!==second.length)throw Error('缺少完整的画面样本。');
  let total=0;
  for(let i=0;i<first.length;i++)total+=Math.abs(first[i]-second[i]);
  const change=total/first.length;
  return {change,advice:change<8?'画面接近，建议直接切换，留意是否重复停帧。':
    change<40?'变化适中，建议先试硬切，检查运动方向。':
    '画面差异较大。若需平顺衔接，可试短叠化。若有意切换场景，可保留硬切。'};
}

function ready(element:HTMLElement,event:string,signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    const timeout=setTimeout(fail,8000);
    function cleanup(){
      clearTimeout(timeout);
      element.removeEventListener(event,done);
      element.removeEventListener('error',fail);
      signal.removeEventListener('abort',fail);
    }
    function done(){cleanup();resolve();}
    function fail(){cleanup();reject(Error('本地素材解码失败或读取超时，请检查文件。'));}
    element.addEventListener(event,done);
    element.addEventListener('error',fail);
    signal.addEventListener('abort',fail);
    if(signal.aborted)fail();
  });
}

// Callers must first validate the asset using localVisual or localVersions.
export async function sampleMedia(asset:StudioAsset,signal:AbortSignal,at?:number){
  const canvas=document.createElement('canvas');
  canvas.width=64;canvas.height=36;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw Error('无法读取本地画面。');
  const src=previewMediaUri(asset);
  const el=asset.kind==='video'?document.createElement('video'):new Image();
  const video=el instanceof HTMLVideoElement?el:undefined;
  try{
    if(video){video.muted=true;video.playsInline=true;video.preload='auto';}
    const loaded=ready(el,video?'loadeddata':'load',signal);
    el.src=src;
    await loaded;
    const width=video?video.videoWidth:(el as HTMLImageElement).naturalWidth;
    const height=video?video.videoHeight:(el as HTMLImageElement).naturalHeight;
    if(!width||!height||video&&(!Number.isFinite(video.duration)||video.duration<=0))throw Error('素材尺寸或时长不可用。');
    if(video&&at!==undefined&&(!Number.isFinite(at)||at<0||at>=video.duration))throw Error('剪辑采样点超出素材时长。');
    const times=video&&at!==undefined?[at]:video?[0,video.duration/2,Math.max(video.duration*.9,video.duration-.04)]:[0];
    const frames=[];
    for(const t of times){
      if(signal.aborted)throw Error('已停止检查。');
      if(video&&t>0){
        const seek=ready(video,'seeked',signal);
        video.currentTime=t;await seek;
      }
      ctx.drawImage(el,0,0,64,36);
      frames.push({...luminance(ctx.getImageData(0,0,64,36).data),t});
    }
    return {name:asset.name,width,height,frames,duration:video?.duration};
  }finally{
    el.removeAttribute('src');video?.load();
  }
}
