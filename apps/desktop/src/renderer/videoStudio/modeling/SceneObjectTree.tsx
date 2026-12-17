import { Eye, EyeOff, LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import type { SceneObject } from './sceneObjects';

export function SceneObjectTree({ objects, selected, disabled, onSelect, onToggle, onClear }: {
  objects: SceneObject[]; selected: number; disabled: boolean;
  onSelect(index: number): void; onToggle(index: number, field: 'hidden' | 'locked'): void; onClear(): void;
}) {
  const hasLocked = objects.some(item => item.locked);
  return <aside className="web-scene-tree" aria-label="场景对象树">
    <header><strong>场景对象</strong><small>{objects.length} 个对象</small></header>
    <div role="group" aria-label="场景物体列表">{objects.map((item, index) => <div key={index} className={`web-scene-object-row${item.hidden ? ' is-hidden' : ''}`}>
      <button className="web-scene-object-select" type="button" aria-pressed={selected === index} disabled={disabled} onClick={() => onSelect(index)}>
        <span>{item.name}</span><small>{item.hidden ? '已隐藏' : item.bodyType === 'fixed' ? '固定' : item.bodyGroup ? '组合' : '动态'}{item.locked ? ' · 已锁定' : ''}</small>
      </button>
      <button type="button" className="web-scene-object-icon" aria-label={`${item.hidden ? '显示' : '隐藏'}物体：${item.name}`} aria-pressed={Boolean(item.hidden)} title={item.hidden ? '显示物体' : '隐藏物体（影响导出）'} disabled={disabled || Boolean(item.locked)} onClick={() => onToggle(index, 'hidden')}>
        {item.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
      </button>
      <button type="button" className="web-scene-object-icon" aria-label={`${item.locked ? '解锁' : '锁定'}物体：${item.name}`} aria-pressed={Boolean(item.locked)} title={item.locked ? '解锁物体' : '锁定物体'} disabled={disabled} onClick={() => onToggle(index, 'locked')}>
        {item.locked ? <LockKeyhole size={14} /> : <LockKeyholeOpen size={14} />}
      </button>
    </div>)}</div>
    {!objects.length && <p>暂无对象。从右侧添加第一个物体。</p>}
    <button type="button" disabled={disabled || !objects.length || hasLocked} title={hasLocked ? '请先解锁所有对象' : '清空全部场景对象'} onClick={onClear}>清空场景</button>
    {hasLocked && <small>解锁所有对象后可清空场景。</small>}
  </aside>;
}
