import type { CameraEndpoint, SceneCameraMotion } from './sceneCameraMotion';

export function SceneCameraMotionPanel({ motion, endpoint, duration, progress, playing, disabled, objectOptions, onEnable, onEndpoint, onDuration, onEasing, onFollow, onAddWaypoint, onRemoveWaypoint, onWaypointTime }: {
  motion?: SceneCameraMotion; endpoint: CameraEndpoint; duration: number; progress: number; playing: boolean; disabled: boolean;
  objectOptions: { index: number; name: string }[];
  onEnable(enabled: boolean): void; onEndpoint(endpoint: CameraEndpoint): void; onDuration(seconds: number): void; onEasing(easing: SceneCameraMotion['easing']): void;
  onFollow(index: number | undefined): void;
  onAddWaypoint(): void; onRemoveWaypoint(index: number): void; onWaypointTime(index: number, seconds: number): void;
}) {
  return <fieldset className="web-scene-motion" disabled={disabled || playing}>
    <legend>镜头运动</legend>
    <label className="web-scene-motion-toggle"><input type="checkbox" aria-label="启用镜头运动" checked={Boolean(motion)} onChange={event => onEnable(event.target.checked)} />连续运镜</label>
    {motion && <>
      <div className="web-scene-camera-actions" role="group" aria-label="运镜端点">
        <button type="button" aria-pressed={endpoint === 'start'} onClick={() => onEndpoint('start')}>编辑起点</button>
        <button type="button" aria-pressed={endpoint === 'end'} onClick={() => onEndpoint('end')}>编辑终点</button>
      </div>
      <small>正在编辑{typeof endpoint === 'number' ? `中间帧 ${endpoint + 1}` : endpoint === 'start' ? '起点' : '终点'}。拖动视口或调整上方 FOV，然后保存场景。</small>
      <label>场景时长（秒）<input type="number" aria-label="运镜场景时长" min={1} max={8} step={1} value={duration} onChange={event => onDuration(Number(event.target.value))} /></label>
      <label>轨迹方式<select aria-label="运镜缓动" value={motion.easing} onChange={event => onEasing(event.target.value as SceneCameraMotion['easing'])}><option value="smooth">流畅曲线（推荐）</option><option value="linear">分段直线匀速</option></select></label>
      <label>跟随主体<select aria-label="运镜跟随主体" value={motion.follow?.objectIndex ?? ''} onChange={event => onFollow(event.target.value === '' ? undefined : Number(event.target.value))}><option value="">不跟随（按路径运动）</option>{objectOptions.map(item => <option key={item.index} value={item.index}>{item.name}</option>)}</select></label>
      <small>{motion.follow ? '镜头随主体连续移动，保留设定的景别与路径；可拖动视口微调构图。' : '流畅曲线会连续经过中间帧，只在整段运镜的起点和终点缓入缓出。'}</small>
      <div className="web-scene-motion-keyframes"><strong>中间关键帧 · {motion.waypoints?.length ?? 0} / 4</strong><button type="button" disabled={(motion.waypoints?.length ?? 0) >= 4} onClick={onAddWaypoint}>添加中间关键帧</button>
        {(motion.waypoints ?? []).map((point, index) => <div key={index} className="web-scene-keyframe-row">
          <button type="button" aria-label={`编辑中间帧 ${index + 1}`} aria-pressed={endpoint === index} onClick={() => onEndpoint(index)}>中间帧 {index + 1}</button>
          <label>到达（秒）<input aria-label={`中间帧 ${index + 1} 到达时间`} type="number" min={.01 * duration} max={.99 * duration} step={.01} value={Number((point.at * duration).toFixed(4))} onChange={event => onWaypointTime(index, Number(event.target.value))} /></label>
          <small>FOV {point.camera.fov ?? 40}°</small><button type="button" aria-label={`删除中间帧 ${index + 1}`} onClick={() => onRemoveWaypoint(index)}>删除</button>
        </div>)}
        {Boolean(motion.waypoints?.length) && <small>按到达时间递增排列；相邻关键帧的时间差就是该段时长。调整总时长会按比例缩放。</small>}
      </div>
      <progress aria-label="镜头预演进度" value={progress} max={duration} />
      <small>{Math.min(progress, duration).toFixed(1)} / {duration} 秒 · 保存后从顶部播放镜头预演。</small>
    </>}
  </fieldset>;
}
