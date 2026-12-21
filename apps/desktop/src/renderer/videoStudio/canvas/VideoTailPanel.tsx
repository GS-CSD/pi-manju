import {useEffect,useState} from 'react';
import {Download,RefreshCw} from 'lucide-react';
import {isDecodedTail,shotStart,type StudioAsset,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import {NodeImagePreview} from '../NodeImagePreview';
import {previewImageUri} from '../previewImageUri';
import {tailFrameLabel} from './storyboardFrames';
import './videoTailPanel.css';

type GetTail=NonNullable<VideoStudioBridge['getVideoTail']>;
function output(project:VideoProject,node?:StudioNode){
  if(!node||!['succeeded','cached'].includes(node.status))return;
  const videos=node.outputAssetIds.map(id=>project.assetIndex[id]).filter(a=>a?.kind==='video');
  return videos.length===1?videos[0]:undefined;
}

export async function getVerifiedTail(get:GetTail,projectId:string,source:StudioAsset,refresh=false){
  const nodeId=source.provenance.nodeId;
  if(!nodeId)throw Error('找不到源视频节点。');
  const frame=await get({projectId,nodeId,assetId:source.id,refresh});
  if(!isDecodedTail(frame,source)||frame.provenance.parentAssetIds[0]!==source.id ||
     frame.provenance.nodeId!==nodeId || !frame.checksum ||
     frame.uri!=='/api/jarvis/studio-image/'+projectId+'/shot_tails/'+frame.checksum+'.jpg')
    throw Error('末帧校验失败，请重新提取。');
  return frame;
}

function TailView({title,frame}:{title:string;frame:StudioAsset}){
  const uri=previewImageUri(frame.uri);
  const label=tailFrameLabel(frame);
  const short=label.replace('原片末帧 · ','').replace(' 秒','s');
  return <div className="vt-result">
    <NodeImagePreview compact title={title} uri={uri} key={uri}/>
    <div title={label}><b>{title.replace(' · 续拍输入','')}</b><small>{short}</small></div>
    {uri.startsWith('/api/jarvis/studio-image/')&&<a href={uri} download={title+'.jpg'} title={'保存'+title} aria-label={'保存'+title}><Download size={14}/></a>}
  </div>;
}

function SourceTail({get,projectId,source,title,previous}:{get:GetTail;projectId:string;source:StudioAsset;title:string;previous?:StudioAsset}){
  const [revision,setRevision]=useState(0);
  const [image,setImage]=useState<StudioAsset>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    let live=true;
    const timer=window.setTimeout(()=>{
      void getVerifiedTail(get,projectId,source,revision>0).then(frame=>{
        if(live)setImage(frame);
      },e=>{if(live)setError(e instanceof Error?e.message:'取帧失败');}).finally(()=>{if(live)setBusy(false);});
    },revision?0:180);
    return ()=>{live=false;window.clearTimeout(timer);};
  },[get,projectId,source.id,source.checksum,source.localVideoUri,source.uri,revision]);
  return <>
    {previous&&(!image||image.checksum!==previous.checksum)&&<TailView title="历史生成用图" frame={previous}/>}
    <div className="vt-source" aria-busy={busy}>
      {image?<TailView title={title} frame={image}/>:<div className="vt-state"><b>{title}</b>
        {error?<small role="alert" title={error}>{error}</small>:<small role="status">本机提取中…</small>}</div>}
      <button type="button" aria-label={'重新提取'+title} title="重新提取 · 免费" disabled={busy}
        onClick={()=>{setBusy(true);setError('');setImage(undefined);setRevision(n=>n+1);}}>
        <RefreshCw size={14}/><span>{image?'重取':'提取'}</span></button>
    </div>
  </>;
}

export function VideoTailPanel({project,node,get}:{project:VideoProject;node:StudioNode;get:GetTail}){
  const current=output(project,node);
  let start,problem='';
  try{start=shotStart(project,node);}catch(e){problem=(e as Error).message;}
  const prior=start?.kind==='tail'?output(project,start.previous):undefined;
  const historic=typeof node.params.tailFrameId==='string'?project.assetIndex[node.params.tailFrameId]:undefined;
  if(!start&&!current&&!historic&&!problem)return null;
  const key=(a:StudioAsset)=>JSON.stringify([project.id,a.id,a.localVideoUri??a.uri,a.checksum]);
  return <section className="video-tails" aria-label="视频尾帧核对">
    {problem&&<small role="alert">{problem}</small>}
    {start?.kind==='upload'&&<TailView title="本镜首帧 · 上传图" frame={start.asset}/>}
    {start?.kind==='tail'&&!prior&&<small>等待上一镜视频完成后自动取帧</small>}
    {prior?<SourceTail key={'prior'+key(prior)} get={get} projectId={project.id} source={prior} title="上镜末帧 · 续拍输入" previous={historic}/>:
      historic&&<TailView title="历史生成用图" frame={historic}/>}
    {current&&<SourceTail key={'out'+key(current)} get={get} projectId={project.id} source={current} title="本镜末帧"/>}
  </section>;
}
