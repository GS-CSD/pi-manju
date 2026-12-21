import {ffmpeg,mediaInput,EditError} from './ffmpeg';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';

export const frameAt=(t:number,fps:number)=>Math.round(t*fps);
export function frameDiff(a:Uint8Array,b:Uint8Array){
  let total=0;
  for(let i=0;i<a.length;i++)total+=Math.abs(a[i]-b[i]);
  return total/a.length;
}

export function inspectFrames(pixels:Uint8Array,size:number,times:number[],fps:number,cuts:Set<number>){
  const diff=[0],duplicate:number[]=[],jump:number[]=[],abrupt:number[]=[],timing:number[]=[];
  for(let i=0;i<times.length;i++){
    if(!Number.isFinite(times[i]) || Math.abs(times[i]-i/fps)>0.15/fps)timing.push(i);
    if(!i)continue;
    const offset=i*size;
    const delta=frameDiff(pixels.subarray(offset-size,offset),pixels.subarray(offset,offset+size));
    diff.push(delta);
    if(delta<0.32)duplicate.push(i);
  }
  for(let i=1;i<diff.length;i++){
    const nearby=diff.slice(Math.max(1,i-4),i).concat(diff.slice(i+1,i+5)).sort((a,b)=>a-b);
    const baseline=nearby[Math.floor(nearby.length/2)]??0;
    if(cuts.has(i)){
      if(diff[i]>Math.max(24,3*baseline))abrupt.push(i);
    }else if(diff[i]>Math.max(12,4*baseline))jump.push(i);
  }
  return {frames:times.length,fps,duplicate,jump,abrupt,timing};
}

export async function checkMovie(dir:string,signal:AbortSignal,p:VideoProject,count:number){
  const {fps}=p.renderSettings;
  const cuts=new Set(p.timeline.clips.filter(c=>p.assetIndex[c.assetId].kind==='video').map(c=>frameAt(c.startSeconds,fps)));
  const {stdout,stderr}=await ffmpeg(dir,signal,[...mediaInput('out.mp4','mov'),'-an','-vf','scale=80:45,format=gray,showinfo','-vsync','0','-f','rawvideo','-'],32*1024*1024);
  const times=[...stderr.toString().matchAll(/\bpts_time:\s*([-+0-9.e]+)/gi)].map(m=>Number(m[1]));
  if(times.length!==count || stdout.length!==count*3600)throw new EditError('成片帧数与时间线不符，已停止交付。');
  const report=inspectFrames(stdout,3600,times,fps,cuts);
  if(report.timing.length)throw new EditError('成片时间戳不连续，已停止交付。');
  const summary=(frames:number[])=>({count:frames.length,frames:frames.slice(0,24)});
  const shifted:number[]=[];
  const video=p.timeline.clips.filter(c=>p.assetIndex[c.assetId].kind==='video').sort((a,b)=>a.startSeconds-b.startSeconds);
  for(let i=1;i<video.length;i++){
    const left=video[i-1],right=video[i];
    const prev=p.assetIndex[left.assetId],next=p.assetIndex[right.assetId];
    const tail=next.provenance.parentAssetIds.map(id=>p.assetIndex[id]).find(a=>a?.kind==='image' && a.provenance.parentAssetIds.includes(prev.id));
    const meta=tail?.provenance.params;
    const end=meta?.selection==='decoded_last_frame' && typeof meta.sampledAtSeconds==='number'
      ? meta.sampledAtSeconds+1/fps : meta?.outSeconds;
    if(typeof end==='number' && left.trackId===right.trackId &&
      (Math.abs(end-left.sourceOutSeconds)>1.01/fps||right.sourceInSeconds>1.01/fps))shifted.push(frameAt(right.startSeconds,fps));
  }
  return {fps,frames:count,timing:summary(report.timing),duplicate:summary(report.duplicate),
    jump:summary(report.jump),abrupt:summary(report.abrupt),shifted:summary(shifted)};
}
export type FrameReport=Awaited<ReturnType<typeof checkMovie>>;
