import React from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {webModelingPlanSchema,type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {ScenePlanEditor} from '../videoStudio/modeling/ScenePlanEditor';
import {createRainNightExample,RAIN_NIGHT_BRIEF} from '../videoStudio/modeling/rainNightExample';
const probe=vi.hoisted(()=>({props:undefined as any}));
vi.mock('../videoStudio/modeling/BlenderProductionPanel',()=>({BlenderProductionPanel:(props:any)=>{probe.props=props;return <button disabled={props.disabled} onClick={()=>props.onRestore(createRainNightExample())}>restore trusted</button>}}));
afterEach(()=>{cleanup();vi.restoreAllMocks()});
const plan=webModelingPlanSchema.parse({version:1,objects:[{shape:'cube',name:'original'}],blender:{engine:'eevee',quality:'preview',device:'cpu',worldStrength:2,ground:true,lights:[]}});
const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
function open(value:WebModelingPlan=plan){const save=vi.fn(),node={id:'n',params:{modelingPlan:value}} as any;const props={node,projectId:'p',revision:'r1',engine:'blender' as const,bridge:{} as any,disabled:false,onSave:save};return{save,props,...render(<ScenePlanEditor {...props}/>)};}
it('settings are draft history, production sees only saved plan; discard and source changes preserve settings',()=>{
 const {save,props,rerender}=open();
 expect(probe.props.plan.blender.worldStrength).toBe(2);expect(probe.props.baseRevision).toBe('r1');
 fireEvent.change(screen.getByLabelText('世界亮度'),{target:{value:'3'}});
 expect(probe.props.disabled).toBe(true);expect(probe.props.plan.blender.worldStrength).toBe(2);
 click('撤销场景');expect((screen.getByLabelText('世界亮度') as HTMLInputElement).value).toBe('2');
 click('重做场景');click('保存场景计划（不执行）');expect(save.mock.calls[0][0].blender.worldStrength).toBe(3);
 const saved=save.mock.calls[0][0];rerender(<ScenePlanEditor {...props} node={{...props.node,params:{modelingPlan:saved}}} revision="r2"/>);
 expect(probe.props.plan.blender.worldStrength).toBe(3);
 fireEvent.change(screen.getByLabelText('世界亮度'),{target:{value:'4'}});click('放弃未保存调整');
 expect((screen.getByLabelText('世界亮度') as HTMLInputElement).value).toBe('3');
});
it('restores trusted plan as one undoable draft, retains mesh, brief, motion and Blender settings on save',()=>{
 const {save}=open();click('restore trusted');expect(save).not.toHaveBeenCalled();expect(probe.props.disabled).toBe(true);
 click('撤销场景');expect(screen.getAllByDisplayValue('original').length).toBeGreaterThan(0);expect((screen.getByRole('button',{name:'撤销场景'}) as HTMLButtonElement).disabled).toBe(true);
 click('重做场景');click('保存场景计划（不执行）');const saved=save.mock.calls[0][0] as WebModelingPlan,example=createRainNightExample();
 expect(saved.objects).toEqual(example.objects);expect(saved.blender).toEqual(example.blender);expect(saved.objectMotions).toEqual(example.objectMotions);expect(saved.title).toBe(example.title);expect(screen.getByText(RAIN_NIGHT_BRIEF)).toBeTruthy();
 expect(screen.queryByRole('button',{name:'导出场景MP4到画布'})).toBeNull();
});
it('requires confirmation before replacing a nonempty scene, and blocks production for pending groups/review',()=>{
 const {save,props,rerender}=open();const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 click('载入雨夜末班车示例（辅助建模）');expect(confirm).toHaveBeenCalledOnce();expect(save).not.toHaveBeenCalled();expect(probe.props.disabled).toBe(false);
 fireEvent.change(screen.getByLabelText('复合刚体分组'),{target:{value:'new_group'}});expect(probe.props.disabled).toBe(true);
 fireEvent.keyDown(screen.getByLabelText('复合刚体分组'),{key:'Escape'});expect(probe.props.disabled).toBe(false);
 rerender(<ScenePlanEditor {...props} reviewActive/>);expect(probe.props.disabled).toBe(true);
});
