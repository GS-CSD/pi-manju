import { runInNewContext } from 'node:vm';
import { describe, it, expect, vi } from 'vitest';
import { codeMotionDriver } from '../renderer/videoStudio/codeMotionDriver';
function harness(recording=false, legacy=false){
  const draw=vi.fn(), post=vi.fn(), events:Record<string,Function>={}, frames:Function[]=[];
  const parent={postMessage:post};const window:any={parent,addEventListener:(name:string,fn:Function)=>{events[name]=fn}};
  if(!legacy)window.renderFrame=draw;
  const recorder={state:'recording',start:vi.fn(),stop:vi.fn(),onstop:undefined};
  const stream={getTracks:()=>[{stop:vi.fn()}]};
  const MediaRecorder=Object.assign(function(){return recorder},{isTypeSupported:()=>true});
  const document={hidden:false,querySelector:()=>({captureStream:()=>stream}),addEventListener:(name:string,fn:Function)=>{events[name]=fn}};
  const script=codeMotionDriver(2,true===recording).replace(/^<script>|<\/script>$/g,'');
  runInNewContext(script,{window,document,performance:{now:()=>0},MediaRecorder,Blob,requestAnimationFrame:(fn:Function)=>{frames.push(fn);return frames.length},cancelAnimationFrame:vi.fn()});
  return {draw,post,events,frames,recorder,parent,document};
}
describe('motion clock',()=>{
  it('seeks and pauses from the owning parent using absolute seconds',()=>{
    const h=harness();expect(h.draw).toHaveBeenLastCalledWith(0);
    h.events.message({source:h.parent,data:{type:'jarvis-code-video-control',seconds:1.25,playing:false}});
    expect(h.draw).toHaveBeenLastCalledWith(1.25);
    h.frames.shift()!(500);expect(h.draw).toHaveBeenLastCalledWith(1.25);
    h.events.message({source:{},data:{type:'jarvis-code-video-control',seconds:0}});
    expect(h.draw).toHaveBeenLastCalledWith(1.25);
  });
  it('ends preview at its exact final frame',()=>{const h=harness();h.frames.shift()!(2200);expect(h.draw).toHaveBeenLastCalledWith(2);expect(h.post).toHaveBeenLastCalledWith(expect.objectContaining({seconds:2}), '*');});
  it('fails recording if the browser suspends frames or becomes hidden',()=>{
    const h=harness(true);h.frames.shift()!(800);expect(h.recorder.stop).toHaveBeenCalled();expect(h.post).toHaveBeenCalledWith(expect.objectContaining({type:'jarvis-code-video-error'}),'*');
    const hidden=harness(true);hidden.document.hidden=true;hidden.events.visibilitychange();expect(hidden.recorder.stop).toHaveBeenCalled();
  });
  it('records until the planned duration and ignores preview seek messages during export',()=>{
    const h=harness(true);expect(h.events.message).toBeUndefined();for(let i=1;i<=8;i++)h.frames.shift()!(i*250);
    expect(h.draw).toHaveBeenLastCalledWith(2);expect(h.recorder.stop).toHaveBeenCalledTimes(1);
  });
  it('retains the old autonomous HTML recording path',()=>{const h=harness(true,true);expect(h.recorder.start).toHaveBeenCalled();h.frames.shift()!(100);expect(h.draw).not.toHaveBeenCalled();});
});
