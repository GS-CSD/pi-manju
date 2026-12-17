import { useEffect, useRef, useState } from 'react';
import { Copy, Download, FileText, LoaderCircle } from 'lucide-react';
import type { StudioAsset, StudioNode, VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { NodeImagePreview } from './NodeImagePreview';
import { previewMediaUri } from './previewMediaUri';
import { downloadStudioBlob, readStudioAssetFile } from './studioMediaFiles';
import './studioNodeResults.css';

const kindLabels: Record<StudioAsset['kind'], string> = { image: '图片', video: '视频', audio: '音频', text: '文本', caption: '字幕', document: '文档', model: '模型', brand: '品牌素材' };
const sourceLabels = { upload: '本地导入', url: '链接素材', generated: '生成素材', derived: '衍生素材' };
export function StudioAssetDetails({ asset }: { asset: StudioAsset }) {
  return <div className="studio-result-metadata" aria-label={`${asset.name}素材详情`}>
    <span>{kindLabels[asset.kind]}</span><span>{sourceLabels[asset.provenance.source]}</span>
    {asset.mimeType && <span>{asset.mimeType}</span>}
    {asset.width && asset.height ? <span>{asset.width} × {asset.height}</span> : null}
    {asset.durationSeconds !== undefined && <span>{asset.durationSeconds.toFixed(1)} 秒</span>}
    {asset.text !== undefined && <span>{asset.text.length.toLocaleString()} 字符</span>}
  </div>;
}
function ResultAsset({ projectId, asset }: { projectId: string; asset: StudioAsset }) {
  const [pending, setPending] = useState<'copy' | 'download' | null>(null), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => { operation.current?.abort(); }, []);
  async function act(action: 'copy' | 'download') {
    if (operation.current) return;
    const controller = new AbortController(); operation.current = controller; setPending(action); setNotice(''); setError('');
    try {
      if (action === 'copy') {
        if (!navigator.clipboard?.writeText) throw Error('当前浏览器不支持直接复制，请下载文本。');
        await navigator.clipboard.writeText(asset.text ?? '');
        controller.signal.throwIfAborted(); setNotice('已复制文本');
      } else {
        const blob = asset.text !== undefined ? new Blob([asset.text], { type: 'text/plain;charset=utf-8' }) : await readStudioAssetFile(projectId, asset, controller.signal);
        controller.signal.throwIfAborted();
        const ext = asset.text !== undefined ? 'txt' : ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'model/gltf-binary': 'glb' } as Record<string, string>)[blob.type.split(';')[0]];
        downloadStudioBlob(blob, ext && !asset.name.toLowerCase().endsWith(`.${ext}`) ? `${asset.name}.${ext}` : asset.name);
        setNotice('已发起下载');
      }
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '操作失败，请重试。'); }
    finally { if (!controller.signal.aborted) { operation.current = null; setPending(null); } }
  }
  return <article className="studio-result-asset" aria-label={`${asset.name}结果`}>
    <header><strong title={asset.name}>{asset.name}</strong><div>
      {asset.text !== undefined && <button type="button" disabled={pending !== null} aria-label={`复制 ${asset.name}`} onClick={() => void act('copy')}><Copy size={13}/>复制</button>}
      <button type="button" disabled={pending !== null} aria-label={`下载 ${asset.name}`} onClick={() => void act('download')}>{pending === 'download' ? <LoaderCircle size={13} className="is-spinning"/> : <Download size={13}/>}下载</button>
    </div></header>
    <StudioAssetDetails asset={asset}/>
    {asset.text !== undefined ? <pre aria-label="文本生成结果" tabIndex={0}>{asset.text}</pre> : asset.kind === 'image' ? <NodeImagePreview title={asset.name} uri={asset.uri}/> : asset.kind === 'video' ? <video aria-label={asset.name} controls preload="metadata" src={previewMediaUri(asset.uri)} onError={() => setError('视频加载失败，请检查素材地址是否有效。')}/> : asset.kind === 'audio' ? <audio aria-label={asset.name} controls preload="none" src={previewMediaUri(asset.uri)} onError={() => setError('音频加载失败，请检查素材地址是否有效。')}/> : <p className="studio-result-file"><FileText size={20}/>此类素材可下载后查看。</p>}
    {notice && <small role="status">{notice}</small>}{error && <p role="alert">{error}</p>}
  </article>;
}
export function StudioNodeResults({ project, node }: { project: VideoProject; node: StudioNode }) {
  const assets = node.outputAssetIds.map(id => project.assetIndex[id]).filter((asset): asset is StudioAsset => Boolean(asset));
  return <section className="studio-node-results" aria-label="节点产物">
    <header><strong>{node.capabilityId === 'asset.import' ? '素材详情' : '生成结果'}</strong><span>{assets.length} 个产物</span></header>
    {node.capabilityId !== 'asset.import' && assets.length > 0 && !['succeeded', 'cached'].includes(node.status) && <p className="studio-results-stale" role="status">以下为上次结果，尚未反映当前编辑内容。</p>}
    {!node.outputAssetIds.length && <p>尚无产物，生成完成后会显示在这里。</p>}
    {assets.length < node.outputAssetIds.length && <p role="alert">部分产物记录已缺失，请检查项目素材。</p>}
    {assets.map(asset => <ResultAsset key={`${project.id}:${node.id}:${asset.id}:${asset.uri}`} projectId={project.id} asset={asset}/>)}
    {assets.length > 0 && <small>素材通过画布连线传递到下游；预览与下载不会调用模型。</small>}
  </section>;
}
