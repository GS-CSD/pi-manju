import { productionDeliveryPreflight, parseVideoProject, validateStudioTimeline, type TimelineClip, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { MEDIA_BYTE_LIMIT, readStudioAssetFile } from "../studioMediaFiles";
import type {FrameReport} from "../../../canvas/editing/frameQuality";

export function validateBrowserExport(project: VideoProject): number {
  parseVideoProject(project);
  const production = productionDeliveryPreflight(project);
  if (!production.ok) throw new Error(`生产交付检查未通过：${production.issues.join(" ")}`);
  const result = validateStudioTimeline(project); if (!result.ok) throw new Error(`时间线无效：${result.errors.join(" ")}`);
  const duration = project.timeline.clips.reduce((end, clip) => Math.max(end, clip.startSeconds + (clip.sourceOutSeconds - clip.sourceInSeconds)), 0);
  const { width, height, fps } = project.renderSettings;
  if (!duration || duration > 120 || project.timeline.clips.length > 100) throw new Error("离线导出支持 1–100 个片段、最长 120 秒。");
  if (width * height > 1920 * 1080 || Math.max(width, height) > 1920 || fps > 60) throw new Error("离线导出上限为 1080p / 60 FPS。");
  if (project.timeline.clips.some(clip => clip.transition && clip.transition.type !== "cut" && clip.transition.durationSeconds > 0)) throw new Error("离线导出暂不支持转场，请改用相邻片段叠化。");
  for (const clip of project.timeline.clips) {
    const kind = project.assetIndex[clip.assetId].kind;
    if (!["image", "video", "audio"].includes(kind) && !clip.captionText) throw new Error("字幕片段必须包含字幕文本，暂不直接解析字幕文件。");
  }
  return duration;
}

export function validateRecordedTimelineVideo(video: { videoWidth: number; videoHeight: number; duration: number },
  settings: VideoProject["renderSettings"], expectedDuration: number): void {
  if (video.videoWidth !== settings.width || video.videoHeight !== settings.height || !Number.isFinite(video.duration) || video.duration <= 0) {
    throw new Error("编码结果缺少有效视频画面，未交付文件。");
  }
  if (Math.abs(video.duration - expectedDuration) > Math.max(.25, 2 / settings.fps)) {
    throw new Error(`编码时长异常：预期 ${expectedDuration.toFixed(2)} 秒，实际 ${video.duration.toFixed(2)} 秒，未交付截断或超长文件。`);
  }
}

// MP3 decoder priming/padding may differ from provider duration by a few ms.
// Preserve the timeline; only bounded MP3 tail padding becomes silence.
export function validateTimelineMediaRange(clip: TimelineClip, duration: number, mp3 = false): void {
  if (!Number.isFinite(duration) || duration <= 0 || clip.sourceInSeconds >= duration || clip.sourceOutSeconds > duration + (mp3 ? .1 : .03) + 1e-9) throw new Error("片段范围超过真实素材时长。");
}

const reports=new WeakMap<Blob,FrameReport>();
export const frameReport=(blob:Blob)=>reports.get(blob);
export function describeQuality(report:FrameReport|undefined){
  if(!report)return '';
  const marks=(row:FrameReport['jump'])=>row.count+' 处'+(row.count?'（'+row.frames.slice(0,4).map(f=>(f/report.fps).toFixed(2)+'s').join('、')+'）':'');
  return '共 '+report.frames+' 帧，时间戳连续。近似重复 '+marks(report.duplicate)+'，镜内突变 '+marks(report.jump)+
    '，切点画面差异较大 '+marks(report.abrupt)+'，偏离尾帧接续位置 '+marks(report.shifted)+'。标记供复核，静止镜头和硬切也可能命中。';
}

// Text is rasterized locally so subtitles do not depend on server fonts or
// become part of an FFmpeg expression.
async function caption(project:VideoProject,text:string){
  const canvas=document.createElement('canvas');
  const {width,height}=project.renderSettings;
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  if(!ctx)throw Error('字幕画布不可用。');
  ctx.font=Math.round(height*.04)+'px sans-serif';
  ctx.textAlign='center';ctx.textBaseline='bottom';ctx.lineWidth=Math.max(2,height/250);
  ctx.strokeStyle='black';ctx.fillStyle='white';
  text.split('\n').reverse().forEach((line,i)=>{
    const y=height*(.92-i*.05);
    ctx.strokeText(line,width/2,y,width*.9);ctx.fillText(line,width/2,y,width*.9);
  });
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('字幕生成失败。')),'image/png'));
}

export async function exportTimelineMp4(project:VideoProject,signal:AbortSignal,progress:(message:string,value:number)=>void):Promise<Blob>{
  const duration=validateBrowserExport(project);
  const files=new Map<string,Blob>();
  let bytes=0;
  for(const [index,c] of project.timeline.clips.entries()){
    signal.throwIfAborted();
    const key=c.captionText?'caption:'+c.id:c.assetId;
    if(files.has(key))continue;
    progress('准备素材 '+(index+1)+'/'+project.timeline.clips.length,.2*index/project.timeline.clips.length);
    const blob=c.captionText?await caption(project,c.captionText):await readStudioAssetFile(project.id,project.assetIndex[c.assetId],signal);
    bytes+=blob.size;
    if(bytes>MEDIA_BYTE_LIMIT)throw Error('导出素材总计超过 128 MB。');
    files.set(key,blob);
  }
  const header=JSON.stringify({project,files:[...files].map(([key,value])=>[key,value.size])})+'\n';
  progress('本机 FFmpeg 正在逐帧合成并检查切点…',.3);
  const response=await fetch('/api/jarvis/studio-timeline/export',{method:'POST',signal,redirect:'error',
    headers:{'X-Jarvis-Studio':'1','Content-Type':'application/octet-stream'},body:new Blob([header,...files.values()])});
  if(!response.ok)throw Error(response.headers.get('content-type')?.startsWith('text/plain')?(await response.text()).slice(0,250):'离线导出失败，请检查 Studio 服务。');
  const report=JSON.parse(response.headers.get('x-studio-quality')??'null') as FrameReport|null;
  if(!report || report.fps!==project.renderSettings.fps || report.frames!==Math.round(duration*report.fps) || report.timing.count)
    throw Error('导出帧数或时间戳未通过校验。');
  const blob=await response.blob();
  signal.throwIfAborted();
  if(blob.type!=='video/mp4'||!blob.size||blob.size>MEDIA_BYTE_LIMIT)throw Error('无效的 MP4 结果。');
  reports.set(blob,report);
  progress('已完成逐帧检查，正在回填成片。',1);
  return blob;
}
