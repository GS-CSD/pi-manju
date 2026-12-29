import {useEffect,useRef,useState} from 'react';
import {acceptsEndFrame,isPrivateProviderHostname,shotVideoAdapter,type ProjectOperation,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {independentMedia} from './mediaPresets';
import './agentSelection.css';

function address(value:string){
  let url:URL;
  try{url=new URL(value.trim());}catch{throw Error('请填写完整的首帧和尾帧地址。');}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||isPrivateProviderHostname(url.hostname))
    throw Error('仅接受无登录信息、查询参数或片段的公网 HTTPS 图片地址。');
  return url.href;
}
export function framePair(p:VideoProject,node:StudioNode,manifest:string,first:string,last:string):ProjectOperation{
  if(node.capabilityId!=='video.generate'||!independentMedia(node)||node.status!=='draft'||node.approval!=='required'||
     node.jobId||node.outputAssetIds.length||node.params.continuity||node.params.storyboardInput||node.params.chainFromTail||
     node.params.frameGuidedContent||node.params.tailFrameId||node.params.shotUploadId||
     node.params.image_mode==='reference_image'||node.params.firstFrameAssetId!==undefined||
     node.params.reference_video_url||node.params.reference_audio_url||node.inputs.image?.length||node.inputs.video?.length||node.inputs.audio?.length||
     p.graph.edges.some(e=>e.targetNodeId===node.id&&['image','video','audio'].includes(e.targetPortId)))
    throw Error('仅支持没有图片或音视频参考、接续关系的独立待审批视频草稿。');
  const model=node.providerBinding?.modelId??'';
  if(!acceptsEndFrame(shotVideoAdapter(manifest,model),model)||manifest==='studio-libtv-cli')
    throw Error('请先绑定支持首尾帧链接的模型。');
  const params={...node.params};
  if(!first.trim()&&!last.trim()){
    delete params.first_frame_url;delete params.last_frame_url;
  }else{
    params.first_frame_url=address(first);params.last_frame_url=address(last);
  }
  params.image_mode='first_frame';
  return {type:'setNodeParams',nodeId:node.id,params};
}

export function FramePairDialog({project,node,manifest,locked,apply,close}:{
  project:VideoProject;node:StudioNode;manifest:string;locked:boolean;
  apply(ops:ProjectOperation[],label:string):boolean;close():void;
}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close();},[]);
  const [first,setFirst]=useState(String(node.params.first_frame_url??''));
  const [last,setLast]=useState(String(node.params.last_frame_url??''));
  const [error,setError]=useState('');
  return <dialog ref={ref} className="agent-selection" aria-label="首尾帧配对" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <header><strong>首尾帧配对</strong><button onClick={close}>关闭配对</button></header>
    <section>
      <b>{node.title} · {node.providerBinding?.modelId??'未绑定模型'}</b>
      <small>仅保存公网 HTTPS 图片链接。请勿填写签名、密钥或私有地址。保存时不读取图片，实际可用性以生成模型为准。</small>
      首帧<input aria-label="配对首帧" type="url" maxLength={2048} value={first} onChange={e=>setFirst(e.target.value)}/>
      <button disabled={!first||!last} onClick={()=>{setFirst(last);setLast(first);}}>交换首尾帧</button>
      尾帧<input aria-label="配对尾帧" type="url" maxLength={2048} value={last} onChange={e=>setLast(e.target.value)}/>
      <div><button onClick={()=>{setFirst('');setLast('');}}>清空两帧</button>
        <button disabled={locked} onClick={()=>{
          try{
            if(apply([framePair(project,node,manifest,first,last)],'编辑首尾帧'))close();
            else setError('未写入，请核对节点。');
          }catch(e){setError((e as Error).message);}
        }}>保存配对</button></div>
      {error&&<p role="alert">{error}</p>}
      <small>两栏同时留空并保存可清除配对。不会提交生成。</small>
    </section>
  </dialog>;
}
