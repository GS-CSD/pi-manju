import type { Mesh, GridHelper } from 'three';
import type { TransformControls } from 'three/addons/controls/TransformControls.js';
import { Move, Rotate3D, Scaling, Magnet, Eye } from 'lucide-react';
import { WEB_SCENE_MAX_SCALE, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { applyPrecision, precisionTargets, type PrecisionSelection } from './scenePrecision';

type Objects = WebModelingPlan['objects'];
type Mode = 'translate' | 'rotate' | 'scale';
export type GizmoSettings = { mode: Mode; snap: boolean; clean: boolean; group: boolean; step: number };
const modes = [['translate', '移动', Move], ['rotate', '旋转', Rotate3D], ['scale', '缩放', Scaling]] as const;

export function SceneGizmoTools({tools, onChange, disabled, grouped}: {
  tools: GizmoSettings; onChange(value: GizmoSettings): void; disabled: boolean; grouped: boolean;
}) {
  const change = (patch: Partial<GizmoSettings>) => onChange({...tools, clean:false, ...patch});
  return <fieldset className="scene-gizmo-bar" aria-label="视口工具" disabled={disabled}>
    {modes.map(([mode,label,Icon]) => <button key={mode} type="button" aria-pressed={tools.mode === mode && !tools.clean}
      onClick={() => change({mode})}><Icon size={14} aria-hidden="true"/>{label}</button>)}
    {grouped && tools.mode === 'translate' && <button type="button" aria-pressed={tools.group}
      title="用组内首件作为移动原点" onClick={() => change({group:!tools.group})}>整组移动</button>}
    <button type="button" aria-pressed={tools.snap} onClick={() => change({snap:!tools.snap})}>
      <Magnet size={14} aria-hidden="true"/>{tools.mode === 'rotate' ? '吸附 15°' : '吸附'}</button>
    {tools.mode !== 'rotate' && <select aria-label="拖动吸附步长" value={tools.step} onChange={e => change({step:Number(e.target.value),snap:true})}>
      {[.01,.05,.1,.25,.5,1].map(n=><option key={n}>{n}</option>)}
    </select>}
    <button type="button" aria-pressed={tools.clean} title="只看实际材质，不显示网格和控制轴" onClick={() => change({clean:!tools.clean})}>
      <Eye size={14} aria-hidden="true"/>净览</button>
  </fieldset>;
}

// Never quantize untouched axes or other fields when a single handle moves.
export function finishTransform(selection: PrecisionSelection, mode: Mode, mesh: Mesh, axis='XYZ') {
  const {objects, selected} = selection;
  const {targets,problem} = precisionTargets(selection);
  if (problem) throw Error(problem);
  const index = targets[0], source = objects[index];
  if (mode === 'translate') {
    const delta = source.location.map((v,i)=>axis.includes('XYZ'[i]) ? mesh.position.getComponent(i)-v : 0) as Objects[number]['location'];
    return applyPrecision(selection,{type:'offset',delta});
  }
  const field = mode === 'scale' ? 'scale' : 'rotation';
  const values = mode === 'scale' ? mesh.scale.toArray() : [mesh.rotation.x,mesh.rotation.y,mesh.rotation.z];
  if (values.some(v => !Number.isFinite(v) || (mode === 'scale' ? v < .01 || v > WEB_SCENE_MAX_SCALE : Math.abs(v)>20))) {
    throw Error(mode === 'scale' ? `缩放须在 0.01 到 ${WEB_SCENE_MAX_SCALE} 之间` : '旋转超出允许范围');
  }
  if (values.every((v,i)=>Math.abs(v-objects[selected][field][i])<1e-12)) return objects;
  return objects.map((o,i)=>i===selected ? {...o,[field]:values} : o);
}

export function createSceneGizmo({transform, controls, meshes, objects, selected, grid, toolsRef, motions, blocked, update, setError}: {
  transform: TransformControls; controls:{enabled:boolean}; meshes: Mesh[]; objects: Objects; selected:number; grid:GridHelper;
  toolsRef:{current:GizmoSettings}; motions:WebModelingPlan['objectMotions']; blocked():boolean; update(objects:Objects):void; setError(value:string):void;
}) {
  let settings: GizmoSettings | undefined;
  let selection: PrecisionSelection;
  let targets: number[] = [], allowed=false;
  let active=false, activeAxis='XYZ';
  function restore() {
    for (const i of targets) {
      meshes[i].position.fromArray(objects[i].location);
      meshes[i].rotation.set(...objects[i].rotation);
      meshes[i].scale.fromArray(objects[i].scale);
    }
  }
  function sync(hide:boolean) {
    const next = toolsRef.current;
    if (settings !== next && !transform.dragging) {
      settings = next;
      selection = {objects, selected, motions, group:next.group && next.mode==='translate'};
      const state = precisionTargets(selection);
      targets = state.targets;
      allowed = !state.problem;
      transform.setMode(next.mode);
      transform.setTranslationSnap(next.snap ? next.step : null);
      transform.setRotationSnap(next.snap ? Math.PI/12 : null);
      transform.setScaleSnap(next.snap ? next.step : null);
      transform.setSize(.78);
      if (allowed) transform.attach(meshes[targets[0]]); else transform.detach();
    }
    grid.visible = !hide && !next.clean;
    transform.enabled = grid.visible && allowed && !blocked();
    transform.getHelper().visible = transform.enabled;
    if (!transform.enabled && !transform.dragging) transform.axis = null;
  }
  function begin() { activeAxis=transform.axis??'XYZ'; active = true; controls.enabled = false; }
  function move() {
    if (!active || !settings || settings.mode!=='translate') return;
    const origin=targets[0];
    // Rapier poses are float32. A reset must not turn their rounding noise into
    // edits to axes the user did not grab (including a companion on ±20).
    const delta=objects[origin].location.map((v,i)=>activeAxis.includes('XYZ'[i]) ? meshes[origin].position.getComponent(i)-v : 0);
    for (const i of targets) {
      meshes[i].position.fromArray(objects[i].location.map((v,axis)=>delta[axis]===0 ? v : v+delta[axis]));
    }
  }
  function end() {
    if (!active) return;
    active=false;
    controls.enabled=!blocked();
    if (blocked() || !settings || settings!==toolsRef.current) { restore(); return; }
    try {
      const result=finishTransform(selection,settings.mode,meshes[targets[0]],activeAxis);
      if (result!==objects) { update(result); setError(''); }
    } catch (error) { restore(); setError((error as Error).message); }
  }
  function cancel(event:Event) {
    if (!active) return;
    active=false;
    transform.pointerUp(null);
    controls.enabled=!blocked();
    restore();
    transform.axis=null;
    // TransformControls has no pointercancel listener of its own. Public
    // disconnect/connect also removes its per-gesture pointermove listener.
    transform.disconnect();
    if (element) {
      const id=(event as PointerEvent).pointerId;
      if (typeof id==='number' && element.hasPointerCapture?.(id)) element.releasePointerCapture(id);
      transform.connect(element);
    }
    // Do not stop propagation: OrbitControls tracks the same pointer even
    // while disabled, and needs the original cancel to clear it and emit end.
  }
  const element = transform.domElement;
  element?.addEventListener('pointercancel',cancel,true);
  transform.addEventListener('mouseDown',begin);
  transform.addEventListener('objectChange',move);
  transform.addEventListener('mouseUp',end);
  return {sync,dispose(){
    element?.removeEventListener('pointercancel',cancel,true);
    transform.removeEventListener('mouseDown',begin);
    transform.removeEventListener('objectChange',move);
    transform.removeEventListener('mouseUp',end);
  }};
}
