import { SCENE_CAMERA_LIMIT, type SceneCameraRig } from './sceneCameras';

export function SceneCameraPanel({ rig, disabled, onSelect, onAdd, onRemove, onRename, onFov, onPreset }: {
  rig: SceneCameraRig; disabled: boolean;
  onSelect(id: string): void; onAdd(): void; onRemove(): void; onRename(name: string): void; onFov(fov: number): void;
  onPreset(preset: 'front' | 'side' | 'top' | 'perspective'): void;
}) {
  const active = rig.cameras.find(item => item.id === rig.activeCameraId);
  return <fieldset className="web-scene-cameras" disabled={disabled}>
    <legend>机位与构图</legend>
    <label>当前机位<select aria-label="当前场景机位" value={rig.activeCameraId ?? ''} onChange={event => onSelect(event.target.value)}>
      {!active && <option value="">自由视角</option>}
      {rig.cameras.map(item => <option key={item.id} value={item.id}>{item.name || '未命名机位'}</option>)}
    </select></label>
    <div className="web-scene-camera-actions"><button type="button" disabled={disabled || rig.cameras.length >= SCENE_CAMERA_LIMIT} onClick={onAdd}>＋ 新增机位</button>
      <button type="button" disabled={disabled || !active} onClick={onRemove}>移除机位</button></div>
    {active && <label>机位名称<input aria-label="机位名称" value={active.name} maxLength={60} onChange={event => onRename(event.target.value)} /></label>}
    <label>视角 FOV · {rig.camera.fov ?? 40}°<input aria-label="机位视角 FOV" type="range" min={15} max={100} step={1} value={rig.camera.fov ?? 40} onChange={event => onFov(Number(event.target.value))} /></label>
    <div className="web-scene-camera-presets" role="group" aria-label="快速构图">
      {([['front', '正面'], ['side', '侧面'], ['top', '俯视'], ['perspective', '透视']] as const).map(([id, label]) => <button type="button" key={id} onClick={() => onPreset(id)}>{label}</button>)}
    </div>
    <small>{rig.cameras.length} / {SCENE_CAMERA_LIMIT} 个机位 · 调整后保存场景，MP4 使用当前机位。</small>
  </fieldset>;
}
