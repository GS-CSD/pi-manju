import type {TimelineClip,VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {AudioPeaks} from './audioWaveform';
import {validateSubtitleCues} from './subtitles';
import {previewMediaUri} from '../previewMediaUri';

export function localVoiceClips(p:VideoProject){
  const tracks=new Set(p.timeline.tracks.filter(t=>t.kind==='voice').map(t=>t.id));
  return p.timeline.clips.filter(c=>{
    const a=p.assetIndex[c.assetId];
    if(!tracks.has(c.trackId)||a?.kind!=='audio')return false;
    const uri=previewMediaUri(a);
    const host=/^\/api\/jarvis\/studio-media\/([\w-]+)\/[\w-]+\/[\w-]+\.wav$/i.exec(uri);
    return host?host[1]===p.id:/^blob:|^(?:\.\/)?recovered-media\/[\w-]+\/[\w-]+\/[\w-]+\.mp3$/i.test(uri);
  });
}

// Peak-envelope segmentation, for clean voice recordings with audible pauses.
// Detect on source time, then translate each interval into the trimmed timeline.
export function alignDialogue(peaks:AudioPeaks,clip:TimelineClip,transcript:string,pause:number){
  const lines=transcript.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!lines.length||lines.length>200)throw Error('请按顺序填写 1 到 200 行对白。');
  const {minima,maxima,duration}=peaks;
  if(!minima.length||minima.length!==maxima.length||!Number.isFinite(duration)||duration<=0||
    clip.sourceInSeconds<0||clip.sourceOutSeconds>duration+.001||![.2,.35,.6].includes(pause))
    throw Error('波形范围或停顿设置无效。');
  const step=duration/maxima.length;
  const first=Math.floor(clip.sourceInSeconds/step),last=Math.min(Math.ceil(clip.sourceOutSeconds/step),maxima.length);
  const peak=(i:number)=>Math.max(Math.abs(minima[i]),Math.abs(maxima[i]));
  let highest=0;
  for(let i=first;i<last;i++)highest=Math.max(highest,peak(i));
  const threshold=Math.max(.015,highest*.09);
  const segments:{from:number;to:number;active:number}[]=[];
  for(let i=first;i<last;i++)if(peak(i)>=threshold){
    const prev=segments.at(-1);
    if(prev&&(i-prev.to)*step<pause-1e-8){prev.to=i+1;prev.active++;}
    else segments.push({from:i,to:i+1,active:1});
  }
  const speech=segments.filter(s=>s.active*step>=.08);
  if(speech.length!==lines.length)throw Error('检测到 '+speech.length+' 段声音，对白有 '+lines.length+' 行。请调整停顿或分行后再试。');
  const at=(i:number)=>Math.round((clip.startSeconds+Math.max(0,Math.min(clip.sourceOutSeconds,i*step)-clip.sourceInSeconds))*1000)/1000;
  const cues=speech.map((s,i)=>({text:lines[i],start:at(s.from),end:at(s.to)}));
  validateSubtitleCues(cues);
  return cues;
}
