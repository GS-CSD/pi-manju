import {readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {parseVideoProject,productionDeliveryPreflight,validateStudioTimeline,timelineTrackAudible,
  type TimelineClip,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {checkMovie,frameAt} from './frameQuality';
import {EditError,ffmpeg,mediaInput,temporaryEdit} from './ffmpeg';

const limit=128*1024*1024;
function format(bytes:Buffer){
  const sig=bytes.toString('ascii',0,12);
  if(sig.slice(4,8)==='ftyp')return 'mov';
  if(sig.startsWith('RIFF')&&sig.endsWith('WAVE'))return 'wav';
  if(sig.startsWith('RIFF')&&sig.endsWith('WEBP'))return 'webp_pipe';
  if(bytes.subarray(0,4).toString('hex')==='1a45dfa3')return 'matroska';
  if(bytes.subarray(0,4).toString('hex')==='89504e47')return 'png_pipe';
  if(bytes[0]===255&&bytes[1]===216)return 'jpeg_pipe';
  if(sig.startsWith('ID3')||bytes[0]===255&&(bytes[1]&224)===224)return 'mp3';
  throw new EditError('无法识别素材编码。请将视频转为 MP4，音频转为 WAV 或 MP3。');
}

function motion(c:TimelineClip,key:'scale'|'offsetX'|'offsetY'|'rotationDegrees',fps:number){
  const first=c.visualTransform?.[key]??(key==='scale'?1:0);
  const m=c.visualMotion;
  if(!m)return String(first);
  const duration=(c.sourceOutSeconds-c.sourceInSeconds)*fps;
  const keys=[{at:0,v:first},...(m.keyframes??[]).map(k=>({at:k.at*duration,v:k.value[key]})),{at:duration,v:m.end[key]}];
  // Sum clamped linear ramps to preserve every authored keyframe.
  return keys.slice(1).reduce((s,k,i)=>{
    const prev=keys[i];
    return k.v===prev.v?s:s+'+('+ (k.v-prev.v)+')*clip((n-'+prev.at+')/'+(k.at-prev.at)+',0,1)';
  },String(first));
}

function visual(c:TimelineClip,w:number,h:number,fps:number){
  const filters:string[]=[];
  const crop=c.visualTransform?.crop;
  if(crop)filters.push('crop=iw*'+(1-crop.left-crop.right)+':ih*'+(1-crop.top-crop.bottom)+':iw*'+crop.left+':ih*'+crop.top);
  const scale=motion(c,'scale',fps);
  const angle=motion(c,'rotationDegrees',fps);
  filters.push('scale='+w+':'+h+':force_original_aspect_ratio=decrease','setsar=1','format=yuva420p');
  const zoom=[c.visualTransform?.scale??1,...(c.visualMotion?.keyframes??[]).map(k=>k.value.scale),c.visualMotion?.end.scale??1];
  if(scale!=='1' && Math.min(...zoom)>=1 && angle==='0' && motion(c,'offsetX',fps)==='0' && motion(c,'offsetY',fps)==='0'){
    // Fractional coordinates avoid even-pixel stair steps on slow push-ins.
    const z=scale.replace(/\bn\b/g,'in'),lo='(1-1/('+z+'))/2',hi='(1+1/('+z+'))/2';
    filters.push("perspective=eval=frame:interpolation=cubic:x0='W*"+lo+"':y0='H*"+lo+"':x1='W*"+hi+"':y1='H*"+lo+"':x2='W*"+lo+"':y2='H*"+hi+"':x3='W*"+hi+"':y3='H*"+hi+"'");
  }else if(scale!=='1')filters.push("scale=w='max(2,round(iw*("+scale+")/2)*2)':h='max(2,round(ih*("+scale+")/2)*2)':eval=frame");
  if(angle!=='0')filters.push("rotate='("+angle+")*PI/180':ow=hypot(iw,ih):oh=ow:c=black@0");
  return filters;
}

function buildGraph(p:VideoProject,clips:TimelineClip[],sounds:Set<number>,count:number){
  const {width:w,height:h,fps}=p.renderSettings;
  const lines=['color=c=black:s='+w+'x'+h+':r='+fps+',trim=end_frame='+count+'[base]'];
  const audio:string[]=[];
  const pictures=clips.filter(c=>p.assetIndex[c.assetId].kind!=='audio');
  const contiguous=pictures.length>0 && pictures.every((c,k)=>{
    const prev=pictures[k-1];
    return !c.captionText && !c.visualFadeInSeconds && !c.visualFadeOutSeconds && !c.dissolveTo &&
      !c.visualTransform?.rotationDegrees && !c.visualTransform?.offsetX && !c.visualTransform?.offsetY &&
      [c.visualTransform,...(c.visualMotion?.keyframes??[]).map(key=>key.value),c.visualMotion?.end].every(v=>
        !v || (!v.offsetX&&!v.offsetY&&!v.rotationDegrees&&v.scale>=1)) &&
      frameAt(c.startSeconds,fps)===(prev?frameAt(prev.startSeconds+prev.sourceOutSeconds-prev.sourceInSeconds,fps):0) &&
      (k<pictures.length-1||frameAt(c.startSeconds+c.sourceOutSeconds-c.sourceInSeconds,fps)===count);
  });
  const segments:string[]=[];
  if(contiguous)lines.length=0;
  let last='base';
  for(const [i,c] of clips.entries()){
    const asset=p.assetIndex[c.assetId];
    const start=frameAt(c.startSeconds,fps);
    const duration=c.sourceOutSeconds-c.sourceInSeconds;
    const length=frameAt(c.startSeconds+duration,fps)-start;
    if(length<=0)throw new EditError('片段不足一帧，请调整切点。');
    const incoming=clips.find(t=>t.dissolveTo?.nextClipId===c.id)?.dissolveTo?.durationSeconds;
    if(asset.kind!=='audio'){
      const still=asset.kind==='image'||!!c.captionText;
      const chain=still?['loop=loop=-1:size=1:start=0','settb=1/'+fps,'setpts=N']:
        ['setpts=PTS-STARTPTS','trim=start='+c.sourceInSeconds,'setpts=PTS-STARTPTS','fps='+fps+':start_time=0:round=near'];
      chain.push('trim=end_frame='+length,'settb=1/'+fps,'setpts=N');
      if(!c.captionText)chain.push(...visual(c,w,h,fps));
      else chain.push('format=yuva420p');
      if(incoming || c.visualFadeInSeconds)chain.push('fade=t=in:st=0:d='+Math.max(incoming??0,c.visualFadeInSeconds??0)+':alpha=1');
      if(c.visualFadeOutSeconds)chain.push('fade=t=out:st='+Math.max(0,duration-c.visualFadeOutSeconds)+':d='+c.visualFadeOutSeconds+':alpha=1');
      if(contiguous){
        chain.push('format=yuv420p','pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2','setsar=1','setpts=PTS-STARTPTS');
        lines.push('['+i+':v:0]'+chain.join(',')+'[seg'+i+']');
        segments.push('[seg'+i+']');
      }else{
        chain.push('setpts=PTS+'+start);
        lines.push('['+i+':v:0]'+chain.join(',')+'[layer'+i+']');
        const offset=(key:'offsetX'|'offsetY')=>motion(c,key,fps).replace(/\bn\b/g,'(n-1-'+start+')');
        if(contiguous)lines.push(segments.join('')+'concat=n='+segments.length+':v=1:a=0,settb=1/'+fps+',setpts=N[outv]');
  else lines.push('['+last+'][layer'+i+']overlay=x=\'(W-w)/2+W*('+offset('offsetX')+')\':y=\'(H-h)/2+H*('+offset('offsetY')+')\':eof_action=repeat:repeatlast=1:enable=\'between(n,'+start+','+(start+length-1)+')\'[mix'+i+']');
        last='mix'+i;
      }
    }
    if(sounds.has(i) && timelineTrackAudible(p.timeline.tracks,c.trackId)){
      const chain=['asetpts=PTS-STARTPTS','atrim=start='+c.sourceInSeconds+':end='+c.sourceOutSeconds,
        'asetpts=PTS-STARTPTS','aresample=48000','aformat=sample_fmts=fltp:channel_layouts=stereo','volume='+Math.min(1,c.volume??1)];
      for(const fade of [c.fadeInSeconds,incoming])if(fade)chain.push('afade=t=in:d='+fade);
      for(const fade of [c.fadeOutSeconds,c.dissolveTo?.durationSeconds])if(fade)chain.push('afade=t=out:st='+Math.max(0,duration-fade)+':d='+fade);
      const samples=Math.round(c.startSeconds*48000);
      // Keep every input alive for the whole timeline so amix has a constant divisor.
      chain.push('adelay='+samples+'S|'+samples+'S','apad','atrim=end='+(count/fps));
      lines.push('['+i+':a:0]'+chain.join(',')+'[a'+i+']');
      audio.push('[a'+i+']');
    }
  }
  if(contiguous)lines.push(segments.join('')+'concat=n='+segments.length+':v=1:a=0,settb=1/'+fps+',setpts=N[outv]');
  else lines.push('['+last+']format=yuv420p[outv]');
  // The bundled Linux FFmpeg lacks normalize=0. Undo the equal-weight average in float.
  if(audio.length===1)lines.push(audio[0]+'anull[outa]');
  if(audio.length>1)lines.push(audio.join('')+'amix=inputs='+audio.length+':duration=shortest,volume='+audio.length+'[outa]');
  return {filters:lines.join(';\n'),withAudio:audio.length>0};
}

export async function renderOfflineTimeline(project:VideoProject,media:Map<string,Buffer>,signal:AbortSignal){
  const p=parseVideoProject(project);
  const {width,height,fps}=p.renderSettings;
  const clips=p.timeline.tracks.flatMap(t=>p.timeline.clips.filter(c=>c.trackId===t.id).sort((a,b)=>a.startSeconds-b.startSeconds))
    .sort((a,b)=>Number(!!a.captionText)-Number(!!b.captionText));
  const count=Math.max(...clips.map(c=>frameAt(c.startSeconds+c.sourceOutSeconds-c.sourceInSeconds,fps)));
  if(!Number.isInteger(fps)||fps<1||fps>60||width%2||height%2||Math.max(width,height)>1920||width*height>1920*1080 ||
    clips.length>100 || count<1 || count>120*fps || !validateStudioTimeline(p).ok || !productionDeliveryPreflight(p).ok ||
    clips.some(c=>c.transition && c.transition.type!=='cut' && c.transition.durationSeconds>0))
    throw new EditError('时间线、交付条件或导出规格无效。');
  return temporaryEdit(async dir=>{
    const files=new Map<string,{file:string;format:string;audio:boolean;seconds:number}>();
    const args:string[]=[],sounds=new Set<number>();
    for(const [i,c] of clips.entries()){
      signal.throwIfAborted();
      const key=c.captionText?'caption:'+c.id:c.assetId;
      const kind=c.captionText?'image':p.assetIndex[c.assetId].kind;
      let entry=files.get(key);
      if(!entry){
        const bytes=media.get(key);
        if(!bytes?.length)throw new EditError('缺少剪辑素材。');
        const file='in-'+i,fmt=format(bytes);
        await writeFile(path.join(dir,file),bytes,{flag:'wx',mode:0o600});
        const {stderr}=await ffmpeg(dir,signal,[...mediaInput(file,fmt),'-t','0.01','-f','null','-']);
        const log=stderr.toString(),dur=/Duration: (\d+):(\d+):([\d.]+)/.exec(log);
        const audio=/Stream #0:\d+.*Audio:/.test(log);
        if(kind==='audio'?!audio:!/Stream #0:\d+.*Video:/.test(log))throw new EditError('缺少音频或画面轨道。');
        entry={file,format:fmt,audio,seconds:dur?3600*Number(dur[1])+60*Number(dur[2])+Number(dur[3]):0};
        files.set(key,entry);
      }
      if(kind!=='image' && (!entry.seconds || c.sourceOutSeconds>entry.seconds+(entry.format==='mp3'?.1:.03)))
        throw new EditError('片段超出实际素材时长，请检查源文件。');
      if(entry.audio && kind!=='image')sounds.add(i);
      args.push(...mediaInput(entry.file,entry.format));
    }
    const {filters,withAudio}=buildGraph(p,clips,sounds,count);
    await writeFile(path.join(dir,'filters.txt'),filters);
    await ffmpeg(dir,signal,[...args,'-filter_complex_script','filters.txt','-map','[outv]',
      ...(withAudio?['-map','[outa]','-c:a','aac','-b:a','192k']:[]),'-c:v','libx264','-preset','veryfast','-crf','16',
      '-threads','4','-r',String(fps),'-movflags','+faststart','-fs',String(limit),'out.mp4']);
    const file=path.join(dir,'out.mp4');
    if((await stat(file)).size>=limit)throw new EditError('导出文件超过 128 MB。');
    const report=await checkMovie(dir,signal,p,count);
    return {bytes:await readFile(file),report};
  });
}

let busy=false;
export async function handleTimelineExport(req:IncomingMessage,res:ServerResponse,expectedHost:string){
  const fail=(status:number,message:string)=>{res.writeHead(status,{'Content-Type':'text/plain;charset=utf-8'});res.end(message);};
  if(req.method!=='POST'||req.headers.host!==expectedHost||req.headers.origin!=='http://'+expectedHost||
    req.headers['x-jarvis-studio']!=='1'||req.headers['content-type']!=='application/octet-stream')return fail(403,'仅限 Studio 本机页面。');
  if(busy)return fail(409,'已有离线导出正在执行。');
  const controller=new AbortController();
  res.on('close',()=>controller.abort());
  busy=true;
  try{
    const chunks:Buffer[]=[];
    let size=0;
    for await(const chunk of req){
      size+=chunk.length;
      if(size>limit+3*1024*1024)throw new EditError('素材总计超过上限。');
      chunks.push(chunk);
    }
    const body=Buffer.concat(chunks);
    const line=body.indexOf(10);
    if(line<1||line>3*1024*1024)throw new EditError('导出参数过大。');
    const {project,files}=JSON.parse(body.toString('utf8',0,line));
    if(!Array.isArray(files)||files.length>100)throw new EditError('素材数无效。');
    let at=line+1;
    const media=new Map<string,Buffer>();
    for(const [key,length] of files){
      if(typeof key!=='string'||media.has(key)||!Number.isSafeInteger(length)||length<1||at+length>size)throw new EditError('素材数据损坏。');
      media.set(key,body.subarray(at,at+length));at+=length;
    }
    if(at!==size)throw new EditError('素材长度不符。');
    const {bytes,report}=await renderOfflineTimeline(project,media,controller.signal);
    res.writeHead(200,{'content-type':'video/mp4','cache-control':'no-store','x-studio-quality':JSON.stringify(report)});
    res.end(bytes);
  }catch(e){
    if(!res.destroyed)fail(400,e instanceof EditError?e.message:'FFmpeg 离线合成失败，请检查素材解码和本机编码器。');
  }finally{busy=false;}
}
