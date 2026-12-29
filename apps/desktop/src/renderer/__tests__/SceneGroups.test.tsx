import React from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {webModelingPlanSchema,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {Mesh} from 'three';
import {ScenePlanEditor} from '../videoStudio/modeling/ScenePlanEditor';
import {changeSceneGroup} from '../videoStudio/modeling/SceneGroups';
import {finishTransform} from '../videoStudio/modeling/SceneGizmo';
import {applyPrecision} from '../videoStudio/modeling/scenePrecision';
afterEach(cleanup);
const original=()=>webModelingPlanSchema.parse({version:1,title:'悬空的折叠星门',objects:[
 {name:'轨道',shape:'torus',location:[0,0,3],scale:[.7,.7,.3],bodyType:'fixed',color:'#257b99'},
 {name:'逆向核心',shape:'cone',location:[0,0,3],scale:[.2,.2,.4],bodyType:'fixed',color:'#df5044'},
 {name:'独立卫星',shape:'sphere',location:[1.5,0,3.5],scale:[.15,.15,.15],bodyType:'fixed'}
]});
it('freely groups arbitrary elevated objects without grounding or changing appearances',()=>{
 const plan=original(),objects=changeSceneGroup(plan.objects,[0,1],'stargate');
 expect(objects.map(({bodyGroup,...o})=>o)).toEqual(plan.objects);
 expect(objects[2]).toBe(plan.objects[2]);
 const saved=webModelingPlanSchema.parse({...plan,objects});
 expect(saved.objects[0].location[2]).toBe(3);
 expect(changeSceneGroup(objects,[0,1],undefined)).toEqual(plan.objects);
});
it('refuses implicit splitting, mixed physics, locked members and existing motion/impulses',()=>{
 const {objects}=original();const grouped=changeSceneGroup(objects,[0,1],'g');
 expect(()=>changeSceneGroup(grouped,[0],'new')).toThrow('全部部件');
 expect(()=>changeSceneGroup([{...objects[0],locked:true},...objects.slice(1)],[0,1],'g')).toThrow('锁定');
 expect(()=>changeSceneGroup([{...objects[0],bodyType:'dynamic'},...objects.slice(1)],[0,1],'g')).toThrow('物理类型');
 expect(()=>changeSceneGroup(grouped,[0,1],undefined,[],[{type:'impulse',time:0,objectGroup:'g',vector:[1,0,0]}])).toThrow('冲量');
 expect(()=>changeSceneGroup(grouped,[0,1],undefined,[{bodyGroup:'g',easing:'linear',keyframes:[{at:0,location:[0,0,3]},{at:1,location:[0,0,4]}]}])).toThrow('轨迹');
});
it('keeps untargeted transform fields exact, translates groups atomically and rejects out of bounds',()=>{
 const objects=changeSceneGroup(original().objects,[0,1],'g');
 const selection={objects,selected:1,group:true,motions:undefined};
 const mesh=new Mesh();mesh.position.fromArray([.75,0,3.125]);
 const next=finishTransform(selection,'translate',mesh);
 expect(next[0].location).toEqual([.75,0,3.125]);expect(next[1].location).toEqual([.75,0,3.125]);
 expect(next[0].scale).toBe(objects[0].scale);expect(next[0].rotation).toBe(objects[0].rotation);
 mesh.position.x=25;
 expect(()=>finishTransform(selection,'translate',mesh)).toThrow('位置');
 expect(objects[0].location).toEqual([0,0,3]);
 mesh.scale.set(1,1,-1);expect(()=>finishTransform({...selection,group:false},'scale',mesh)).toThrow('缩放');
 const material=applyPrecision(selection,{type:'material',preset:2});
 expect(material.slice(0,2).every(o=>o.color==='#df5044'&&o.roughness===.18)).toBe(true);
 expect(material[2]).toBe(objects[2]);
});
it('uses one undo step for free grouping and offsets, saves and reopens without grounding',()=>{
 const plan=original(),save=vi.fn();
 const node={id:'free',params:{modelingPlan:plan}} as unknown as StudioNode;
 const view=render(<ScenePlanEditor node={node} projectId="isolated" disabled={false} onSave={save}/>);
 fireEvent.click(screen.getByLabelText('组合部件 1 轨道'));
 fireEvent.click(screen.getByLabelText('组合部件 2 逆向核心'));
 fireEvent.click(screen.getByText('组成自由组合'));
 fireEvent.click(screen.getByText('精确工具'));
 fireEvent.change(screen.getByLabelText('操作范围'),{target:{value:'group'}});
 fireEvent.change(screen.getByLabelText('偏移 X'),{target:{value:'.5'}});
 fireEvent.click(screen.getByText('应用偏移'));
 expect((screen.getByLabelText('location X')as HTMLInputElement).value).toBe('0.5');
 fireEvent.click(screen.getByText('撤销场景'));
 expect((screen.getByLabelText('location X')as HTMLInputElement).value).toBe('0');
 fireEvent.click(screen.getByText('重做场景'));
 fireEvent.click(screen.getByText('保存场景计划（不执行）'));
 expect(save).toHaveBeenCalledOnce();const saved=save.mock.calls[0][0];
 expect(saved.objects[0].bodyGroup).toBe(saved.objects[1].bodyGroup);
 expect(saved.objects.map((o:any)=>o.location)).toEqual([[.5,0,3],[.5,0,3],[1.5,0,3.5]]);
 view.unmount();render(<ScenePlanEditor node={{...node,params:{modelingPlan:saved}}} disabled={false} onSave={save}/>);
 expect((screen.getByLabelText('location Z')as HTMLInputElement).value).toBe('3');
 expect((screen.getByText('撤销场景')as HTMLButtonElement).disabled).toBe(true);
});
