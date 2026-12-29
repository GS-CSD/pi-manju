import { useEffect, useRef, useState } from 'react';
import type { StudioAsset, VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { previewMediaUri } from '../previewMediaUri';
import { insertionProblem, videoCandidates } from './videoCandidates';
import './videoResultDialog.css';

export { videoCandidates, insertVideoCandidate } from './videoCandidates';

type Props = {
  project: VideoProject;
  nodeId: string;
  locked: boolean;
  error: string;
  busy?: string;
  onSelect?(): void;
  onClose(): void;
  onTail(assetId: string): void;
  onInsert(assetId: string): void;
};

function Preview({ asset, project, locked, onInsert, onTail }: Props & { asset: StudioAsset }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const problem = insertionProblem(project, asset);
  const disabled = locked || state !== 'ready';
  useEffect(() => {
    if (state !== 'loading') return;
    const timer = window.setTimeout(() => setState('failed'), 15000);
    return () => window.clearTimeout(timer);
  }, [state]);
  return <>
    <video aria-label={`预览 ${asset.name}`} src={previewMediaUri(asset)} controls playsInline preload="auto"
      onLoadedData={({ currentTarget: video }) => setState(video.videoWidth > 0 && Number.isFinite(video.duration) && video.duration > 0 ? 'ready' : 'failed')}
      onError={() => setState('failed')} />
    {state === 'failed' ? <p role="alert">无法解码此视频，请切换版本或重新导入。</p> :
      <p role="status">{state === 'loading' ? '正在读取视频…' : problem || '加入剪辑将追加到画面轨道末尾。'}</p>}
    {state === 'ready' && <small>接下一镜只会提取本地尾帧并创建待审批草稿，不会生成视频。</small>}
    <footer>
      <button type="button" disabled={disabled} onClick={() => onTail(asset.id)}>尾帧接下一镜</button>
      <button type="button" disabled={disabled || !!problem} onClick={() => onInsert(asset.id)}>加入剪辑</button>
    </footer>
  </>;
}

export function VideoResultDialog(props: Props) {
  const { project, nodeId, locked, onClose, error } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [selection, setSelection] = useState(() => videoCandidates(project, nodeId)[0]?.id);
  const assets = videoCandidates(project, nodeId);
  const active = selection ? assets.find(asset => asset.id === selection) : assets[0];
  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement;
    if (element.showModal) element.showModal();
    else element.open = true;
    return () => { element.close?.(); if (previous instanceof HTMLElement) previous.focus({preventScroll:true}); };
  }, []);
  return <dialog ref={dialog} aria-label="视频候选" aria-modal="true" className="video-result-dialog"
    onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    }} onPointerDown={event => event.stopPropagation()} onClick={event => {
      event.stopPropagation();
      if (!locked && event.target === event.currentTarget) onClose();
    }}>
    <section>
      <header><strong>视频候选 · {assets.length}</strong><button type="button" onClick={onClose}>{props.busy ? '取消操作' : '关闭'}</button></header>
      {assets.length ? <div className="video-result-options" role="group" aria-label="选择版本">
        {assets.map((asset, index) => <button type="button" key={asset.id} aria-pressed={active?.id === asset.id}
          title={`${asset.name} · ${asset.createdAt}`} disabled={locked} onClick={() => { setSelection(asset.id); props.onSelect?.(); }}>
          <b>版本 {index + 1}</b><span>{asset.name}</span>
          <small>{asset.durationSeconds ? `${asset.durationSeconds} 秒` : '时长待确认'}</small>
        </button>)}
      </div> : <p role="status">此节点暂无可用的本地视频，请先生成或导入视频。</p>}
      {active ? <Preview {...props} asset={active} key={JSON.stringify([project.id, nodeId, active.id, active.checksum, previewMediaUri(active)])} /> :
        assets.length > 0 && <p role="alert">所选版本已失效，请重新选择。</p>}
      {props.busy && <p role="status">{props.busy}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  </dialog>;
}
