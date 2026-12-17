import { useRef, useState } from 'react';
import { Image as ImageIcon, Link2, LoaderCircle, Upload, X } from 'lucide-react';
import type { StudioInputBinding, StudioNode, VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { REFERENCE_IMAGE_BYTE_LIMIT } from '../../media/mediaStorageTypes';
import { previewImageUri } from './previewImageUri';
import { firstFramePreview, firstFrameSources } from './firstFrameSources';
import './videoFirstFrameReference.css';

export type FirstFrameChange = { params: StudioNode['params']; bindings: StudioInputBinding[] };
type Props = { project: VideoProject; node: StudioNode; disabled?: boolean; onChange(change: FirstFrameChange): void; onUpload(file: File): Promise<void> };

export function firstFrameParams(node: StudioNode): StudioNode['params'] {
  const params: StudioNode['params'] = { ...node.params, image_mode: 'first_frame' };
  delete params.first_frame_url; delete params.firstFrameAssetId; delete params.firstFrameSourceNodeId;
  const continuity = params.continuity;
  if (continuity && typeof continuity === 'object' && !Array.isArray(continuity)) {
    params.continuity = { ...continuity }; delete params.continuity.currentShotFirstFrame;
  }
  return params;
}

export function VideoFirstFrameReference({ project, node, disabled = false, onChange, onUpload }: Props): JSX.Element {
  const input = useRef<HTMLInputElement>(null), uploading = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sources = firstFrameSources(project, node), preview = firstFramePreview(project, node);
  const selected = sources.find(item => item.asset.id === preview?.id && (typeof node.params.firstFrameSourceNodeId !== 'string' || item.source.id === node.params.firstFrameSourceNodeId));
  const locked = disabled || busy;
  async function upload(files: FileList | File[] | null): Promise<void> {
    if (locked || uploading.current || !files?.length) return;
    setError('');
    if (files.length !== 1) { setError('首帧只能上传一张图片。'); return; }
    const file = files[0];
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) || file.type && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setError('请选择 PNG、JPG 或 WebP 图片。'); return; }
    if (!file.size || file.size > REFERENCE_IMAGE_BYTE_LIMIT) { setError('图片不能为空，且不能超过项目素材上限 128 MB。'); return; }
    uploading.current = true; setBusy(true);
    try { await onUpload(file); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '图片上传失败，请重试。'); }
    finally { uploading.current = false; setBusy(false); }
  }
  return <section className="studio-first-frame-reference" aria-label="首帧图片参考" aria-busy={busy} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void upload(event.dataTransfer.files); }}>
    <input ref={input} className="studio-first-frame-file" aria-label="上传首帧图片" type="file" accept="image/png,image/jpeg,image/webp" disabled={locked} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void upload(files); }}/>
    <button type="button" className="studio-first-frame-local" aria-label="本地上传首帧图片" title="选择本地 PNG、JPG 或 WebP 图片（项目素材上限 128 MB）" disabled={locked} onClick={() => input.current?.click()}>{busy ? <LoaderCircle size={14} className="is-spinning"/> : <Upload size={14}/>}<span>{busy ? '上传中…' : '上传首帧'}</span></button>
    <label className="studio-first-frame-source"><Link2 size={14}/><select aria-label="选择上游图片" disabled={locked || !sources.length} value={selected?.key ?? ''} onChange={event => {
      const choice = sources.find(item => item.key === event.target.value); if (!choice?.ready) return;
      setError(''); onChange(node.params.image_mode==='reference_image'&&!project.graph.edges.some(e=>e.targetNodeId===node.id&&e.targetPortId==='image')?
        {params:{...firstFrameParams(node),image_mode:'reference_image'},bindings:[{kind:'asset',assetId:choice.asset.id}]}:
        { params: { ...firstFrameParams(node), firstFrameAssetId: choice.asset.id, firstFrameSourceNodeId: choice.source.id }, bindings: [] });
    }}><option value="" disabled>{sources.length ? '上游图片' : '暂无上游图片'}</option>{[...new Set(sources.map(item => item.source.id))].map(sourceId => <optgroup key={sourceId} label={sources.find(item => item.source.id === sourceId)!.source.title}>{sources.filter(item => item.source.id === sourceId).map(item => <option key={item.key} value={item.key} disabled={!item.ready}>{item.asset.name}{!item.ready ? ' · 尚未就绪' : ''}</option>)}</optgroup>)}</select></label>
    {preview ? <div className="studio-first-frame-selected"><img key={preview.uri} src={previewImageUri(preview.uri)} alt={`首帧：${preview.name}`}/><span title={preview.name}>{preview.name}</span><button type="button" aria-label="清除首帧图片" disabled={locked} onClick={() => { setError(''); onChange({ params: { ...firstFrameParams(node), firstFrameAssetId: '' }, bindings: [] }); }}><X size={12}/></button></div> : typeof node.params.first_frame_url === 'string' && node.params.first_frame_url ? <span className="studio-first-frame-legacy"><ImageIcon size={13}/>已使用图片链接</span> : null}
    {error && <p role="alert">{error}</p>}
  </section>;
}
