import {createHash} from 'node:crypto';
import {readFile,realpath} from 'node:fs/promises';
import path from 'node:path';
import type {StudioAsset,VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {extractShotTail,ShotTailError} from './shotTail';

export type TailPreviewInput={projectId:string;nodeId:string;assetId:string;refresh?:boolean};

// A preview never edits the graph, sends a provider request or authorizes a job.
// Resolve every source from the persisted project, never a caller-supplied URI.
export function createVideoTailPreview(outputs:string,getProject:(id:string)=>Promise<VideoProject|undefined>){
  const pending=new Map<string,Promise<StudioAsset>>();
  const cache=new Map<string,StudioAsset>();
  async function source(input:TailPreviewInput){
    const p=await getProject(input.projectId);
    const node=p?.graph.nodes.find(n=>n.id===input.nodeId);
    const video=p?.assetIndex[input.assetId];
    if(!p || p.id!==input.projectId || node?.capabilityId!=='video.generate' || !['succeeded','cached'].includes(node.status) ||
      !node.outputAssetIds.includes(input.assetId) || video?.kind!=='video'||video.provenance.nodeId!==node.id)
      throw new ShotTailError('视频尚未保存或已变化，请等待项目保存后重新提取。');
    return video;
  }
  const keyOf=(video:StudioAsset)=>JSON.stringify([video.id,video.localVideoUri??video.uri,video.checksum]);
  return async function preview(input:TailPreviewInput):Promise<StudioAsset>{
    if(!input || ![input.projectId,input.nodeId,input.assetId].every(x=>typeof x==='string' && /^[\w.-]{1,200}$/.test(x)))
      throw new ShotTailError('请选择当前项目的视频节点。');
    const video=await source(input);
    const key=JSON.stringify([input.projectId,input.nodeId,keyOf(video)]);
    let task=pending.get(key);
    if(!task){
      task=(async()=>{
        const saved=cache.get(key);
        if(saved && !input.refresh){
          const file=path.join(await realpath(outputs),input.projectId,'shot_tails',saved.checksum+'.jpg');
          try{
            if(await realpath(file)===file && createHash('sha256').update(await readFile(file)).digest('hex')===saved.checksum)
              return saved;
          }catch{/* The cached thumbnail was removed. Decode the original again. */}
        }
        const result=await extractShotTail(outputs,input.projectId,video,AbortSignal.timeout(95000));
        if(keyOf(await source(input))!==keyOf(video))throw new ShotTailError('取帧期间源视频已变化，请重新提取。');
        cache.set(key,result);
        if(cache.size>64)cache.delete(cache.keys().next().value!);
        return result;
      })().finally(()=>pending.delete(key));
      pending.set(key,task);
    }
    return structuredClone(await task);
  };
}
