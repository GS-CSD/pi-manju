import {imageAnchorRecords,imageSourceVersion,projectImagePath,type ProjectOperation,type StudioAsset,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {VerifiedProjectImage} from '../../../media/verifyProjectImages';
import {assertAnchorTarget,type ImageAnchor} from './imageAnchors';

export function verifiedImagePreview(project:VideoProject,asset:StudioAsset,file:VerifiedProjectImage){
 const local=file.previewUri&&projectImagePath(file.previewUri,project.id);
 if(file.assetId!==asset.id||file.uri!==asset.uri||file.sourceVersion!==imageSourceVersion(asset)||!/^[a-f0-9]{64}$/.test(file.checksum)||!local||local.folder!=='anchor_previews'||!local.file.startsWith(file.checksum+'.'))throw Error('缺少与宿主指纹一致的当前图片预览，请重新核对。');
 return file.previewUri!;
}
/** Force a new local read after failure or refresh; the caller owns this short-lived blob URL. */
export async function reloadVerifiedPreview(file:VerifiedProjectImage){
 const response=await fetch(file.previewUri!,{cache:'no-store'});
 if(!response.ok)throw Error('当前图片预览无法重新读取，请刷新重试。');
 const bytes=await response.arrayBuffer();
 const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(!/^[a-f0-9]{64}$/.test(file.checksum)||checksum!==file.checksum)throw Error('预览内容与宿主指纹不一致，未确认。请重新加载正确图片。');
 return URL.createObjectURL(new Blob([bytes],{type:response.headers.get('content-type')??'application/octet-stream'}));
}
/** Coordinate edits retain the exact original identity. They cannot sign or renew image evidence. */
export function annotationOperations(project:VideoProject,node:StudioNode,anchor:ImageAnchor,file:VerifiedProjectImage):ProjectOperation[]{
 assertAnchorTarget(project,node);
 const original=imageAnchorRecords(node).find(r=>r.assetId===anchor.assetId),asset=project.assetIndex[anchor.assetId];
 if(!original||!asset||original.sourceChanged||typeof original.verifiedChecksum!=='string'||!/^[a-f0-9]{64}$/.test(original.verifiedChecksum)||original.sourceVersion!==imageSourceVersion(asset)||file.sourceVersion!==original.sourceVersion||file.checksum!==original.verifiedChecksum)throw Error('原确认图片的来源或内容已变化，或缺少可靠的原确认证据。点位未保存，原指纹未修改；请查看刷新后的实际图片，再移除重选或逐项确认。');
 verifiedImagePreview(project,asset,file);
 return [{type:'setNodeParams',nodeId:node.id,params:{...node.params,imageAnchors:(Array.isArray(node.params.imageAnchors)?node.params.imageAnchors:[]).map(r=>{if(!r||typeof r!=='object'||Array.isArray(r)||r.assetId!==anchor.assetId)return r;const {point:_point,...rest}=r;return {...rest,...(anchor.point?{point:anchor.point}:{})};})}}];
}
