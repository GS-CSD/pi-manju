import {useEffect,useState} from 'react';
import {libtvConnection,libtvParams,planCanvasWorkflow,readTimedShot,shotBranches,
  shotVideoAdapter,storyboardSource,storyboardTable,timeShotTable,type VideoProject,type ProviderBinding} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import type {ProviderConnectionSummary} from '../../../videoStudioService';
import {prepareShotSubmission} from '../canvas/prepareShotSubmission';

type Query=NonNullable<VideoStudioBridge['libtvModel']>;
type Submission=ReturnType<typeof prepareShotSubmission>;
const complete=(binding?:ProviderBinding):binding is Required<ProviderBinding>=>
  !!binding?.modelId && !!binding.operationId && libtvConnection(binding.connectionId);

export function pendingSegmentVideo(project:VideoProject) {
  const videos=project.graph.nodes.filter(n=>n.capabilityId==='video.generate');
  const video=videos[0];
  if(!video || video.params.chainFromTail!==true || video.providerBinding?.operationId!=='libtv.video')return;
  if(videos.length===1 && video.status==='draft' && video.params.storyboardInput && !video.params.timedShot)return video;
  // A previously applied board already owns its video segments. Never rebuild
  // them from the original table or guess between two different branches.
  if(project.graph.nodes.filter(n=>n.capabilityId==='storyboard.plan').length!==1)return;
  try{
    const first=readTimedShot(video);
    if(!first || first.direct || first.total!==videos.length)return;
    const order=new Set<number>();
    for(const n of videos){
      const tag=readTimedShot(n);
      if(!tag || tag.direct || tag.boardId!==first.boardId || tag.total!==videos.length ||
         tag.order>videos.length || order.has(tag.order) || n.params.chainFromTail!==true ||
         n.providerBinding?.operationId!=='libtv.video' || n.providerBinding.connectionId!==video.providerBinding.connectionId ||
         n.providerBinding.modelId!==video.providerBinding.modelId)return;
      order.add(tag.order);
    }
    if(videos.some(n=>!['succeeded','cached'].includes(n.status)))return video;
  }catch{return;}
}

// Stage on a private copy only. No network writes, approvals or changes to the open project.
export async function previewSegments(project:VideoProject,providers:ProviderConnectionSummary[],query:Query,id:(kind:string)=>string) {
  const video=pendingSegmentVideo(project);
  const existing=video && readTimedShot(video);
  const board=project.graph.nodes.find(n=>n.id===(existing?.boardId ?? video?.params.storyboardInput) && n.capabilityId==='storyboard.plan');
  if(!video || !board || !complete(video.providerBinding))throw Error('请先选中已绑定视频模型的分镜表。');
  const provider=providers.find(p=>p.id===video.providerBinding?.connectionId);
  const adapter=provider && shotVideoAdapter(provider.manifestId,video.providerBinding.modelId);
  if(adapter!=='libtv-video')throw Error('当前模型未确认分段时长，请在分镜表核对视频模型。');
  const branches=shotBranches(project,board);
  const image=branches?.get(1)?.image.providerBinding;
  if(!branches || !complete(image) || image.operationId!=='libtv.image' || image.connectionId!==video.providerBinding.connectionId)
    throw Error('请先在同一 LibTV 账号下核对首帧和视频模型。');
  for(const {image:frame} of branches.values()){
    const b=frame.providerBinding;
    if(!b || b.modelId!==image.modelId || b.connectionId!==image.connectionId || b.operationId!==image.operationId)
      throw Error('首帧使用了不同模型，请在分镜表逐项核对。');
  }
  const [still,clip]=await Promise.all([query(image),query(video.providerBinding)]);
  if(still.kind!=='image'||clip.kind!=='video'||'libtv-image-'+still.key!==image.modelId||'libtv-video-'+clip.key!==video.providerBinding.modelId)
    throw Error('模型目录已更新，请重新核对。');
  const source=storyboardSource(project,board);
  const table=storyboardTable(source.text,source.generated);
  const submission:Submission=existing
    ? {staged:project,storyboardId:board.id,storyboardImages:undefined,targetNodeId:undefined}
    : prepareShotSubmission(project,providers,id,{boardId:board.id,routes:{
    image,video:video.providerBinding,adapter,chainFromTail:true
  }});
  const plan=planCanvasWorkflow(submission.staged,board.id);
  if(plan.blockers.length)throw Error(plan.blockers.join(' '));
  let images=0, videos=0, seconds=0, usedMs=0;
  const stillPrompts:string[]=[];
  for(const nodeId of plan.executeNodeIds){
    const node=submission.staged.graph.nodes.find(n=>n.id===nodeId)!;
    const shot=readTimedShot(node);
    if(node.jobId || node.status!=='draft' || node.outputAssetIds.length)
      throw Error('「'+node.title+'」已有任务或旧结果，请先在节点核对，未自动重提。');
    if(!shot || shot.boardId!==board.id)throw Error('分镜执行范围不一致，请重新核对。');
    const prompt=String(node.params.prompt??'').trim();
    if(shot.role==='image'){
      if(shot.sequence!==1)throw Error('请先在分镜表核对首帧接续设置。');
      images++;
      libtvParams(still,node.params,0);
      if(Array.from(prompt).length>still.maxLength)
        throw Error('第 '+shot.sequence+' 镜独立提示词超过 '+still.maxLength+' 字，请精简本镜画面描述。');
      stillPrompts.push(prompt);
    }else{
      libtvParams(clip,node.params,1);
      const row=table.rows[shot.sequence-1];
      const limit=Array.from([row.framing,row.description,prompt].join('\n')).length+100;
      if(limit>clip.maxLength)throw Error('第 '+shot.sequence+' 镜的视频提示词可能超过模型上限，请先精简。');
      videos++; seconds+=shot.request; usedMs+=Math.round(shot.duration*1000);
    }
  }
  const total=timeShotTable(table).at(-1)!.end;
  if(!videos || usedMs>Math.round(total*1000))throw Error('没有可继续的完整分段，请在分镜表核对已有结果。');
  return {submission,approvedIds:plan.executeNodeIds,images,videos,seconds,total,used:usedMs/1000,stillPrompts,imageName:still.name,videoName:clip.name,limit:still.maxLength};
}

