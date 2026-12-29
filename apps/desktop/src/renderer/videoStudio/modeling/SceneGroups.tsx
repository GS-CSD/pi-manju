import { useState } from 'react';
import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { canManipulateSceneObject } from './sceneObjects';

type Plan = WebModelingPlan;
type Objects = Plan['objects'];
type Props = {objects:Objects; selected:number; disabled:boolean; motions?:Plan['objectMotions']; events?:Plan['events']; onApply(objects:Objects):void};

// A group is a rigid assembly, not a topic, a template, or a forced grounding operation.
export function changeSceneGroup(objects:Objects, members:number[], group:string|undefined, motions?:Plan['objectMotions'], events?:Plan['events']) {
  const indices = [...new Set(members)].sort((a,b)=>a-b);
  if (!indices.length || indices.some(i=>!Number.isInteger(i)||!objects[i])) throw Error('请先选择物体');
  if (group && (!/^[\w-]{1,60}$/.test(group) || objects.some((o,i)=>o.bodyGroup===group&&!indices.includes(i)))) throw Error('组合标记无效或已被占用');
  const types = new Set(indices.map(i=>objects[i].bodyType??'dynamic'));
  if (group && types.size!==1) throw Error('固定与动态物体不能合为同一刚体，请先明确物理类型');
  for (const i of indices) {
    const object=objects[i];
    if (!canManipulateSceneObject(object)) throw Error('不能更改隐藏或锁定部件的组合');
    const old=object.bodyGroup;
    if (old && (motions?.some(m=>m.bodyGroup===old)||events?.some(e=>e.objectGroup===old))) throw Error('组合已有运动轨迹或冲量，保留原组以免改变动作');
    if (old && objects.some((o,j)=>o.bodyGroup===old&&!indices.includes(j))) throw Error('请包含原组合的全部部件，不能隐式拆分');
  }
  if (indices.every(i=>objects[i].bodyGroup===group)) return objects;
  return objects.map((o,i)=>{
    if (!indices.includes(i)) return o;
    const next={...o};
    if (group) next.bodyGroup=group; else delete next.bodyGroup;
    return next;
  });
}

export function SceneGroups(props:Props) {
  const scope=props.objects.map((o,i)=>`${i}:${o.name}:${o.bodyGroup??''}:${o.locked??false}:${o.hidden??false}`).join('|');
  return <details className="scene-precision scene-free-group"><summary>自由组合</summary>
    <GroupFields key={scope} {...props}/>
  </details>;
}
function GroupFields({objects,selected,disabled,motions,events,onApply}:Props) {
  const [members,setMembers]=useState<number[]>([]);
  const [error,setError]=useState('');
  const current=objects[selected]?.bodyGroup;
  function toggle(index:number,checked:boolean) {
    const group=objects[index].bodyGroup;
    const related=objects.flatMap((o,i)=>i===index||(group&&o.bodyGroup===group)?[i]:[]);
    setMembers(before=>checked?[...new Set([...before,...related])]:before.filter(i=>!related.includes(i)));
    setError('');
  }
  function apply(remove=false) {
    if (disabled) return;
    try {
      const indices=remove?objects.flatMap((o,i)=>o.bodyGroup===current?[i]:[]):members;
      if (!remove&&indices.length<2) throw Error('至少选择两个部件');
      const next=changeSceneGroup(objects,indices,remove?undefined:`group_${crypto.randomUUID()}`,motions,events);
      if(next!==objects) onApply(next);
      setError('');setMembers([]);
    } catch(e) {setError((e as Error).message);}
  }
  return <fieldset disabled={disabled}>
    <small>自由搭建，不限题材。选择已有基础物体组成刚体，不改变位置、材质或悬浮高度。落地和对齐仅在主动点击时应用。</small>
    <div className="scene-free-members" role="group" aria-label="自由组合部件">
      {objects.map((o,i)=><label key={i}><input type="checkbox" aria-label={`组合部件 ${i+1} ${o.name}`} checked={members.includes(i)}
        disabled={!canManipulateSceneObject(o)} onChange={e=>toggle(i,e.target.checked)}/><span>{o.name}{o.bodyGroup?' · 整组':''}</span></label>)}
    </div>
    <div className="scene-precision-row"><button type="button" disabled={members.length<2} onClick={()=>apply()}>组成自由组合</button>
      {current&&<button type="button" onClick={()=>apply(true)}>解除选中组合</button>}</div>
    <small>组合后在「精确工具」选择整组，或开启「整组移动」。组合不是关节或骨骼。</small>
    {error&&<small role="alert">{error}</small>}
  </fieldset>;
}
