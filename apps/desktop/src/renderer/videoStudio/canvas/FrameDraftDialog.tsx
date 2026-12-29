import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Clapperboard, X } from 'lucide-react';
import type { StudioAsset } from '@jarvis/runtime/videoStudio/browser';
import { frameDraftImageUri } from './frameDraftImage';
import { MotionPresets } from './MotionPresets';
import './frameDraftDialog.css';

type Shot = { assetId: string; prompt: string };
type Props = {
  images: StudioAsset[];
  initialAssetId?: string;
  locked: boolean;
  error: string;
  onCancel(): void;
  onCreate(shots: Shot[]): void;
};

const limit = 8;
const presets = [
  ['缓慢推进', '镜头缓慢向主体推进，保持主体清晰，逐渐突出细节。'],
  ['跟随', '镜头跟随主体移动，保持稳定的距离和构图。'],
  ['环绕', '镜头绕主体缓慢向右移动，保持主体居中，展现背景的透视变化。'],
  ['拉远', '镜头平稳向后拉远，从主体细节逐渐展开到环境全景。'],
] as const;

function newShot(assetId: string): Shot {
  return { assetId, prompt: presets[0][1] };
}

function projectImages(images: StudioAsset[]) {
  const sources = new Map<string, { name: string; src: string }>();
  for (const image of images) {
    const src = frameDraftImageUri(image);
    if (src) sources.set(image.id, { name: image.name || image.id, src });
  }
  return sources;
}

