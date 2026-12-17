import { useRef, useState } from 'react';
import { Image as ImageIcon, Link2, LoaderCircle, Upload, X } from 'lucide-react';
import type { StudioInputBinding, StudioNode, VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { REFERENCE_IMAGE_BYTE_LIMIT } from '../../media/mediaStorageTypes';
import { firstFrameSources } from './firstFrameSources';
import { previewImageUri } from './previewImageUri';
import './imageReferencePicker.css';

export type ImageReferenceChange = { params: StudioNode['params']; bindings: StudioInputBinding[] };
type Props = { project: VideoProject; node: StudioNode; disabled?: boolean; onChange(change: ImageReferenceChange): void; onUpload(file: File): Promise<void> };

export function imageReferenceBindings(node: StudioNode): string[] {
  return (node.inputs.reference ?? node.inputs.image ?? []).flatMap(binding => binding.kind === 'asset' ? [binding.assetId] : []);
}

export function ImageReferencePicker({ project, node, disabled = false, onChange, onUpload }: Props): JSX.Element {
  const input = useRef<HTMLInputElement>(null), uploading = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sources = firstFrameSources(project, node);
  const selectedIds = imageReferenceBindings(node);
  const selectedAssets = selectedIds.map(id => project.assetIndex[id]).filter(asset => asset?.kind === 'image');
  const locked = disabled || busy;
  async function upload(files: FileList | File[] | null): Promise<void> {
    if (locked || uploading.current || !files?.length) return;
    const file = files[0]; setError('');
    if (files.length !== 1) { setError('一次只能上传一张参考图片。'); return; }
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) || (file.type && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) { setError('请选择 PNG、JPG 或 WebP 图片。'); return; }
    if (!file.size || file.size > REFERENCE_IMAGE_BYTE_LIMIT) { setError('图片不能为空，且不能超过项目素材上限 128 MB。'); return; }
    uploading.current = true; setBusy(true);
    try { await onUpload(file); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '图片上传失败，请重试。'); }
    finally { uploading.current = false; setBusy(false); }
  }
  function select(value: string): void {
    if (locked) return;
    const next = value ? [value] : [];
    setError('');
    onChange({ params: { ...node.params, ...(next.length ? {} : { reference_image_asset_ids: [] }) }, bindings: next.map(assetId => ({ kind: 'asset', assetId })) });
  }
  function remove(assetId: string): void {
    if (locked) return;
    const next = selectedIds.filter(id => id !== assetId);
    onChange({ params: { ...node.params, ...(next.length ? {} : { reference_image_asset_ids: [] }) }, bindings: next.map(id => ({ kind: 'asset', assetId: id })) });
  }
  return <section className="studio-image-reference" aria-label="图片参考来源" aria-busy={busy}>
    <input ref={input} className="studio-image-reference-file" aria-label="上传参考图片" type="file" accept="image/png,image/jpeg,image/webp" disabled={locked} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void upload(files); }}/>
    <button type="button" className="studio-image-reference-upload" disabled={locked} onClick={() => input.current?.click()}>{busy ? <LoaderCircle size={14} className="is-spinning"/> : <Upload size={14}/>}<span>{busy ? '上传中…' : '上传参考图'}</span></button>
    <label className="studio-image-reference-source"><Link2 size={14}/><select aria-label="选择上游参考图片" disabled={locked || !sources.length} value={selectedIds[0] ?? ''} onChange={event => select(event.target.value)}><option value="">{sources.length ? '选择上游图片' : '暂无可用上游图片'}</option>{sources.map(item => <option key={item.key} value={item.asset.id} disabled={!item.ready}>{item.asset.name}{!item.ready ? ' · 尚未就绪' : ''}</option>)}</select></label>
    {selectedAssets.length > 0 && <div className="studio-image-reference-selected">{selectedAssets.map(asset => <div key={asset.id}><img src={previewImageUri(asset.uri)} alt={`参考图：${asset.name}`}/><span title={asset.name}>{asset.name}</span><button type="button" aria-label={`移除参考图片 ${asset.name}`} disabled={locked} onClick={() => remove(asset.id)}><X size={12}/></button></div>)}</div>}
    {!selectedAssets.length && node.capabilityId === 'image.edit' && <small>图片编辑需要一张上游图片或本地参考图。</small>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
