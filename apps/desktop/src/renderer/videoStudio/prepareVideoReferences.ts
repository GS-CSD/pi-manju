import { cloneVideoProject, JIMENG_VIDEO_MODELS, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { REFERENCE_VIDEO_BYTE_LIMIT, REFERENCE_IMAGE_BYTE_LIMIT } from '../../media/mediaStorageTypes';
import { readStudioAssetFile } from './studioMediaFiles';
import { uploadFirstFrameImage } from './uploadFirstFrameImage';

async function prepareBrowserImages(project: VideoProject, nodeIds: string[], bridge: VideoStudioBridge): Promise<VideoProject> {
  const ids = new Set<string>();
  for (const node of project.graph.nodes.filter(item => nodeIds.includes(item.id) && item.capabilityId === 'video.generate')) {
    if (typeof node.params.firstFrameAssetId === 'string' && node.params.image_mode !== 'reference_image') { if (node.params.firstFrameAssetId) ids.add(node.params.firstFrameAssetId); continue; }
    for (const binding of node.inputs.image ?? []) if (binding.kind === 'asset') ids.add(binding.assetId);
    for (const edge of project.graph.edges.filter(item => item.targetNodeId === node.id && item.targetPortId === 'image')) project.graph.nodes.find(item => item.id === edge.sourceNodeId)?.outputAssetIds.forEach(id => ids.add(id));
  }
  const local = [...ids].filter(id => project.assetIndex[id]?.kind === 'image' && project.assetIndex[id].uri.startsWith('blob:'));
  if (!local.length) return project;
  const next = cloneVideoProject(project);
  for (const id of local) {
    const asset = project.assetIndex[id], file = await readStudioAssetFile(project.id, asset, new AbortController().signal, REFERENCE_IMAGE_BYTE_LIMIT);
    const uploaded = await uploadFirstFrameImage(project.id, new File([file], asset.name, { type: file.type || asset.mimeType }), bridge, id);
    next.assetIndex[id] = { ...asset, uri: uploaded.uri, checksum: uploaded.checksum, mimeType: uploaded.mimeType };
  }
  return next;
}

export function localVideoReferenceIds(project: VideoProject, nodeIds: string[]): string[] {
  const ids = new Set<string>();
  for (const node of project.graph.nodes.filter(item => nodeIds.includes(item.id) && item.capabilityId === 'video.generate')) {
    if (typeof node.params.reference_video_url === 'string' && node.params.reference_video_url.trim()) continue;
    for (const bindings of Object.values(node.inputs)) for (const binding of bindings) if (binding.kind === 'asset') ids.add(binding.assetId);
    for (const edge of project.graph.edges.filter(item => item.targetNodeId === node.id && item.targetPortId === 'video')) {
      const previousId = node.params.frameGuidedContent && typeof node.params.frameGuidedContent === 'object' && !Array.isArray(node.params.frameGuidedContent) ? node.params.frameGuidedContent.sourceNodeId : undefined;
      const frameGuided = node.params.continuity && typeof node.params.continuity === 'object' && !Array.isArray(node.params.continuity) && node.params.continuity.referenceMode === 'ending_frame';
      if (frameGuided && previousId === edge.sourceNodeId) continue;
      project.graph.nodes.find(item => item.id === edge.sourceNodeId)?.outputAssetIds.forEach(id => ids.add(id));
    }
  }
  return [...ids].filter(id => project.assetIndex[id]?.kind === 'video' && !/^(https:\/\/|asset:\/\/)/.test(project.assetIndex[id].uri));
}
function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onerror=()=>reject(Error('无法读取建模 MP4。')); reader.onload=()=>resolve(String(reader.result).split(',')[1]); reader.readAsDataURL(blob); });
}
/** Uploads original bytes without replacing local project URIs with temporary signed links. */
export async function prepareVideoReferences(project: VideoProject, nodeIds: string[], bridge: VideoStudioBridge, onProgress?: (message: string) => void): Promise<VideoProject> {
  project = await prepareBrowserImages(project, nodeIds, bridge);
  const ids = localVideoReferenceIds(project, nodeIds); if (!ids.length) return project;
  if (project.graph.nodes.some(node=>nodeIds.includes(node.id)&&(JIMENG_VIDEO_MODELS as readonly string[]).includes(node.providerBinding?.modelId??'')&&localVideoReferenceIds(project,[node.id]).length)) throw Error('当前即梦接口不支持参考 MP4，未上传文件；保留建模参考时请选择支持视频输入的 Seedance。');
  if (!bridge.uploadReferenceVideo) throw Error('当前服务尚未提供素材上传能力，请更新本机服务。');
  const next = cloneVideoProject(project);
  for (const id of ids) {
    const asset = project.assetIndex[id];
    onProgress?.(`正在本机保存参考视频：${asset.name}`);
    const file = await readStudioAssetFile(project.id, asset, new AbortController().signal, REFERENCE_VIDEO_BYTE_LIMIT);
    const uploaded = await bridge.uploadReferenceVideo({ projectId: project.id, assetId: id, name: asset.name.slice(0,200), sourceUri: asset.uri, approved: true, base64: await base64(file) });
    if (uploaded.assetId !== id || !/^[a-f0-9]{64}$/.test(uploaded.checksum)
      || uploaded.localUri !== `/api/jarvis/studio-media/${project.id}/reference_videos/${uploaded.checksum}.mp4`) throw Error('上传结果与当前素材不匹配。');
    next.assetIndex[id].checksum = uploaded.checksum;
  }
  return next;
}

/** Save a reference locally first. The existing delivery adapter resolves it only on approved submission. */
export async function uploadVideoReference(projectId:string,file:File,bridge:VideoStudioBridge){
  if(!bridge.uploadReferenceVideo)throw Error('当前服务无法保存参考视频。');
  if(!/\.mp4$/i.test(file.name)||file.type&&file.type!=='video/mp4'||!file.size||file.size>REFERENCE_VIDEO_BYTE_LIMIT)
    throw Error('请选择不超过 32 MB 的 MP4 视频。');
  const id='asset_'+crypto.randomUUID();
  const name=file.name.slice(0,200);
  const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const checksum=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  const uri='/api/jarvis/studio-media/'+projectId+'/reference_videos/'+checksum+'.mp4';
  const saved=await bridge.uploadReferenceVideo({projectId,assetId:id,sourceUri:uri,name,approved:true,base64:await base64(file)});
  if(saved.assetId!==id||saved.checksum!==checksum||saved.localUri!==uri)throw Error('参考视频与上传结果不匹配。');
  return {id,name,kind:'video' as const,uri,checksum,mimeType:'video/mp4',createdAt:new Date().toISOString(),provenance:{source:'upload' as const,parentAssetIds:[]}};
}
