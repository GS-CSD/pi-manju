import React, { useEffect, useState } from 'react';
import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { applyPrecision, materials, precisionTargets, type PrecisionAction, type PrecisionSelection } from './scenePrecision';
import './scenePrecision.css';

type Props = Omit<PrecisionSelection, 'group'> & {
  disabled: boolean; onApply(objects: WebModelingPlan['objects']): void;
};

export function ScenePrecision(props: Props) {
  return <details className="scene-precision">
    <summary>精确工具</summary>
    <PrecisionFields key={`${props.selected}:${props.objects[props.selected]?.bodyGroup ?? ''}`} {...props} />
  </details>;
}

const axes = [0, 1, 2] as const;
function PrecisionFields({ objects, selected, disabled, motions, onApply }: Props) {
  const [three, setThree] = useState<typeof import('three') | null>();
  useEffect(() => {
    let active = true;
    void import('three').then(T => { if (active) setThree(T); }, () => { if (active) setThree(null); });
    return () => { active = false; };
  }, []);
  const [group, setGroup] = useState(false);
  const [offset, setOffset] = useState(['0', '0', '0']);
  const [step, setStep] = useState('0.1');
  const [reference, setReference] = useState<number>();
  const [preset, setPreset] = useState(0);
  const [error, setError] = useState('');
  const selection = { objects, selected, group, motions };
  const { targets, references, problem } = precisionTargets(selection);
  const body = objects[selected]?.bodyGroup;
  const target = reference !== undefined && references.includes(reference) ? reference : undefined;
  function apply(action: PrecisionAction) {
    if (disabled || problem) return;
    let next;
    try { next = applyPrecision(selection, action, three ?? undefined); }
    catch (e) { setError((e as Error).message); return; }
    setError('');
    if (next !== objects) onApply(next);
  }
  return <fieldset disabled={disabled || !objects[selected]} onChange={() => setError('')}>
    <select aria-label="操作范围" value={group ? 'group' : 'single'} onChange={e => { setGroup(e.target.value === 'group'); setReference(undefined); }}>
      <option value="single">单件 · {objects[selected]?.name ?? '未选择'}</option>
      {body && <option value="group">整组 · {body}</option>}
    </select>
    <fieldset disabled={!!problem}>
      <div className="scene-precision-row">
        {axes.map(i => <label key={i}>{'XYZ'[i]}<input type="number" step="any" aria-label={`偏移 ${'XYZ'[i]}`} value={offset[i]}
          onChange={e => setOffset(offset.map((v, j) => i === j ? e.target.value : v))} /></label>)}
      </div>
      <button type="button" disabled={offset.some(v => !v)} onClick={() => apply({ type: 'offset', delta: [Number(offset[0]), Number(offset[1]), Number(offset[2])] })}>应用偏移</button>
      <div className="scene-precision-row">
        <input aria-label="网格步长" type="number" min="0" step="any" value={step} onChange={e => setStep(e.target.value)} />
        <button type="button" onClick={() => apply({ type: 'snap', step: Number(step) })}>贴网格</button>
        <button type="button" disabled={!three} onClick={() => apply({ type: 'ground' })}>落地 Z=0</button>
      </div>
      {group && <small>整组 {targets.length} 件，以首件原点贴网格</small>}
      <select aria-label="对齐参照" value={target ?? ''} onChange={e => setReference(e.target.value ? Number(e.target.value) : undefined)}>
        <option value="">选择对齐参照…</option>
        {references.map(i => <option key={i} value={i}>{i + 1} · {objects[i].name}</option>)}
      </select>
      <div className="scene-precision-row">
        {([...axes, 'top'] as const).map(axis => <button key={axis} type="button" disabled={!three || target === undefined}
          title={axis === 'top' ? '底面贴合参照顶面' : undefined}
          onClick={() => target !== undefined && apply({ type: 'align', axis, reference: target })}>{axis === 'top' ? '贴顶' : `${'XYZ'[axis]} 居中`}</button>)}
      </div>
      <div className="scene-precision-row">
        <select aria-label="材质预设" value={preset} onChange={e => setPreset(Number(e.target.value))}>
          {materials.map((m, i) => <option key={m.name} value={i}>{m.name} · {m.roughness}</option>)}
        </select>
        <button type="button" onClick={() => apply({ type: 'material', preset })}>应用材质</button>
      </div>
    </fieldset>
    {three === null && <small>几何工具加载失败，落地和对齐不可用</small>}
    {(problem || error) && <small role="alert">{problem || error}</small>}
  </fieldset>;
}
