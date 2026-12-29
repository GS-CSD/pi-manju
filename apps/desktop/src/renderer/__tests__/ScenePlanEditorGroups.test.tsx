import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { webModelingPlanSchema, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { ScenePlanEditor } from '../videoStudio/modeling/ScenePlanEditor';

// Exact object/motion values from Astra b33 anim.json; kept local so tests do not depend on evidence directories.
const anim = webModelingPlanSchema.parse({version:1, objects:[
  {shape:'cube',name:'机身',bodyGroup:'sky',bodyType:'dynamic',location:[0,0,1],scale:[.25,.25,.25]},
  {shape:'cone',name:'导翼',bodyGroup:'sky',bodyType:'dynamic',location:[1,0,1],scale:[.18,.18,.5],rotation:[.45,0,0]},
],durationSeconds:2,objectMotions:[{bodyGroup:'sky',keyframes:[
  {at:0,location:[0,0,1],rotation:[0,0,0]}, {at:1,location:[0,0,1],rotation:[0,0,Math.PI/2]},
]}]});
const impulse = webModelingPlanSchema.parse({...anim,objectMotions:undefined,events:[{time:1,type:'impulse',objectGroup:'sky',vector:[1,0,0]}]});
afterEach(cleanup);
function open(plan:WebModelingPlan) {
  const save=vi.fn();
  const view=render(<ScenePlanEditor node={{id:'groups',params:{modelingPlan:plan}} as any} disabled={false} onSave={save}/>);
  fireEvent.change(screen.getByLabelText('选中场景物体'),{target:{value:'1'}});
  return {save,view};
}
function change(label:string,value:string) {const input=screen.getByLabelText(label);fireEvent.change(input,{target:{value}});if(label==='复合刚体分组')fireEvent.blur(input);}
function persist(save:ReturnType<typeof vi.fn>) {
  change('物体名称','导翼 已编辑');
  fireEvent.click(screen.getByText('保存场景计划（不执行）'));
  expect(save).toHaveBeenCalledOnce();
  return save.mock.calls[0][0] as WebModelingPlan;
}
describe.each([['Astra anim.json',anim],['impulse',impulse]] as const)('%s legacy properties',(_name,plan)=>{
  it.each(['','renamed','other'])('refuses moving a member to %j without dirty history, but saves ordinary edits',value=>{
    const {save,view}=open(plan);
    change('复合刚体分组',value);
    expect((screen.getByLabelText('复合刚体分组') as HTMLInputElement).value).toBe('sky');
    expect((screen.getByText('撤销场景') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByRole('alert').some(alert=>/不能更改源组/.test(alert.textContent??''))).toBe(true);
    change('物体摩擦力','.8');
    const saved=persist(save);
    expect(saved.objects.map(o=>o.bodyGroup)).toEqual(['sky','sky']);
    expect(saved.objectMotions).toEqual(plan.objectMotions);expect(saved.events).toEqual(plan.events);
    expect(saved.objects[1].friction).toBe(.8);
    view.unmount();open(saved);
    expect((screen.getByLabelText('复合刚体分组') as HTMLInputElement).value).toBe('sky');
  });
  it('refuses changing the physical type of an action member',()=>{
    const {save}=open(plan);change('物体物理类型','fixed');
    expect((screen.getByLabelText('物体物理类型') as HTMLSelectElement).value).toBe('dynamic');
    const saved=persist(save);expect(saved.objects[1].bodyType).toBe('dynamic');
    expect(saved.objectMotions).toEqual(plan.objectMotions);expect(saved.events).toEqual(plan.events);
  });
  it('refuses adding an outsider to an action target',()=>{
    const outsider=webModelingPlanSchema.parse({...plan,objects:[...plan.objects,{shape:'sphere',name:'外来件',bodyGroup:'free'}]});
    const {save}=open(outsider);change('选中场景物体','2');change('复合刚体分组','sky');
    expect((screen.getByLabelText('复合刚体分组') as HTMLInputElement).value).toBe('free');
    const saved=persist(save);expect(saved.objects.map(o=>o.bodyGroup)).toEqual(['sky','sky','free']);
    expect(saved.objectMotions).toEqual(plan.objectMotions);expect(saved.events).toEqual(plan.events);
  });
  it('refuses deleting just one member of an action group',()=>{
    const {save}=open(plan);fireEvent.click(screen.getByText('删除选中物体'));
    expect(screen.getByRole('group',{name:'场景物体列表'}).children).toHaveLength(2);
    const saved=persist(save);expect(saved.objects).toHaveLength(2);
    expect(saved.objectMotions).toEqual(plan.objectMotions);expect(saved.events).toEqual(plan.events);
  });
});
it('does not clear motion groups while leaving orphan trajectories',()=>{
  const {save}=open(anim);fireEvent.click(screen.getByText('清空场景'));
  expect(screen.getByRole('group',{name:'场景物体列表'}).children).toHaveLength(2);
  expect(persist(save).objectMotions).toEqual(anim.objectMotions);
});
it('keeps arbitrary no-action legacy grouping, clearing, material edits and save/reopen available',()=>{
  const plan=webModelingPlanSchema.parse({...anim,objectMotions:undefined});
  const {save,view}=open(plan);
  for(const group of ['orbital_mailbox','','sky','new_group']) {
    change('复合刚体分组',group);
    expect((screen.getByLabelText('复合刚体分组') as HTMLInputElement).value).toBe(group);
  }
  change('物体物理类型','fixed');change('物体摩擦力','.9');
  fireEvent.change(screen.getByLabelText('颜色'),{target:{value:'#257b99'}});
  const saved=persist(save);expect(saved.objects[1]).toMatchObject({bodyGroup:'new_group',bodyType:'fixed',friction:.9,color:'#257b99'});
  view.unmount();open(saved);
  expect((screen.getByLabelText('复合刚体分组') as HTMLInputElement).value).toBe('new_group');
  expect((screen.getByLabelText('物体物理类型') as HTMLSelectElement).value).toBe('fixed');
});
