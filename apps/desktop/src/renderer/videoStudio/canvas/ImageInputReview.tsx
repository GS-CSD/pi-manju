import {useEffect,useRef,useState} from 'react';
import {applyProjectPatch,createVideoStudioCapabilityRegistry,imageInputRows,resolveCanvasAgentInputs,type ProjectOperation,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {VerifiedProjectImage} from '../../../media/verifyProjectImages';
import {assertAnchorTarget} from './imageAnchors';
import {verifiedImagePreview,reloadVerifiedPreview} from './confirmedImageEdits';
export type {ImageInputRow} from '@jarvis/runtime/videoStudio/browser';
export const effectiveImageRows=imageInputRows;

export function reviewedImageOperations(p:VideoProject,n:StudioNode,decisions:Record<string,string>,verified:VerifiedProjectImage[]):ProjectOperation[]{
 assertAnchorTarget(p,n);
 const op:ProjectOperation={type:'reviewImageInputs',nodeId:n.id,decisions:Object.entries(decisions).map(([key,action])=>{if(action!=='keep'&&action!=='remove')throw Error('请逐项确认每张图片。');return {key,action};}),confirmations:verified.map(({assetId,sourceVersion,checksum})=>({assetId,sourceVersion,checksum}))};
 const staged=applyProjectPatch(p,{baseRevision:p.headRevision,operations:[op]},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'review-inputs',now:p.updatedAt}).project;
 resolveCanvasAgentInputs(staged,n.id);return [op];
}
export function ImageInputReview({project,node,verify,apply,close,locked}:{project:VideoProject;node:StudioNode;verify(ids:string[]):Promise<VerifiedProjectImage[]>;apply(ops:ProjectOperation[],label:string):boolean;close():void;locked:boolean}){
 const modal=useRef<HTMLDialogElement>(null),[choices,setChoices]=useState<Record<string,string>>({}),[error,setError]=useState(''),[busy,setBusy]=useState(false),[files,setFiles]=useState<Record<string,VerifiedProjectImage>>({}),[versions,setVersions]=useState<Record<string,number>>({}),[uris,setUris]=useState<Record<string,string>>({}),[loaded,setLoaded]=useState<Record<string,string>>({}),[fileErrors,setFileErrors]=useState<Record<string,string>>({});
 const requests=useRef<Record<string,number>>({}),blobs=useRef<Record<string,string>>({});
 const recovery=useRef<{message:string;ids:Set<string>;pending:Set<string>}>();
 function recovered(id:string){const fault=recovery.current;if(!fault)return;fault.pending.delete(id);if(!fault.pending.size){recovery.current=undefined;setError(current=>current===fault.message?'':current);}}
 const revision=useRef(project.headRevision),live=useRef(project),active=useRef(true);live.current=project;
 const rows=effectiveImageRows(project,node);
 function invalidate(id:string){requests.current[id]=(requests.current[id]??0)+1;setLoaded(old=>({...old,[id]:''}));setChoices(old=>Object.fromEntries(Object.entries(old).filter(([key])=>!rows.some(r=>r.key===key&&r.assetId===id))));}
 async function load(id:string){if(recovery.current?.ids.has(id))recovery.current.pending.add(id);invalidate(id);const request=requests.current[id];setFileErrors(old=>({...old,[id]:''}));let uri:string|undefined;
  try{const checked=await verify([id]),file=checked.find(f=>f.assetId===id);if(!file)throw Error('宿主未返回图片。');verifiedImagePreview(project,project.assetIndex[id],file);uri=await reloadVerifiedPreview(file);
   if(!active.current||request!==requests.current[id]){URL.revokeObjectURL(uri);return;}
   if(blobs.current[id])URL.revokeObjectURL(blobs.current[id]);blobs.current[id]=uri;setUris(old=>({...old,[id]:uri!}));setVersions(old=>({...old,[id]:request}));setFiles(old=>({...old,[id]:file}));
  }catch(e){if(active.current&&request===requests.current[id])setFileErrors(old=>({...old,[id]:(e as Error).message}));}
 }
 useEffect(()=>{modal.current?.showModal();active.current=true;for(const id of [...new Set(rows.map(r=>r.assetId))].filter(id=>project.assetIndex[id]))void load(id);return()=>{active.current=false;for(const uri of Object.values(blobs.current))URL.revokeObjectURL(uri);};},[]);
 function cancel(){active.current=false;close();}
 return <dialog ref={modal} className="anchor-dialog" aria-label="逐项核对图片输入" onCancel={cancel} onKeyDown={e=>e.stopPropagation()}><header><strong>全部实际生效图片与失配记录</strong><button onClick={cancel}>取消核对</button></header><p>图片来自宿主当前文件的指纹预览。逐项确认；未完成前歧义输入保持禁止执行。</p>{rows.map(r=>{const a=project.assetIndex[r.assetId],file=files[r.assetId],ready=file&&loaded[r.assetId]===file.checksum;return <label key={r.key}>{a&&file&&uris[r.assetId]?<img key={uris[r.assetId]} width="56" height="56" style={{objectFit:'contain'}} src={uris[r.assetId]} alt={a.name} onLoad={event=>{const image=event.currentTarget,uri=uris[r.assetId],request=versions[r.assetId];const done=()=>{if(active.current&&blobs.current[r.assetId]===uri&&request===requests.current[r.assetId]){setLoaded(old=>({...old,[r.assetId]:file.checksum}));recovered(r.assetId);}};if(image.decode)void image.decode().then(done,()=>{if(active.current&&request===requests.current[r.assetId]){invalidate(r.assetId);setFileErrors(old=>({...old,[r.assetId]:'图片解码失败，请重新加载。'}));}});else done();}} onError={()=>setFileErrors(old=>({...old,[r.assetId]:'当前图片预览无法读取，请移除或重新选择。'}))}/>:<span>{a?'正在核对当前图片':'失效图片'}</span>}{a&&<button type="button" disabled={busy} onClick={()=>void load(r.assetId)}>重新加载 {a.name}</button>}<span>{a?.name??r.assetId}<small>{r.kind==='orphan'?'锚定失配/索引缺失，未生效':r.kind==='edge'?'上游连线实际输出':r.kind==='first'?'生效首帧':'实际直接输入'} · {r.assetId}</small>{fileErrors[r.assetId]&&<small role="alert">{fileErrors[r.assetId]}</small>}</span><select aria-label={'核对 '+r.key} value={choices[r.key]??''} onChange={e=>setChoices({...choices,[r.key]:e.target.value})}><option value="">请选择</option>{a&&r.kind!=='orphan'&&<option value="keep" disabled={!ready||!!fileErrors[r.assetId]}>确认保留</option>}<option value="remove">明确移除</option></select></label>;})}{!rows.length&&<p>没有实际图片输入。可确认清除恢复状态，再重新选择图片。</p>}{error&&<p role="alert">{error}</p>}<footer><button disabled={busy||locked} onClick={async()=>{setError('');recovery.current=undefined;setBusy(true);let verificationIds:string[]|undefined;try{
  if(project.headRevision!==revision.current)throw Error('项目已变化，请重新打开核对。');
  if(rows.some(r=>!choices[r.key]))throw Error('请逐项确认每张图片。');
  const kept=rows.filter(r=>choices[r.key]==='keep'),ids=[...new Set(kept.map(r=>r.assetId))];
  if(kept.some(r=>!files[r.assetId]||loaded[r.assetId]!==files[r.assetId].checksum||fileErrors[r.assetId]))throw Error('请先查看宿主当前图片，再明确确认保留。');
  verificationIds=ids;
  const checked=ids.length?await verify(ids):[];
  if(!active.current)return;
  if(live.current.id!==project.id||live.current.headRevision!==revision.current){verificationIds=undefined;throw Error('核对期间项目已变化，请重新打开。');}
  const changed=checked.filter(f=>f.checksum!==files[f.assetId]?.checksum||f.sourceVersion!==files[f.assetId]?.sourceVersion);
  if(changed.length){for(const f of changed)verifiedImagePreview(project,project.assetIndex[f.assetId],f);for(const f of changed)await load(f.assetId);setChoices(old=>Object.fromEntries(Object.entries(old).filter(([key])=>!rows.some(r=>r.key===key&&changed.some(f=>f.assetId===r.assetId)))));throw Error('图片来源或内容已变化，已刷新实际图片。请查看新图并重新逐项选择保留。');}
  verificationIds=undefined;
  if(apply(reviewedImageOperations(project,node,choices,checked),'逐项确认图片输入'))cancel();
 }catch(e){if(active.current){recovery.current=verificationIds?.length?{message:(e as Error).message,ids:new Set(verificationIds),pending:new Set(verificationIds)}:undefined;for(const r of rows.filter(r=>choices[r.key]==='keep')){invalidate(r.assetId);setFileErrors(old=>({...old,[r.assetId]:'确认未完成，请重新加载当前图片后再选择保留。'}));}setError((e as Error).message);}}finally{if(active.current)setBusy(false);}}}>确认逐项处理 · 不生成</button></footer></dialog>;
}
