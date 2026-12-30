import {useEffect,useState} from 'react';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import type {CreativeTask} from '../../../canvas/execution/creativeTaskAdapter';
import type {BlenderProductionTask} from '@jarvis/runtime/videoStudio/browser';
import {blenderProductionArtifactUrl} from './BlenderProductionPanel';
type Frame=NonNullable<NonNullable<BlenderProductionTask['artifacts']>['frames']>[number];
function CompareImage({frame}:{frame:Frame}){
 const [image,setImage]=useState<string>(),[error,setError]=useState(false);
 useEffect(()=>{const controller=new AbortController();let uri:string|undefined;setImage(undefined);setError(false);
 void(async()=>{try{const source=blenderProductionArtifactUrl(frame.png);if(!source)throw Error();const response=await fetch(source,{signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error();const bytes=await response.arrayBuffer();if(bytes.byteLength>64*1024*1024)throw Error();const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(digest!==frame.pngDigest)throw Error();uri=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));const img=new Image();img.src=uri;await img.decode();if(!img.naturalWidth||!img.naturalHeight)throw Error();if(!controller.signal.aborted)setImage(uri)}catch{if(!controller.signal.aborted)setError(true)}})();return()=>{controller.abort();if(uri)URL.revokeObjectURL(uri)};
 },[frame.png,frame.pngDigest]);
 return <>{image&&<img src={image} alt={`上一版实渲第 ${frame.frame} 帧，仅作对照`} style={{maxWidth:'100%'}} onError={()=>{setImage(undefined);setError(true)}}/>}{error&&<p>上一版该帧不可读或字节已变化，不能作有效对照。</p>}</>;
}
export function CreativeFrameComparison({bridge,projectId,nodeId,parentId,frame}:{bridge:VideoStudioBridge;projectId:string;nodeId:string;parentId:string;frame:Frame}){
 const [parent,setParent]=useState<CreativeTask>(),[error,setError]=useState(false);
 useEffect(()=>{let gone=false;setParent(undefined);setError(false);void bridge.getCreativeTask?.({projectId,nodeId,taskId:parentId}).then(value=>{if(!gone){if(value?.id!==parentId||value.projectId!==projectId||value.nodeId!==nodeId)setError(true);else setParent(value)}}).catch(()=>{if(!gone)setError(true)});return()=>{gone=true}},[bridge,projectId,nodeId,parentId]);
 const blend=blenderProductionArtifactUrl(parent?.dossier.sample?.blend);
 const previous=parent?.dossier.sample?.frames?.find(f=>f.frame===frame.frame);
 return <details className="creative-comparison"><summary>上一版同帧对照 · 第 {frame.frame} 帧</summary>{blend&&<a className="creative-download" download href={blend}>下载上一版可编辑工程</a>}{previous?<><p>{previous.cameraKey===frame.cameraKey?'同机位证明一致':'机位不同，不能视为固定机位对照'}。上一版只供比较，不计作当前帧认可。</p><CompareImage key={previous.png+previous.pngDigest} frame={previous}/></>:<p>{error?'上一版读取失败':'上一版无此帧的产物证明，不能做逐帧对照；旧工程仍保留。'}</p>}</details>;
}
