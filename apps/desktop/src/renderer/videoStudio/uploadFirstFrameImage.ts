import type { StudioAsset } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { REFERENCE_IMAGE_BYTE_LIMIT } from '../../media/mediaStorageTypes';

export async function uploadFirstFrameImage(projectId: string, file: File, bridge: VideoStudioBridge, existingAssetId?: string): Promise<StudioAsset> {
  if (!bridge.uploadReferenceImage) throw Error('当前服务尚未提供首帧上传接口，请更新并重启本机服务。');
  if (!file.size || file.size > REFERENCE_IMAGE_BYTE_LIMIT) throw Error('图片参考不能为空，且不能超过项目素材上限 128 MB。');
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onerror = () => reject(Error('首帧图片读取失败。'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.readAsDataURL(file);
  });
  const assetId = existingAssetId ?? `asset_${crypto.randomUUID()}`;
  const uploaded = await bridge.uploadReferenceImage({ projectId, assetId, name: file.name.slice(0, 200), sourceUri: `upload:${assetId}`, approved: true, base64 });
  if (uploaded.assetId !== assetId || !/^[a-f0-9]{64}$/.test(uploaded.checksum)
    || !/^image\/(png|jpeg|webp)$/.test(uploaded.mimeType)
    || uploaded.localUri !== `/api/jarvis/studio-image/${projectId}/reference_images/${uploaded.checksum}.${uploaded.mimeType.slice(6)}`) throw Error('首帧上传结果不匹配，请重试。');
  return { id: assetId, name: file.name.slice(0, 200), kind: 'image', uri: uploaded.localUri, mimeType: uploaded.mimeType, checksum: uploaded.checksum, createdAt: new Date().toISOString(), provenance: { source: 'upload', parentAssetIds: [] } };
}
