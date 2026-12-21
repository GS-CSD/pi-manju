import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,open,readFile,realpath,rename,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import type {StudioAsset} from '@jarvis/runtime/videoStudio/browser';

const digest=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
export class ShotTailError extends Error {}

export async function readProjectVideo(outputs:string,projectId:string,source:StudioAsset,signal:AbortSignal){
  signal.throwIfAborted();
  const uri=source.localVideoUri??source.uri;
  const match=/^\/api\/jarvis\/studio-media\/([\w-]+)\/(playback|reference_videos)\/([a-f0-9]{64})\.mp4$/.exec(uri);
  if(source.kind!=='video'||!match||match[1]!==projectId)
    throw new ShotTailError('上一段缺少本项目可读取的 MP4，请先恢复视频素材。');
  const root=await realpath(outputs),project=path.join(root,projectId);
  const input=path.join(project,match[2],match[3]+'.mp4');
  if(await realpath(input)!==input)throw new ShotTailError('不能读取链接指向的视频。');
  const handle=await open(input,constants.O_RDONLY|constants.O_NOFOLLOW);
  let data:Buffer;
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.nlink!==1||info.size>128*1024*1024)throw new ShotTailError('本地 MP4 不可用或超过 128 MB。');
    data=await handle.readFile({signal});
  }finally{await handle.close();}
  if((source.checksum && source.checksum!==match[3]) || digest(data)!==match[3]||data.toString('ascii',4,8)!=='ftyp')throw new ShotTailError('上一段视频内容已变化，请先核对原片。');
  return {data,project,checksum:match[3]};
}

// Decode only a project-local, verified MP4. Do not give FFmpeg a remote URL,
// application credentials, or a playlist. Use presentation times, not frame counts.
export async function extractShotTail(outputs:string,projectId:string,source:StudioAsset,signal:AbortSignal):Promise<StudioAsset>{
  if(!source.provenance.nodeId)throw new ShotTailError('尾帧缺少源视频节点。');
  const {data,project,checksum:sourceChecksum}=await readProjectVideo(outputs,projectId,source,signal);
  const folder=path.join(project,'shot_tails');
  await mkdir(folder,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  if(await realpath(folder)!==folder)throw new ShotTailError('尾帧目录无效。');
  const dir=await mkdtemp(path.join(folder,'.capture-'));
  try{
    const copy=await open(path.join(dir,'source.mp4'),'wx',0o600);
    try{await copy.writeFile(data,{signal});}finally{await copy.close();}
    const ffmpeg=process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE||createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
    // Decode the complete presentation stream (including delayed B frames).
    // image2 updates one private file. Never seek to a planned or nominal end.
    const {log,progress}=await new Promise<{log:string;progress:string}>((resolve,reject)=>execFile(ffmpeg,[
      '-hide_banner','-nostdin','-nostats','-progress','pipe:1','-y','-xerror','-err_detect','explode',
      '-protocol_whitelist','file','-f','mov','-enable_drefs','0','-use_absolute_path','0','-threads','2','-i','source.mp4',
      '-map','0:V:0','-an','-sn','-dn','-vf', "showinfo,scale='min(iw,1920)':'min(ih,1920)':force_original_aspect_ratio=decrease",
      '-vsync','0','-q:v','2','-threads','1','-update','1','last.jpg'
    ],{cwd:dir,env:{PATH:process.env.PATH},timeout:90000,killSignal:'SIGKILL',signal,maxBuffer:16*1024*1024},
    (error,progress,log)=>error?reject(new ShotTailError('无法完整解码上一段视频，请检查视频文件及 FFmpeg。')):resolve({log,progress})));
    signal.throwIfAborted();
    const frames=[...log.matchAll(/\bn:\s*(\d+)\s+pts:\s*-?\d+\s+pts_time:\s*([0-9.e+-]+)/gi)];
    const frameIndex=Number(frames.at(-1)?.[1]);
    const sampledAtSeconds=Number(frames.at(-1)?.[2]);
    const decodedFrameCount=frames.length;
    const written=Number([...progress.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]);
    if(!progress.trimEnd().endsWith('progress=end') || !decodedFrameCount || written!==decodedFrameCount ||
       frameIndex!==decodedFrameCount-1 || !Number.isFinite(sampledAtSeconds)||sampledAtSeconds<0)
      throw new ShotTailError('无法确认最后一个解码帧，未提交下一镜。');
    const frame=await readFile(path.join(dir,'last.jpg'),{signal});
    if(frame.length>4_700_000 || frame.readUInt16BE(0)!==0xffd8 || frame.readUInt16BE(frame.length-2)!==0xffd9)
      throw new ShotTailError('尾帧文件无效或超过图片上限。');
    const checksum=digest(frame);
    const id='tail_'+digest(JSON.stringify([source.id,'decoded_last_frame',sourceChecksum,frameIndex,checksum]));
    await rename(path.join(dir,'last.jpg'),path.join(folder,checksum+'.jpg'));
    return {id,kind:'image',name:source.name+' · 原片末帧',mimeType:'image/jpeg',checksum,
      uri:'/api/jarvis/studio-image/'+projectId+'/shot_tails/'+checksum+'.jpg',createdAt:new Date().toISOString(),
      provenance:{source:'derived',nodeId:source.provenance.nodeId,parentAssetIds:[source.id],
        params:{selection:'decoded_last_frame',frameIndex,decodedFrameCount,sampledAtSeconds,sourceChecksum}}};
  }finally{await rm(dir,{force:true,recursive:true});}
}
