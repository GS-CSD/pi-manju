import {threeSceneSchema,type ThreeScenePlan} from '@jarvis/runtime/videoStudio/browser';

import {threeProgramSetup,threeSceneSize} from '../../../canvas/scene/threeProgram';
export {threeSceneSize};
export function threeSceneDocument(input:ThreeScenePlan,runtime:string,requestId:string,record=false) {
  const plan=threeSceneSchema.parse(input),{width,height}=threeSceneSize(plan);
  const config=JSON.stringify({requestId,width,height,duration:plan.durationSeconds,fps:plan.fps,record});
  const safeRuntime=runtime.replace(/<\/script/gi,'<\\/script');
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; media-src blob:; base-uri 'none'; form-action 'none';"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#101719}canvas{display:block;width:100%;height:100%;object-fit:contain}</style></head><body><canvas></canvas><script>${safeRuntime}</script><script>
(()=>{
 const config=${config};
 const send=(type,extra={})=>parent.postMessage({type,requestId:config.requestId,...extra},"*");
 let renderer,program,recorder,frame,stream,ended=false;
 const fail=error=>{if(ended)return;ended=true;cancelAnimationFrame(frame);try{if(recorder?.state==="recording")recorder.stop();}catch{}stream?.getTracks().forEach(t=>t.stop());try{renderer?.dispose();}catch{}
 const message=String(error?.stack??'').includes('updateMorphTargets')?'Mesh 几何体无效。请检查是否漏传 geometry，材质应为第二个参数。':String(error?.message??error).slice(0,1000);
 send("three-error",{message});};
 window.addEventListener("error",e=>fail(e.error??e.message));
 window.addEventListener("unhandledrejection",e=>fail(e.reason));
 try{
  const canvas=document.querySelector("canvas");
  ${threeProgramSetup(plan)}
  draw(0);send("three-ready");
  let start=performance.now(),last=0,paused=false;
  const count=config.duration*config.fps;
  // Only the embedding preview can seek. Recording owns its clock throughout.
  if(!config.record)window.addEventListener("message",event=>{
   const msg=event.data;
   if(event.source!==parent||msg?.requestId!==config.requestId||ended)return;
   if(msg.type==="three-seek"&&Number.isInteger(msg.index)&&msg.index>=0&&msg.index<count){
    paused=true;cancelAnimationFrame(frame);
    try{draw(msg.index/config.fps);last=msg.index;send("three-position",{index:last,paused});}catch(error){fail(error);}
   }else if(msg.type==="three-resume"&&paused){
    paused=false;start=performance.now()-last*1000/config.fps;
    send("three-position",{index:last,paused});frame=requestAnimationFrame(tick);
   }
  });
  if(config.record){
   const mime=["video/mp4;codecs=avc1.42001f","video/mp4"].find(m=>MediaRecorder.isTypeSupported(m));
   if(!mime)throw Error("当前浏览器不支持 MP4 编码");
   stream=canvas.captureStream(config.fps);
   recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:6000000});
   const chunks=[];let bytes=0;
   recorder.ondataavailable=e=>{bytes+=e.data.size;if(bytes>128*1024*1024){fail(Error("视频超过128MB"));return;}if(e.data.size)chunks.push(e.data);};
   recorder.onerror=()=>fail(Error("MP4 编码失败"));
   recorder.onstop=()=>{if(ended)return;ended=true;cancelAnimationFrame(frame);stream.getTracks().forEach(t=>t.stop());program.dispose?.();renderer.dispose();send("three-video",{blob:new Blob(chunks,{type:"video/mp4"})});};
   recorder.start(100);start=performance.now();last=-1;
  }
  const tick=()=>{
   if(ended||paused)return;
   try{
    const elapsed=(performance.now()-start)/1000;
    if(config.record && elapsed>=config.duration){recorder.stop();return;}
    const time=config.record?elapsed:elapsed%config.duration;
    const index=Math.floor(time*config.fps);
    if(index!==last){
     draw(index/config.fps);last=index;
     if(!config.record)send("three-position",{index,paused});
    }
    frame=requestAnimationFrame(tick);
   }catch(error){fail(error);}
  };
  frame=requestAnimationFrame(tick);
 }catch(error){fail(error);}
})();</script></body></html>`;
}

export async function validateThreeSceneVideo(blob:Blob,plan:ThreeScenePlan,signal:AbortSignal) {
  if(!blob.size||blob.size>128*1024*1024||new TextDecoder().decode(await blob.slice(4,8).arrayBuffer())!=='ftyp')throw Error('未获得有效的 MP4 视频');
  const video=document.createElement('video'),url=URL.createObjectURL(blob);
  video.muted=true;
  try{
    await new Promise<void>((resolve,reject)=>{
      const finish=(error?:Error)=>{clearTimeout(timer);signal.removeEventListener('abort',abort);video.onloadedmetadata=null;video.onerror=null;error?reject(error):resolve();};
      const abort=()=>finish(new Error('导出已取消'));
      const timer=setTimeout(()=>finish(new Error('视频解码超时')),10000);
      video.onloadedmetadata=()=>finish();video.onerror=()=>finish(new Error('无法解码导出视频'));
      signal.addEventListener('abort',abort,{once:true});
      if(signal.aborted){abort();return;}
      video.src=url;
    });
    signal.throwIfAborted();
    const size=threeSceneSize(plan);
    if(video.videoWidth!==size.width||video.videoHeight!==size.height||!Number.isFinite(video.duration)||Math.abs(video.duration-plan.durationSeconds)>.3)throw Error('视频尺寸或时长不符，请保持页面可见后重新导出');
  }finally{video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
}
