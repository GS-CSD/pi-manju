/** Trusted controller appended after the authored canvas document. */
export function codeMotionDriver(duration: number, recording: boolean): string {
  return `<script>(()=>{
    const duration=${JSON.stringify(duration)}, recording=${JSON.stringify(recording)};
    const canvas=document.querySelector('canvas');
    const fail=message=>window.parent.postMessage({type:'jarvis-code-video-error',message:String(message).slice(0,500)},'*');
    if(!canvas){fail('没有找到 canvas');return;}
    const deterministic=typeof window.renderFrame==='function';
    let clock=0, playing=true, origin=performance.now(), request=0, recorder, stream, stopped=false;
    const draw=time=>{if(deterministic)window.renderFrame(time);};
    const emit=()=>window.parent.postMessage({type:'jarvis-code-video-time',seconds:clock,playing,deterministic},'*');
    const stop=()=>{if(stopped)return;stopped=true;cancelAnimationFrame(request);if(recorder&&recorder.state!=='inactive')recorder.stop();};
    window.addEventListener('error',event=>{fail(event.message||'动画代码运行失败');stop();});
    document.addEventListener('visibilitychange',()=>{if(recording&&document.hidden){fail('页面暂停显示，录制已停止；请保持剪辑页可见后重试');stop();}});
    try{draw(0);}catch(error){fail(error.message);return;}
    if(recording){
      const types=['video/mp4;codecs=avc1.42E01E','video/mp4'],mime=types.find(type=>MediaRecorder.isTypeSupported(type));
      if(!mime){fail('当前浏览器不支持 MP4 录制');return;}
      try{stream=canvas.captureStream(24);recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:4000000});}catch(error){fail(error.message);return;}
      const chunks=[];
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onerror=()=>{fail('代码视频编码失败');stop();};
      recorder.onstop=()=>{stream.getTracks().forEach(track=>track.stop());window.parent.postMessage({type:'jarvis-code-video-blob',blob:new Blob(chunks,{type:'video/mp4'})},'*');};
      recorder.start(250);origin=performance.now();
    }else{
      window.addEventListener('message',event=>{
        if(event.source!==window.parent||event.data?.type!=='jarvis-code-video-control'||!deterministic)return;
        if(typeof event.data.playing==='boolean')playing=event.data.playing;
        if(Number.isFinite(event.data.seconds))clock=Math.max(0,Math.min(duration,event.data.seconds));
        origin=performance.now()-clock*1000;
        try{draw(clock);emit();}catch(error){fail(error.message);playing=false;}
      });
    }
    let last=origin,lastReport=0;
    const tick=now=>{
      if(stopped)return;
      // Browser recording is real-time; a suspended page must not silently produce a short movie.
      if(recording&&now-last>500){fail('页面绘制暂停，未交付不完整视频');stop();return;}last=now;
      if(playing)clock=Math.min(duration,(now-origin)/1000);
      try{draw(clock);}catch(error){fail(error.message);stop();return;}
      if(!recording&&now-lastReport>100){emit();lastReport=now;}
      if(clock>=duration){if(recording){stop();return;}playing=false;}
      request=requestAnimationFrame(tick);
    };
    emit();request=requestAnimationFrame(tick);
  })();</script>`;
}
