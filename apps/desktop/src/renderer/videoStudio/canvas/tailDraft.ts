import {
  applyProjectPatch, createVideoStudioCapabilityRegistry, type StudioAsset, type StudioNode, type VideoProject
} from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import { finalEditingOperations } from '../editing/finalEditingNode';
import { loadLocalAssetFile } from '../localAssetStore';
import { MAX_VIDEO_EVIDENCE_BYTES } from '../sampleVideoFrames';
import { placeNewStudioNode } from './StudioNodePresentation';
import { getVerifiedTail } from './VideoTailPanel';

const localMp4 = /^\/api\/jarvis\/studio-media\/([\w-]+)\/(?:playback|reference_videos)\/([a-f0-9]{64})\.mp4$/;

async function readMp4(uri: string, signal: AbortSignal) {
  const response = await fetch(uri, { mode: 'same-origin', redirect: 'error', signal });
  if (response.status !== 200 || response.redirected || !response.body) throw Error('无法读取本项目视频。');
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  try {
    if (Number(response.headers.get('content-length')) > MAX_VIDEO_EVIDENCE_BYTES) throw Error('视频超过 128 MiB。');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_VIDEO_EVIDENCE_BYTES) throw Error('视频超过 128 MiB。');
      chunks.push(value);
    }
    return new Blob(chunks, { type: 'video/mp4' });
  } finally { void reader.cancel().catch(() => {}); }
}

async function decodeTail(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(blob);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  try {
    return await new Promise<{ file: Blob; width: number; height: number; seconds: number }>((resolve, reject) => {
      const abort = () => reject(deadline.reason);
      deadline.addEventListener('abort', abort, { once: true });
      video.onerror = () => reject(Error('无法解码所选视频。'));
      let retries = 2;
      video.onloadedmetadata = () => {
        if (!(video.duration > 0)) return reject(Error('视频时长无效。'));
        // Streaming WebM may expose Infinity until a seek discovers EOF.
        video.currentTime = Number.isFinite(video.duration) ? video.duration : Number.MAX_SAFE_INTEGER;
      };
      video.onseeked = () => {
        const { videoWidth: width, videoHeight: height, currentTime: seconds } = video;
        // Fragmented MP4 may extend its duration as Chrome decodes the last fragment.
        if (Number.isFinite(video.duration) && seconds < video.duration - 0.001 && retries-- > 0) {
          video.currentTime = video.duration;
          return;
        }
        if (!width || !height || video.readyState < 2 || !Number.isFinite(video.duration) ||
            !(seconds > 0) || seconds < video.duration - 0.001) return reject(Error('未解码到视频末帧。'));
        try {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw Error('无法创建末帧画布。');
          ctx.drawImage(video, 0, 0);
          canvas.toBlob(file => {
            deadline.removeEventListener('abort', abort);
            if (!file?.size) return reject(Error('无法编码视频末帧。'));
            resolve({ file, width, height, seconds });
          }, 'image/png');
        } catch (error) { reject(error); }
      };
      video.src = url;
    });
  } finally {
    video.onloadedmetadata = video.onseeked = video.onerror = null;
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Only browser frames need persisting under (project.id, frame.id) before publication. */
export async function prepareTailDraft(project: VideoProject, sourceNodeId: string, assetId: string, signal: AbortSignal,
  getTail?: VideoStudioBridge['getVideoTail']):
Promise<{ project: VideoProject; nodeId: string; frame: StudioAsset; file?: Blob }> {
  signal.throwIfAborted();
  const sources = project.graph.nodes.filter(node => node.id === sourceNodeId);
  const source = sources[0], asset = project.assetIndex[assetId];
  if (sources.length !== 1 || asset?.id !== assetId || asset.kind !== 'video') throw Error('请选择该节点的本地视频版本。');
  const current = source.outputAssetIds.includes(assetId);
  // A saved local take may have been imported rather than model-generated.
  // Only an actual current output or a historical result of this exact shot qualifies.
  const generated = source.capabilityId === 'video.generate' && asset.provenance.nodeId === sourceNodeId &&
    (current || asset.provenance.source === 'generated');
  const imported = source.capabilityId === 'asset.import' && current;
  if (!generated && !imported) throw Error('视频不属于所选镜头。');
  const uri = asset.localVideoUri ?? asset.uri;
  const match = localMp4.exec(uri);
  const localBlob = !asset.localVideoUri && uri.startsWith('blob:');
  if (!localBlob && (!match || match[1] !== project.id || (asset.checksum && asset.checksum !== match[2]))) {
    throw Error('请选择本项目已保存的本地视频。');
  }

  let frame: StudioAsset, file: Blob | undefined;
  if (generated && current && match) {
    if (!getTail || !['succeeded', 'cached'].includes(source.status)) throw Error('请等待视频生成并保存后再用宿主提取末帧。');
    frame = await getVerifiedTail(getTail, project.id, asset);
    if (frame.kind !== 'image' || frame.provenance.source !== 'derived' || frame.provenance.params?.sourceChecksum !== match[2] ||
        !/^[a-f0-9]{64}$/.test(frame.checksum ?? '')) throw Error('宿主末帧与所选视频不匹配。');
  } else {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const blob = localBlob ? await loadLocalAssetFile(project.id, assetId) : await readMp4(uri, deadline);
    deadline.throwIfAborted();
    if (!blob?.size || blob.size > MAX_VIDEO_EVIDENCE_BYTES) throw Error('本地视频文件不存在或超过 128 MiB。');
    const decoded = await decodeTail(blob, deadline);
    file = decoded.file;
    const id = `asset_${crypto.randomUUID()}`;
    frame = {
      id, kind: 'image', name: `${asset.name} · 末帧`, mimeType: file.type, width: decoded.width, height: decoded.height,
      createdAt: new Date().toISOString(), uri: `blob:restore-${project.id}-${id}`,
      provenance: { source: 'derived', nodeId: sourceNodeId, parentAssetIds: [assetId],
        params: { selection: 'browser_eof', seekSeconds: decoded.seconds } }
    };
  }
  signal.throwIfAborted();
  // Host IDs are deterministic. A new extraction must never replace an earlier asset.
  if (frame.id in project.assetIndex) frame = { ...frame, id: `asset_${crypto.randomUUID()}` };
  const node: StudioNode = {
    id: `node_${crypto.randomUUID()}`, capabilityId: 'video.generate', capabilityVersion: '1', title: `末帧续拍 · ${asset.name.slice(0, 40)}`,
    position: placeNewStudioNode({ x: source.position.x + 430, y: source.position.y }, project.graph.nodes, 'video.generate'),
    inputs: {}, params: { image_mode: 'first_frame', firstFrameAssetId: frame.id, prompt: '从首帧自然续拍，保持主体、动作和光线连续。' },
    approval: 'required', status: 'draft', outputAssetIds: []
  };
  const staged = { ...project, assetIndex: { ...project.assetIndex, [frame.id]: frame },
    graph: { ...project.graph, nodes: [...project.graph.nodes, node] } };
  const result = applyProjectPatch(project, {
    baseRevision: project.headRevision, operations: [
      { type: 'upsertAsset', asset: frame }, { type: 'addNode', node }, ...finalEditingOperations(staged)
    ]
  }, createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: `revision_${crypto.randomUUID()}`, now: new Date().toISOString() });
  return { project: result.project, nodeId: node.id, frame: result.project.assetIndex[frame.id], ...(file ? { file } : {}) };
}