export function FrameDraftDialog({ images, initialAssetId, locked, error, onCancel, onCreate }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const sources = projectImages(images);
  const [selection, setSelection] = useState<Shot[]>(() =>
    initialAssetId && sources.has(initialAssetId) ? [newShot(initialAssetId)] : []);
  const [current, setCurrent] = useState(initialAssetId);
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  const markBroken = (src: string) => setBroken(previous => new Set(previous).add(src));
  const shots = selection;
  const unavailable = shots.findIndex(shot => !sources.has(shot.assetId) || broken.has(sources.get(shot.assetId)!.src));
  const active = shots.find(shot => shot.assetId === current) ?? shots[0];
  const dragging = useRef<string | null>(null);
  const focusAfterMove = useRef<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const activeIndex = shots.indexOf(active);
  const image = active && sources.get(active.assetId);

  useLayoutEffect(() => {
    if (focusAfterMove.current === null) return;
    dialog.current?.querySelector<HTMLButtonElement>(`[data-shot="${focusAfterMove.current}"]`)?.focus();
    focusAfterMove.current = null;
  }, [shots]);

  function move(id: string | null, to: number) {
    const from = shots.findIndex(shot => shot.assetId === id);
    if (locked || from < 0 || from === to || to < 0 || to >= shots.length) return;
    const next = [...shots];
    next.splice(from, 1);
    next.splice(to, 0, shots[from]);
    focusAfterMove.current = to;
    setSelection(next);
  }

  function endDrag(to = -1) {
    move(dragging.current, to);
    dragging.current = null;
    setTarget(null);
  }
  const incomplete = shots.findIndex(shot => !shot.prompt.trim());

  useLayoutEffect(() => {
    const el = dialog.current!;
    const previous = document.activeElement;
    if (el.showModal) el.showModal(); else el.open = true;
    el.querySelector<HTMLElement>('button:enabled')?.focus();
    return () => {
      el.close?.();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  function handleKey(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onCancel();
    }
    if (event.key !== 'Tab') return;
    const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, textarea:enabled, input:enabled');
    const first = controls[0], last = controls[controls.length - 1];
    if (document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  function toggle(id: string, index: number) {
    if (index < 0) {
      setSelection([...shots, newShot(id)]);
      setCurrent(id);
    } else {
      const remaining = shots.filter(shot => shot.assetId !== id);
      setSelection(remaining);
      if (active.assetId === id) setCurrent((remaining[index] ?? remaining[index - 1])?.assetId);
    }
  }

  function edit(prompt: string) {
    setSelection(shots.map(shot => shot === active ? { ...shot, prompt } : shot));
  }

  return <dialog ref={dialog} className="frame-draft" aria-modal="true" aria-labelledby={title}
    aria-describedby={`${title}-note`} onKeyDown={handleKey} onCancel={event => { event.preventDefault(); onCancel(); }}>
    <div className="fd-heading">
      <Clapperboard size={20} aria-hidden="true"/><h2 id={title}>首帧视频草稿</h2>
      <button type="button" aria-label="关闭" onClick={onCancel}><X size={18}/></button>
    </div>
    <div className="fd-body">
      <div className="fd-caption">项目图片 <span aria-live="polite">已选 {shots.length} / {limit}</span></div>
      {sources.size ? <div className="fd-gallery">
        {Array.from(sources, ([id, { name, src }]) => {
          const index = shots.findIndex(shot => shot.assetId === id);
          const selected = index >= 0;
          const failed = broken.has(src);
          return <button key={id} type="button" disabled={locked || (!selected && (failed || shots.length >= limit))}
            aria-label={`${selected ? '取消选择' : '选择'} ${name}`} title={name} aria-pressed={selected} onClick={() => toggle(id, index)}>
            <img src={src} alt="" loading="lazy" onError={() => markBroken(src)}/>
            {selected && <b>{index + 1}</b>}<span>{failed ? '无法读取' : name}</span>
          </button>;
        })}
      </div> : <p>项目中暂无可用图片。请先导入或生成可预览的本地图片。</p>}
      {active && image && <>
        <div className="fd-shots" role="group" aria-label="切换镜头" aria-describedby={`${title}-sort`}>
          <small id={`${title}-sort`}>拖动镜头排序，或聚焦镜头后按 Alt + ← / →</small>
          {shots.map((shot, index) => <button key={shot.assetId} type="button" aria-pressed={shot === active}
            data-shot={index} className={target === index ? 'fd-target' : undefined}
            draggable={!locked && shots.length > 1} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            onKeyDown={event => {
              if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
              event.preventDefault();
              move(shot.assetId, index + (event.key === 'ArrowLeft' ? -1 : 1));
            }}
            onDragStart={event => {
              if (locked || shots.length < 2) return event.preventDefault();
              dragging.current = shot.assetId;
              if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={event => {
              if (locked || dragging.current === null) return;
              event.preventDefault();
              setTarget(index);
            }}
            onDragLeave={() => setTarget(null)} onDragEnd={() => endDrag()}
            onDrop={event => { event.preventDefault(); endDrag(index); }}
            onTouchStart={event => {
              if (!locked && shots.length > 1 && event.touches.length === 1) dragging.current = shot.assetId;
            }}
            onTouchMove={event => {
              if (dragging.current === null) return;
              const touch = event.touches[0];
              const hit = document.elementFromPoint(touch.clientX, touch.clientY);
              setTarget(shots.findIndex((_, i) => hit === event.currentTarget.parentElement?.querySelector(`[data-shot="${i}"]`)));
            }}
            onTouchEnd={() => endDrag(target ?? -1)} onTouchCancel={() => endDrag()}
            title={sources.get(shot.assetId)?.name} onClick={() => setCurrent(shot.assetId)}>镜头 {index + 1}</button>)}
          <button type="button" disabled={locked || activeIndex <= 0} aria-label="前移当前镜头"
            onClick={() => move(active.assetId, activeIndex - 1)}>← 前移</button>
          <button type="button" disabled={locked || activeIndex === shots.length - 1} aria-label="后移当前镜头"
            onClick={() => move(active.assetId, activeIndex + 1)}>后移 →</button>
        </div>
        <div className="fd-editor">
          <img src={image.src} alt={`首帧：${image.name}`} onError={() => markBroken(image.src)}/>
          <div>
            <label aria-live="polite" htmlFor={`${title}-prompt`}>镜头 {activeIndex + 1} 运镜提示词</label>
            <MotionPresets key={active.assetId} presets={presets} prompt={active.prompt} locked={locked} edit={edit}>
              <textarea id={`${title}-prompt`} disabled={locked} rows={3} value={active.prompt}
                onChange={event => edit(event.target.value)}/>
            </MotionPresets>
          </div>
        </div>
      </>}
      {(error || unavailable >= 0 || incomplete >= 0) && <p role="alert">{error || (unavailable >= 0 ? `镜头 ${unavailable + 1} 的首帧无法读取，请取消选择或重新打开。` : `请填写镜头 ${incomplete + 1} 的运镜提示词。`)}</p>}
    </div>
    <div className="fd-actions">
      <span id={`${title}-note`}>每张图片单独创建草稿，生成视频需另行批准。</span>
      <button type="button" onClick={onCancel}>取消</button>
      <button type="button" className="fd-create" disabled={locked || !shots.length || unavailable >= 0 || incomplete >= 0}
        onClick={() => onCreate(shots.map(({ assetId, prompt }) => ({ assetId, prompt: prompt.trim() })))}>创建 {shots.length} 个草稿</button>
    </div>
  </dialog>;
}
