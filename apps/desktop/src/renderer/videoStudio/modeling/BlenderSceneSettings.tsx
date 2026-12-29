import React, { useEffect, useState } from 'react';
import { webModelingPlanSchema, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import './blenderSceneSettings.css';

type Props = { plan: WebModelingPlan; selected: number; disabled: boolean; onChange(plan: WebModelingPlan): void };
type Blender = NonNullable<WebModelingPlan['blender']>;
type Light = Blender['lights'][number];
type Surface = NonNullable<WebModelingPlan['objects'][number]['surface']>;
const defaults: Blender = { engine: 'eevee', quality: 'preview', device: 'cpu', worldStrength: 1, ground: true, lights: [] };
const surfaceDefaults: Surface = { metallic: 0, bevel: 0, smooth: true, emission: 0 };
const axes = [0, 1, 2] as const;

function NumberField({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange(value: number): void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const number = Number(text);
  const invalid = text.trim() === '' || !Number.isFinite(number) || number < min || number > max;
  return <label>{label}<input aria-label={label} type="number" step="any" min={min} max={max} value={text} aria-invalid={invalid}
    onChange={event => {
      const raw = event.target.value, next = Number(raw);
      setText(raw);
      if (raw.trim() && Number.isFinite(next) && next >= min && next <= max && next !== value) onChange(next);
    }} />{invalid && <small role="alert">请输入 {min} 到 {max} 之间的数值</small>}</label>;
}

export function BlenderSceneSettings({ plan, selected, disabled, onChange }: Props) {
  const [error, setError] = useState('');
  const blender = plan.blender ?? defaults;
  const object = plan.objects[selected];
  const surface = object?.surface ?? surfaceDefaults;
  function commit(next: WebModelingPlan) {
    if (disabled) return;
    const result = webModelingPlanSchema.safeParse(next);
    if (!result.success) { setError(`设置未应用：${result.error.issues[0]?.message ?? '请检查字段范围'}`); return; }
    setError('');
    // Keep the original plan's unrelated data and references; validation is not a migration.
    onChange(next);
  }
  function updateBlender(patch: Partial<Blender>) { commit({ ...plan, blender: { ...blender, ...patch } }); }
  function updateLight(index: number, patch: Partial<Light>) {
    updateBlender({ lights: blender.lights.map((light, i) => i === index ? { ...light, ...patch } : light) });
  }
  function updateSurface(patch: Partial<Surface>) {
    if (!object || object.locked || object.hidden) return;
    commit({ ...plan, objects: plan.objects.map((part, index) => index === selected ? { ...part, surface: { ...surface, ...patch } } : part) });
  }
  return <details className="blender-scene-settings">
    <summary>Blender 场景设置</summary>
    <p>Three 仅提供近似预览；Blender 最终图需要真实渲染。此处只更新草稿，不会启动渲染。</p>
    <fieldset disabled={disabled}>
      <legend>渲染与环境</legend>
      <div className="blender-settings-grid">
        <label>渲染引擎<select value={blender.engine} onChange={e => updateBlender({ engine: e.target.value as Blender['engine'] })}>
          <option value="eevee">Eevee · 实时</option><option value="cycles">Cycles · 路径追踪</option>
        </select></label>
        <label>渲染质量<select value={blender.quality} onChange={e => updateBlender({ quality: e.target.value as Blender['quality'] })}>
          <option value="preview">预览</option><option value="final">最终</option>
        </select></label>
        <label>计算设备<select value={blender.device} onChange={e => updateBlender({ device: e.target.value as Blender['device'] })}>
          <option value="cpu">{blender.engine==='eevee'?'Eevee 图形后端（非 CPU-only）':'CPU · 4 线程'}</option><option value="gpu" disabled>Cycles GPU（尚未开放生产）</option>
        </select></label>
        <NumberField label="世界亮度" value={blender.worldStrength} min={0} max={10} onChange={worldStrength => updateBlender({ worldStrength })} />
      </div>
      <p>Eevee 使用本机图形设备；需要仅 CPU 渲染时请选 Cycles。Cycles GPU 尚未开放生产，不会因枚举设备成功自动启用。</p>
      <label className="blender-settings-check"><input type="checkbox" checked={blender.ground} onChange={e => updateBlender({ ground: e.target.checked })} />启用地面</label>
      <fieldset>
        <legend>灯光（{blender.lights.length}/16）</legend>
        <p>能量 0–10000；位置与目标 -20–20；定向灯位置与目标不能重合。</p>
        {blender.lights.map((light, index) => <fieldset key={index}>
          <legend>灯光 {index + 1}</legend>
          <div className="blender-settings-grid">
            <label>名称<input aria-label={`灯光 ${index + 1} 名称`} value={light.name} maxLength={100}
              onChange={e => updateLight(index, { name: e.target.value })} /></label>
            <label>类型<select aria-label={`灯光 ${index + 1} 类型`} value={light.type} onChange={e => updateLight(index, { type: e.target.value as Light['type'] })}>
              <option value="area">面光</option><option value="point">点光</option><option value="sun">日光</option>
            </select></label>
            <label>颜色<input aria-label={`灯光 ${index + 1} 颜色`} type="color" value={light.color} onChange={e => updateLight(index, { color: e.target.value })} /></label>
            <NumberField label={`灯光 ${index + 1} 能量`} value={light.energy} min={0} max={10000} onChange={energy => updateLight(index, { energy })} />
            <NumberField label={`灯光 ${index + 1} 尺寸`} value={light.size} min={.01} max={20} onChange={size => updateLight(index, { size })} />
          </div>
          {(['position', 'target'] as const).map(field => <div className="blender-settings-vector" key={field}>
            {axes.map(axis => <NumberField key={axis} label={`灯光 ${index + 1} ${field === 'position' ? '位置' : '目标'} ${'XYZ'[axis]}`}
              value={light[field][axis]} min={-20} max={20} onChange={value => {
                const vector: Light['position'] = [...light[field]];
                vector[axis] = value;
                updateLight(index, { [field]: vector });
              }} />)}
          </div>)}
          <button type="button" onClick={() => updateBlender({ lights: blender.lights.filter((_, i) => i !== index) })}>删除灯光 {index + 1}</button>
        </fieldset>)}
        <button type="button" disabled={blender.lights.length >= 16} onClick={() => {
          if (blender.lights.length >= 16) return;
          updateBlender({ lights: [...blender.lights, { name: `灯光 ${blender.lights.length + 1}`, type: 'area', color: '#ffffff', energy: 100, position: [4, -4, 6], target: [0, 0, 0], size: 4 }] });
        }}>添加灯光</button>
      </fieldset>
      <fieldset disabled={!object || object.locked || object.hidden} key={selected}>
        <legend>对象表面{object ? ` · ${object.name}` : ' · 请先选择对象'}</legend>
        {(object?.locked || object?.hidden) && <p>隐藏或锁定的对象不可编辑。</p>}
        <div className="blender-settings-grid">
          <NumberField label="金属度" value={surface.metallic} min={0} max={1} onChange={metallic => updateSurface({ metallic })} />
          <NumberField label="倒角" value={surface.bevel} min={0} max={1} onChange={bevel => updateSurface({ bevel })} />
          <NumberField label="表面清漆 / 水膜" value={surface.coatWeight??0} min={0} max={1} onChange={coatWeight=>updateSurface({coatWeight})}/>
          <NumberField label="清漆粗糙度" value={surface.coatRoughness??.03} min={.03} max={1} onChange={coatRoughness=>updateSurface({coatRoughness})}/>
          <NumberField label="方向性高光" value={surface.anisotropy??0} min={0} max={1} onChange={anisotropy=>updateSurface({anisotropy})}/>
          <NumberField label="次表面权重" value={surface.subsurface??0} min={0} max={.3} onChange={subsurface=>updateSurface({subsurface})}/>
          <NumberField label="自发光强度" value={surface.emission ?? 0} min={0} max={5} onChange={emission => updateSurface({ emission })} />
        </div>
        <label className="blender-settings-check"><input type="checkbox" checked={Boolean(surface.microstructure)} onChange={e=>updateSurface({microstructure:e.target.checked?{scale:250,height:.0002,roughnessVariation:.05}:undefined})}/>程序化微表面（非外部贴图）</label>
        {surface.microstructure&&<div className="blender-settings-grid">
          <NumberField label="微表面频率" value={surface.microstructure.scale} min={1} max={2000} onChange={scale=>updateSurface({microstructure:{...surface.microstructure!,scale}})}/>
          <NumberField label="微表面高度（场景单位）" value={surface.microstructure.height} min={0} max={.01} onChange={height=>updateSurface({microstructure:{...surface.microstructure!,height}})}/>
          <NumberField label="粗糙度局部变化" value={surface.microstructure.roughnessVariation} min={0} max={.3} onChange={roughnessVariation=>updateSurface({microstructure:{...surface.microstructure!,roughnessVariation}})}/>
        </div>}
        <small>微表面与清漆只改变材质，不生成缝线、毛发或真实水滴；方向性高光仍取决于网格方向。</small>
        <label className="blender-settings-check"><input type="checkbox" checked={surface.smooth} onChange={e => updateSurface({ smooth: e.target.checked })} />平滑着色</label>
      </fieldset>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </details>;
}
