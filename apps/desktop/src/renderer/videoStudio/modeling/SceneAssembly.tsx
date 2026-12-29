import { useState } from 'react';
import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { buildAssembly, models, nextGroup, readAssembly, validDimensions, type Parameters } from './sceneAssembly';
import './sceneAssembly.css';

type Objects = WebModelingPlan['objects'];
type Props = {
  objects: Objects;
  selected: number;
  disabled: boolean;
  motions?: WebModelingPlan['objectMotions'];
  onApply(objects: Objects, selected: number): void;
};

export function SceneAssembly(props: Props) {
  const candidate = readAssembly(props.objects, props.selected);
  const current = candidate && !props.motions?.some(m => m.bodyGroup === candidate.group) ? candidate : undefined;
  return <details className="scene-assembly">
    <summary>示例组合模型（可选）</summary>
    <AssemblyFields {...props} current={current} key={JSON.stringify([current?.group, current?.params])} />
  </details>;
}

function AssemblyFields({ objects, selected, disabled, onApply, current }: Props & { current: ReturnType<typeof readAssembly> }) {
  const [draft, setDraft] = useState<Parameters>(current?.params ?? { kind: 'desk', ...models.desk });
  const { kind, size, depth, height, color } = draft;
  const model = models[kind], desk = kind === 'desk';
  const valid = validDimensions(draft);
  const editing = current?.params.kind === kind ? current : undefined;
  const group = nextGroup(objects, kind);
  const preview = buildAssembly(draft, group);
  const replacements = editing && buildAssembly(draft, editing.group, editing.origin);
  const outside = replacements?.some(item => item.location.some(n => Math.abs(n) > 20));
  const full = objects.length + preview.length > 32;
  const width = desk ? size : 2 * size;

  function dimension(field: 'size' | 'depth' | 'height', label: string, index: number) {
    const min = model.min[index], max = model.max[index];
    return <label>{label}<input type="number" aria-label={`组合${label}`} min={min} max={max} step="0.01"
      title={`${min} – ${max}`} value={Number.isNaN(draft[field]) ? '' : draft[field]}
      onChange={event => setDraft({ ...draft, [field]: event.target.valueAsNumber })} /></label>;
  }
  function update() {
    if (!editing || !replacements || outside || !valid || disabled) return;
    // Preserve indices even when other objects are interleaved (camera follow).
    let i = 0;
    onApply(objects.map(item => item.bodyGroup === editing.group ? replacements[i++] : item), selected);
  }
  return <fieldset disabled={disabled}>
    <div className="scene-assembly-type">
      <label>类型<select aria-label="组合模型类型" value={kind} onChange={event => {
        const next = event.target.value as Parameters['kind'];
        setDraft(current?.params.kind === next ? current.params : { kind: next, ...models[next] });
      }}>
        {Object.entries(models).map(([id, item]) => <option key={id} value={id}>{item.name}</option>)}
      </select></label>
      <label>主色<input type="color" aria-label="组合主色" value={color}
        onChange={event => setDraft({ ...draft, color: event.target.value })} /></label>
    </div>
    <div className="scene-assembly-size">
      {dimension('size', desk ? '宽度' : '半径', 0)}
      {desk && dimension('depth', '深度', 1)}
      {dimension('height', '高度', 2)}
    </div>
    {valid ? <div className="scene-assembly-preview" aria-live="polite">
      <svg role="img" aria-label="组合正视图" viewBox={`${-width / 2} 0 ${width} ${height}`}>
        {preview.map(({ name, color: paint, scale: [x,, z], location }) => <rect key={name} fill={paint}
          x={location[0] - x} y={height - location[2] - z} width={2 * x} height={2 * z} />)}
      </svg>
      <div>{preview.length} 个部件 · {desk ? `${size} × ${depth}` : `直径 ${+width.toFixed(2)}`} × 高 {height}
        <small>{model.structure}</small></div>
    </div> : <small role="alert">请保留最多两位小数。{desk ? '宽' : '半径'} {model.min[0]}–{model.max[0]}，
      {desk && `深 ${model.min[1]}–${model.max[1]}，`}高 {model.min[2]}–{model.max[2]}。</small>}
    {!current && objects[selected]?.bodyGroup && <small>当前组合无法安全调参，请逐件编辑。</small>}
    {outside && <small role="alert">调整后部件坐标超出 ±20。</small>}
    {full && <small>剩余 {32 - objects.length} 个位置，追加将超过 32 个物体。</small>}
    <div className="scene-assembly-actions">
      {editing && <button type="button" disabled={disabled || !valid || outside} onClick={update}>更新选中组合</button>}
      <button type="button" disabled={disabled || !valid || full}
        onClick={() => onApply([...objects, ...preview], objects.length)}>追加组合模型</button>
    </div>
  </fieldset>;
}
