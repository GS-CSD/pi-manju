import {encodeImage} from './mediaCodec';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import type { JsonObject } from '@jarvis/runtime/videoStudio/browser';
import { readProjectImage } from './videoStudioLocalImages';
import { createReferenceMediaGateway } from './referenceMediaGateway';
import { REFERENCE_IMAGE_BYTE_LIMIT, type UploadReferenceImageInput, type UploadedReferenceImage } from './mediaStorageTypes';
import { REFERENCE_VIDEO_BYTE_LIMIT, type MediaStorageStatus, type UploadedReferenceVideo, type UploadReferenceVideoInput } from './mediaStorageTypes';

const id = z.string().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
export class MediaStorageError extends Error {}
const uploadSchema = z.object({ projectId: id, assetId: id, name: z.string().max(200), sourceUri: z.string().min(1).max(4000), approved: z.literal(true), configRevision: z.string().min(1).max(100).optional(),
  base64: z.string().min(16).max(Math.ceil(REFERENCE_VIDEO_BYTE_LIMIT / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).strict();
const imageUploadSchema = uploadSchema.extend({ projectId: id.refine(value => /^[\w-]+$/.test(value)), base64: z.string().min(16).max(Math.ceil(REFERENCE_IMAGE_BYTE_LIMIT / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/) });

export function createMediaStorageService(deps: {
  directory: string; outputDirectory?: string; publicBaseUrl?: string; now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const outputs = deps.outputDirectory ?? path.join(deps.directory, '..', 'outputs');
  const gateway = createReferenceMediaGateway({ directory: deps.directory, outputs, publicBaseUrl: deps.publicBaseUrl, now });
  const bindingFile = (projectId: string, assetId: string) => path.join(deps.directory, 'bindings', `${createHash('sha256').update(JSON.stringify([id.parse(projectId), id.parse(assetId)])).digest('hex')}.json`);
  const revision = createHash('sha256').update(gateway.origin ?? 'local').digest('hex');
  const noVideoUrl = '参考视频已保留在本机。当前远程模型需要可访问的 HTTPS 视频链接或平台素材 ID，未提交生成。';
  async function atomicWrite(target: string, value: unknown) {
    await mkdir(path.dirname(target), { recursive: true }); const temp = `${target}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 }); await rename(temp, target);
  }

  async function upload(input: UploadReferenceVideoInput): Promise<UploadedReferenceVideo> {
    const parsed = uploadSchema.parse(input);
    if (parsed.configRevision !== undefined && parsed.configRevision !== revision) throw new MediaStorageError('媒体地址已变化，请重新确认。');
    const bytes = Buffer.from(parsed.base64, 'base64');
    if (bytes.length > REFERENCE_VIDEO_BYTE_LIMIT || bytes.length < 32 || bytes.toString('base64') !== parsed.base64 || bytes.subarray(4, 8).toString('ascii') !== 'ftyp') throw new MediaStorageError('建模参考必须是有效的 MP4 文件，且不超过 32 MB。');
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const localUri = await persistReference(bytes, parsed.projectId, checksum, 'mp4');
    await atomicWrite(bindingFile(parsed.projectId, parsed.assetId), { checksum, sourceUri: parsed.sourceUri, localUri, configRevision: revision, mediaKind: 'video' });
    return { assetId: parsed.assetId, checksum, localUri, configRevision: revision, mode: 'local' };
  }
  async function persistReference(bytes: Buffer, projectId: string, checksum: string, format: string): Promise<string> {
    if (!/^[\w-]+$/.test(projectId)) throw new MediaStorageError('素材项目标识无效。');
    await mkdir(outputs, { recursive: true });
    const root = await realpath(outputs), group = format === 'mp4' ? 'reference_videos' : 'reference_images', folder = path.join(root, projectId, group);
    await mkdir(folder, { recursive: true });
    const realFolder = await realpath(folder);
    if (!realFolder.startsWith(root + path.sep)) throw new MediaStorageError('素材本机保存目录无效。');
    const filename = `${checksum}.${format}`, temp = path.join(realFolder, `${randomUUID()}.tmp`);
    await writeFile(temp, bytes, { mode: 0o600 }); await rename(temp, path.join(realFolder, filename));
    return `/api/jarvis/studio-${format === 'mp4' ? 'media' : 'image'}/${projectId}/${group}/${filename}`;
  }

  async function uploadImage(input: UploadReferenceImageInput): Promise<UploadedReferenceImage> {
    const parsed = imageUploadSchema.parse(input);
    if (parsed.configRevision !== undefined && parsed.configRevision !== revision) throw new MediaStorageError('媒体地址已变化，请重新选择首帧。');
    const bytes = Buffer.from(parsed.base64, 'base64');
    const format = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'png'
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'jpeg'
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'webp' : undefined;
    if (!format || bytes.length > REFERENCE_IMAGE_BYTE_LIMIT || bytes.toString('base64') !== parsed.base64) throw new MediaStorageError('图片参考需要有效的 PNG、JPEG 或 WebP 图片，且不超过项目素材上限 128 MB。');
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const localUri = await persistReference(bytes, parsed.projectId, checksum, format);
    return { assetId: parsed.assetId, checksum, localUri, mimeType: 'image/'+format, configRevision: revision, mode: 'local' };
  }

  async function prepareImageInputs(variables: JsonObject, allowModelImageInline: boolean | 'url-only' | 'liblib-url' = false): Promise<JsonObject> {
    const prepared = structuredClone(variables), inputs = prepared.inputs;
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return prepared;
    // The image port and connectedImages may reference the very same input object.
    const preparedAssets = new WeakSet<object>();
    const resolved = new Map<string, string>();
    for (const values of Object.values(inputs)) for (const asset of Array.isArray(values) ? values : [values]) {
      if (!asset || typeof asset !== 'object' || Array.isArray(asset) || asset.kind !== 'image' || typeof asset.uri !== 'string' || /^(https:\/\/|asset:\/\/)/.test(asset.uri)) continue;
      if (typeof asset.id !== 'string' || typeof prepared.projectId !== 'string') throw new MediaStorageError('首帧缺少项目素材标识。');
      if (preparedAssets.has(asset)) continue;
      preparedAssets.add(asset);
      const identity = JSON.stringify([asset.id, asset.uri, asset.checksum, asset.providerGenerated]);
      if (resolved.has(identity)) { asset.uri = resolved.get(identity)!; continue; }
      const match = /^\/api\/jarvis\/studio-image\/([\w-]+)\/([\w-]+)\/([\w-]+\.(?:png|jpg|jpeg|webp))$/.exec(asset.uri);
      if (match && match[1] !== prepared.projectId) throw new MediaStorageError('首帧必须属于当前项目。');
      const uri = match ? pathToFileURL(path.join(outputs, match[1], match[2], match[3])).href : asset.uri;
      if (!uri.startsWith('file:')) throw new MediaStorageError('首帧尚未上传，请在视频节点重新上传图片后生成。');
      const { bytes, mime } = await readProjectImage(uri, outputs, prepared.projectId);
      if(typeof asset.verifiedSourceChecksum==='string'&&createHash('sha256').update(bytes).digest('hex')!==asset.verifiedSourceChecksum)throw new MediaStorageError('已确认参考图内容已变化，请重新选择后生成。');
      const inline=allowModelImageInline===true && (!gateway.origin || asset.providerGenerated);
      const encoded=inline ? await encodeImage(bytes) : undefined;
      const checksum=encoded?.checksum ?? createHash('sha256').update(bytes).digest('hex');
      if (asset.checksum && asset.checksum !== checksum) throw new MediaStorageError('首帧内容已变化，请重新选择后生成。');
      let reference: string;
      if(allowModelImageInline==='liblib-url' && (!gateway.origin || bytes.length>10*1024*1024))
        throw new MediaStorageError('LiblibAI 需要公网签名地址，参考图片不能超过 10 MB。');
      if (allowModelImageInline === 'url-only' && !gateway.origin)
        throw new MediaStorageError('即梦图片参考需要公网 HTTPS 图片链接。本机图片已保留，未提交生成。');
      if (gateway.origin && (!asset.providerGenerated || allowModelImageInline === 'url-only' || allowModelImageInline==='liblib-url')) {
        const format = mime.slice('image/'.length);
        const localUri = match?.[2] === 'reference_images' && match[3] === `${checksum}.${format}`
          ? asset.uri : await persistReference(bytes, prepared.projectId, checksum, format);
        reference = await gateway.url(localUri);
      } else if (encoded) {
        reference = `data:${mime};base64,${encoded.base64}`;
      } else {
        throw new MediaStorageError('当前模型需公网首帧地址，请使用可访问的 HTTPS 图片链接或支持本地图片的模型。');
      }
      resolved.set(identity, reference);
      asset.uri = reference;
    }
    return prepared;
  }
  return {
    prepareImageInputs,
    /** Temporary signed URLs enter provider requests only; project asset URIs remain local. */
    async prepareVideoInputs(variables: JsonObject): Promise<JsonObject> {
      const prepared = structuredClone(variables), inputs = prepared.inputs;
      const params = prepared.params;
      if (params && typeof params === 'object' && !Array.isArray(params) && params.reference_video_url) return prepared;
      if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return prepared;
      for (const values of Object.values(inputs)) for (const asset of Array.isArray(values) ? values : [values]) {
        if (!asset || typeof asset !== 'object' || Array.isArray(asset) || asset.kind !== 'video' || typeof asset.uri !== 'string' || /^(?:https:\/\/|asset:\/\/)/.test(asset.uri)) continue;
        if (typeof asset.id !== 'string' || typeof prepared.projectId !== 'string') throw new MediaStorageError('本地参考视频缺少项目素材标识。');
        if (!gateway.origin) throw new MediaStorageError(noVideoUrl);
        let binding;
        try { binding = JSON.parse(await readFile(bindingFile(prepared.projectId, asset.id), 'utf8')); } catch { throw new MediaStorageError('请先上传当前本地参考 MP4，再执行视频生成。'); }
        if (binding.configRevision !== revision || binding.sourceUri !== asset.uri || !/^[a-f0-9]{64}$/.test(binding.checksum) || asset.checksum && asset.checksum !== binding.checksum) throw new MediaStorageError('本地参考视频或媒体地址已改变，请重新上传后生成。');
        if (binding.mediaKind === 'video' && binding.localUri === `/api/jarvis/studio-media/${prepared.projectId}/reference_videos/${binding.checksum}.mp4`) { asset.uri = await gateway.url(binding.localUri); continue; }
        throw new MediaStorageError('请重新选择当前项目的参考视频。');
      }
      return prepared;
    },
    async getStatus(): Promise<MediaStorageStatus> {
      return { revision, configured: Boolean(gateway.origin), deliveryMode: gateway.origin ? 'server' : 'local' };
    },
    upload, uploadImage
  };
}