export function SegmentReview({project,providers,query,createId,submit,disabled,close}:{
  project:VideoProject; providers:ProviderConnectionSummary[]; query:Query; createId:(kind:string)=>string;
  submit:(submission:Submission,approvedIds:string[])=>void; disabled:boolean; close:()=>void;
}){
  const [preview,setPreview]=useState<Awaited<ReturnType<typeof previewSegments>>>();
  const [error,setError]=useState('');
  useEffect(()=>{
    let live=true;
    setPreview(undefined);setError('');
    void previewSegments(project,providers,query,createId).then(result=>{if(live)setPreview(result);},
      e=>{if(live)setError(e instanceof Error?e.message:'读取模型参数失败，请重试。');});
    return ()=>{live=false;};
  },[project,providers,query,createId]);
  return <section aria-label="核对分段生成" className="studio-patch-review">
    <header><strong>分段生成用量</strong><span>尚未提交</span></header>
    {error?<p role="alert">{error}</p>:!preview?<p>正在核对模型限制与分镜…</p>:<>
      <p>{preview.imageName} · {preview.images ? preview.images+" 张起始图" : "复用首帧，不新增图片"}<br/>{preview.videoName} · {preview.videos} 段视频</p>
      <p>本次视频请求共 {preview.seconds} 秒，剪辑使用 {preview.used} 秒。{preview.used<preview.total && "全片 "+preview.total+" 秒。"}项目设置 {project.renderSettings.fps} fps。</p>
      <p>接续上一段原视频的最后一帧（不按分镜时长截取），跳过多余的首帧生成。模型分段生成，无法保证无缝一镜到底。费用按实际提交量计算。</p>
      {preview.stillPrompts.map((text,i)=><details key={i}><summary>查看首帧请求 · {Array.from(text).length}/{preview.limit} 字符</summary><p>{text}</p></details>)}
    </>}
    <div><button type="button" className="studio-secondary-button" onClick={close}>取消</button>
      {preview && <button type="button" disabled={disabled} className="studio-primary-button" onClick={()=>submit(preview.submission,preview.approvedIds)}>批准本批付费生成</button>}</div>
  </section>;
}
