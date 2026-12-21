import {readFile,writeFile,unlink} from 'node:fs/promises';
import path from 'node:path';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {readProjectVideo} from '../../media/shotTail';
import {PiToolValidationError} from '../../agent/tools/errors';
import {ffmpeg,mediaInput,temporaryEdit} from './ffmpeg';
import {frameAt,frameDiff} from './frameQuality';

const w=192,h=108,bytes=w*h*3;
type Sample={first:number;frames:Buffer[];length:number;original:number;starts:number[]};
const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,x));
const get=(s:Sample,index:number)=>s.frames[clamp(index-s.first,0,s.frames.length-1)];
function score(left:Sample,a:number,right:Sample,b:number){
  const x=get(left,a),y=get(right,b),before=get(left,a-1),after=get(right,b+1);
  let appearance=0,velocity=0,n=0;
  for(let i=1;i<bytes;i+=39){
    appearance+=Math.abs(x[i]-y[i]);
    velocity+=Math.abs((x[i]-before[i])-(after[i]-y[i]));
    n++;
  }
  return (appearance+0.55*velocity)/n;
}

// Find one consistent slip per clip instead of independently choosing two
// conflicting boundaries for the same shot. Codex can reject any suggestion.
function match(samples:Sample[]){
  let costs=[0];
  const back:number[][]=[];
  for(let i=1;i<samples.length;i++){
    const l=samples[i-1],r=samples[i],parents:number[]=[];
    costs=r.starts.map(start=>{
      let best=Infinity,parent=0;
      l.starts.forEach((prev,k)=>{
        const value=costs[k]+score(l,prev+l.length-1,r,start)+.12*Math.abs(start-r.original);
        if(value<best){best=value;parent=k;}
      });
      parents.push(parent);
      return best;
    });
    back.push(parents);
  }
  const starts:number[]=[];
  let k=costs.indexOf(Math.min(...costs));
  for(let i=samples.length-1;i>=0;i--){starts.unshift(samples[i].starts[k]);if(i)k=back[i-1][k];}
  return starts;
}

