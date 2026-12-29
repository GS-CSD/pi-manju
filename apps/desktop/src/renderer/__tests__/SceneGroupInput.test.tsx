import React from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {webModelingPlanSchema,type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {ScenePlanEditor} from '../videoStudio/modeling/ScenePlanEditor';
afterEach(cleanup);
// Astra collision.json: sky is animated, skbox is unrelated and must never catch a mistyped prefix.
const plan=webModelingPlanSchema.parse({version:1,objects:[
 {shape:'cube',name:'机身',bodyGroup:'sky',bodyType:'dynamic',location:[0,0,1],scale:[.25,.25,.25]},
 {shape:'cone',name:'导翼',bodyGroup:'sky',bodyType:'dynamic',location:[1,0,1],scale:[.18,.18,.5],rotation:[.45,0,0]},
 {shape:'sphere',name:'第三件',bodyGroup:'mail',bodyType:'dynamic',location:[-1,0,1]},
 {shape:'cube',name:'wrong-group',bodyGroup:'skbox',location:[0,1,1]}
],durationSeconds:2,objectMotions:[{bodyGroup:'sky',keyframes:[{at:0,location:[0,0,1],rotation:[0,0,0]},{at:1,location:[0,0,1],rotation:[0,0,Math.PI/2]}]}]});
const button=(name:string)=>screen.getByRole('button',{name})as HTMLButtonElement;
const group=()=>screen.getByLabelText('复合刚体分组')as HTMLInputElement;
const change=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
function open(value=plan){const save=vi.fn();const view=render(<ScenePlanEditor node={{id:'collision',params:{modelingPlan:value}}as any} projectId="input-test" disabled={false} onSave={save}/>);change('选中场景物体','2');return{save,view};}
function type(value:string){fireEvent.focus(group());change('复合刚体分组','');for(const char of value)change('复合刚体分组',group().value+char);}
it('keeps typed prefixes local, saves exact skybox directly and never joins existing skbox',()=>{
 const {save}=open();type('skybox');expect(group().value).toBe('skybox');expect(button('撤销场景').disabled).toBe(true);
 fireEvent.click(button('保存场景计划（不执行）'));expect(save).toHaveBeenCalledOnce();const saved=save.mock.calls[0][0]as WebModelingPlan;
 expect(saved.objects.map(o=>o.bodyGroup)).toEqual(['sky','sky','skybox','skbox']);expect(saved.objectMotions).toEqual(plan.objectMotions);
});
it('commits a pasted final value once on blur, and undo/redo never expose intermediate group names',()=>{
 const {save}=open();change('复合刚体分组','skybox');fireEvent.blur(group());expect(button('撤销场景').disabled).toBe(false);
 fireEvent.click(button('撤销场景'));expect(group().value).toBe('mail');expect(button('撤销场景').disabled).toBe(true);
 fireEvent.click(button('重做场景'));expect(group().value).toBe('skybox');fireEvent.click(button('保存场景计划（不执行）'));
 expect(save.mock.calls[0][0].objects[2].bodyGroup).toBe('skybox');
});
it('commits the whole name on object switch and cancels an uncommitted name with Escape or discard',()=>{
 const {save}=open();type('skybox');change('选中场景物体','3');change('选中场景物体','2');expect(group().value).toBe('skybox');
 type('cancelled');fireEvent.keyDown(group(),{key:'Escape'});expect(group().value).toBe('skybox');
 fireEvent.click(button('撤销场景'));expect(group().value).toBe('mail');expect(button('撤销场景').disabled).toBe(true);
 type('discarded');fireEvent.click(button('放弃未保存调整'));expect(group().value).toBe('sky'); // discard restores initial selection
 change('选中场景物体','2');expect(group().value).toBe('mail');expect(save).not.toHaveBeenCalled();
});
it('rejects a final action target or invalid identifier atomically, preserves source and permits normal clear/rename',()=>{
 const {save}=open();for(const value of ['sky','bad group']){type(value);fireEvent.click(button('保存场景计划（不执行）'));expect(save).not.toHaveBeenCalled();expect(group().value).toBe('mail');expect(button('撤销场景').disabled).toBe(true);}
 change('复合刚体分组','');fireEvent.keyDown(group(),{key:'Enter'});expect(group().value).toBe('');
 change('复合刚体分组','free_name');fireEvent.keyDown(group(),{key:'Enter'});fireEvent.click(button('保存场景计划（不执行）'));expect(save.mock.calls[0][0].objects[2].bodyGroup).toBe('free_name');
});
it('does not apply an uncommitted input to a different project or version',()=>{
 const {save,view}=open();type('skybox');view.rerender(<ScenePlanEditor node={{id:'other',params:{modelingPlan:plan}}as any} projectId="other" disabled={false} onSave={save}/>);
 expect(group().value).toBe('mail');expect(button('保存场景计划（不执行）').disabled).toBe(true);expect(save).not.toHaveBeenCalled();
});