function invalid(message:string):never{
  throw new PiToolValidationError([{path:'clipIdsJson',code:'cut_range',message}],'tool_input_invalid');
}
export async function matchCuts(outputs:string,p:VideoProject,ids:string[]|undefined,signal:AbortSignal){
  const video=p.timeline.clips.filter(c=>p.assetIndex[c.assetId]?.kind==='video').sort((a,b)=>a.startSeconds-b.startSeconds);
  const clips=ids?ids.map(id=>video.find(c=>c.id===id)??invalid('指定视频片段不存在。')):video;
  const fps=p.renderSettings.fps;
  if(clips.length<2||clips.length>12||!Number.isInteger(fps)||fps<1||fps>60)invalid('请选择同一画面轨道上相邻的 2–12 个片段。');
  for(let i=1;i<clips.length;i++){
    const a=clips[i-1],b=clips[i];
    if(a.trackId!==b.trackId || Math.abs(a.startSeconds+a.sourceOutSeconds-a.sourceInSeconds-b.startSeconds)>0.001)
      invalid('请选择同一轨道连续硬切的片段。');
  }
  // When all cuts share a verifiable tail chain, reconstruct the original
  // presentation windows instead of independently slipping past the references.
  const windows=clips.map((c,i)=>{
    const asset=p.assetIndex[c.assetId];
    const params=asset.provenance.params;
    const shot=params?.timedShot;
    if(!shot||typeof shot!=='object'||Array.isArray(shot)||typeof shot.duration!=='number')return;
    if(i<clips.length-1){
      const next=p.assetIndex[clips[i+1].assetId];
      const tail=next.provenance.parentAssetIds.map(id=>p.assetIndex[id]).find(a=>a?.kind==='image' &&
        a.provenance.parentAssetIds.includes(c.assetId) && a.provenance.params?.outSeconds===shot.duration);
      if(!tail || !asset.checksum || asset.checksum!==tail.provenance.params?.sourceChecksum)return;
    }
    return shot.duration;
  });
  const total=clips.reduce((sum,c)=>sum+c.sourceOutSeconds-c.sourceInSeconds,0);
  const linked=clips[0].sourceInSeconds===0 && windows.every(t=>t!==undefined && t>0 && t<=10) &&
    Math.abs(total-windows.reduce<number>((sum,t)=>sum+(t??0),0))<0.001;
  let boundary=0;
  const lengths=windows.map(t=>{
    const start=frameAt(boundary,fps);
    boundary+=t??0;
    return frameAt(boundary,fps)-start;
  });
  return temporaryEdit(async dir=>{
    const samples:Sample[]=[];
    for(const [i,c] of clips.entries()){
      const {data}=await readProjectVideo(outputs,p.id,p.assetIndex[c.assetId],signal);
      const original=frameAt(c.sourceInSeconds,fps),length=frameAt(c.sourceOutSeconds-c.sourceInSeconds,fps);
      if(length<1||length>fps*10||original>fps*120)invalid('请使用不超过 10 秒的单镜头片段。');
      const first=linked?0:Math.max(0,original-2*fps),end=Math.max(linked?lengths[i]:0,original+length+2*fps);
      const filename=path.join(dir,'source.mp4');
      await writeFile(filename,data,{mode:0o600});
      const {stdout}=await ffmpeg(dir,signal,[...mediaInput('source.mp4','mov'),'-an','-vf',
        'setpts=PTS-STARTPTS,fps='+fps+',trim=start_frame='+first+':end_frame='+end+',scale='+w+':'+h+',format=rgb24',
        '-vsync','0','-f','rawvideo','-'],(end-first+1)*bytes);
      await unlink(filename);
      const known=p.assetIndex[c.assetId].durationSeconds;
      const usable=known===undefined?stdout.length/bytes:Math.min(stdout.length/bytes,Math.floor(known*fps+1e-6)-first);
      const frames=Array.from({length:usable},(_,n)=>stdout.subarray(n*bytes,(n+1)*bytes));
      if(first+frames.length<original+length)invalid('选定片段超出原视频可解码帧数。');
      const starts=[original];
      if(i)for(let j=first;j<=first+frames.length-length;j++)if(j!==original)starts.push(j);
      samples.push({original,first,frames,length,starts});
    }
    const anchored=linked && samples.every((s,i)=>lengths[i]>0 && s.frames.length>=lengths[i]);
    // Some providers emit a near-identical second opening frame. Slip by
    // one only if the same duration fits and actual motion follows the hold.
    const best=anchored?samples.map((s,i)=>{
      if(!i||lengths[i]<3||s.frames.length<=lengths[i])return 0;
      const opening=frameDiff(s.frames[0],s.frames[1]);
      const motion=frameDiff(s.frames[1],s.frames[2]);
      return opening<.5 && motion>Math.max(1,opening*4)?1:0;
    }):match(samples),imageDataUrls:string[]=[];
    if(anchored){
      // Keep the sum fixed when skipping held opening frames. Rebalance
      // at most one frame per edit, scoring the visible boundary on both sides.
      const target=lengths.reduce((sum,n)=>sum+n,0);
      const options=samples.map((s,i)=>{
        const limit=Math.min(s.frames.length,Math.floor(windows[i]!*fps+1e-6)+1);
        return [-1,0,1].map(delta=>lengths[i]+delta).filter(len=>len>0 && len+best[i]<=limit);
      });
      let paths=new Map([[0,{cost:0,spans:[] as number[]}]]);
      for(const [i,s] of samples.entries()){
        const next=new Map<number,{cost:number;spans:number[]}>();
        for(const [sum,path] of paths)for(const len of options[i]){
          const penalty=i===samples.length-1?0:score(s,best[i]+len-1,samples[i+1],best[i+1]);
          const cost=path.cost+penalty+Math.abs(len-lengths[i])*.25;
          if(cost<(next.get(sum+len)?.cost??Infinity))next.set(sum+len,{cost,spans:[...path.spans,len]});
        }
        paths=next;
      }
      const solution=paths.get(target);
      if(solution)lengths.splice(0,lengths.length,...solution.spans);
      else best.fill(0);
    }
    const span=(i:number)=>anchored?lengths[i]:samples[i].length;
    let time=clips[0].startSeconds;
    const cuts=clips.map((c,i)=>{
      const cut={clipId:c.id,startSeconds:time,sourceInSeconds:best[i]/fps,sourceOutSeconds:anchored?(best[i]+span(i))/fps:best[i]/fps+c.sourceOutSeconds-c.sourceInSeconds};
      time+=cut.sourceOutSeconds-cut.sourceInSeconds;
      return cut;
    });
    for(let base=1;base<samples.length;base+=4){
      const images:Buffer[]=[];
      for(let i=base;i<Math.min(samples.length,base+4);i++){
        const l=samples[i-1],r=samples[i];
        for(const [a,b] of [[l.original+l.length-1,r.original],[best[i-1]+span(i-1)-1,best[i]]]){
          images.push(get(l,a-2),get(l,a),get(r,b),get(r,b+2));
        }
      }
      await writeFile(path.join(dir,'cuts.rgb'),Buffer.concat(images));
      await ffmpeg(dir,signal,['-y','-f','rawvideo','-pix_fmt','rgb24','-s',w+'x'+h,'-i','cuts.rgb','-vf','tile=4x'+images.length/4,'-frames:v','1','-q:v','4','cuts.jpg']);
      const jpeg=await readFile(path.join(dir,'cuts.jpg'));
      if(jpeg.length>310000)invalid('抽帧图过大，请缩小片段范围。');
      imageDataUrls.push('data:image/jpeg;base64,'+jpeg.toString('base64'));
    }
    return {fps,method:anchored?'verified_tail_windows':'visual_motion_match',cuts,guide:'每图至多四个切点，每切点上下两排分别是原剪辑、匹配候选。四列依次为前镜倒数第三帧、尾帧、后镜首帧、第三帧。源素材缩略图未叠加时间线特效。按动作和剧情选择，候选不自动应用。',
      clips:clips.map((c,i)=>({clipId:c.id,assetId:c.assetId,startSeconds:c.startSeconds,sourceInSeconds:c.sourceInSeconds,sourceOutSeconds:c.sourceOutSeconds,
        suggestedIn:cuts[i].sourceInSeconds,suggestedOut:cuts[i].sourceOutSeconds})),imageDataUrls};
  });
}
