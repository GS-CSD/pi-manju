import React from'react';import{describe,it,expect,vi}from'vitest';import{render,screen,fireEvent,cleanup}from'@testing-library/react';import{ScenePlanEditor,buildCharacterObjectPrompt,canPreviewScene,captureSceneScreenshot}from'../videoStudio/modeling/ScenePlanEditor';
const node:any={params:{},id:'m'};
describe('in-page scene plan editing',()=>{it('binds an object to a character card and designs a reusable prompt',()=>{const save=vi.fn();const card={id:'hero-main',label:'主角',description:'年轻探险家',visualAnchors:['红色围巾','短黑发']};expect(buildCharacterObjectPrompt({name:'主人公',shape:'sphere'} as any,card)).toContain('红色围巾');render(<ScenePlanEditor node={{...node,params:{modelingPlan:{version:1,objects:[{name:'主人公',shape:'sphere'}]}}}} characterCards={[card]} disabled={false} onSave={save}/>);fireEvent.change(screen.getByLabelText('绑定角色卡'),{target:{value:'hero-main'}});fireEvent.click(screen.getByRole('button',{name:'根据角色卡填充提示词'}));expect((screen.getByLabelText('物体提示词') as HTMLTextAreaElement).value).toContain('年轻探险家');fireEvent.click(screen.getByText('保存场景计划（不执行）'));expect(save).toHaveBeenCalledWith(expect.objectContaining({objects:[expect.objectContaining({characterCardId:'hero-main',prompt:expect.stringContaining('红色围巾')})]}));cleanup()});it('saves validated objects only on explicit save',()=>{const save=vi.fn();render(<ScenePlanEditor node={node} disabled={false} onSave={save}/>);fireEvent.change(screen.getByLabelText('添加场景物体'),{target:{value:'cube'}});expect(save).not.toHaveBeenCalled();fireEvent.change(screen.getByLabelText('location X'),{target:{value:'2'}});fireEvent.click(screen.getByText('保存场景计划（不执行）'));expect(save).toHaveBeenCalledWith(expect.objectContaining({version:1,objects:[expect.objectContaining({shape:'cube',location:[2,0,0]})]}));cleanup()});it('rejects out of range and disables edits under execution locks',()=>{ const save=vi.fn();const{rerender}=render(<ScenePlanEditor node={node} disabled={false} onSave={save}/>);fireEvent.change(screen.getByLabelText('添加场景物体'),{target:{value:'apple'}});fireEvent.change(screen.getByLabelText('scale X'),{target:{value:'-5'}});fireEvent.click(screen.getByText('保存场景计划（不执行）'));expect(save).not.toHaveBeenCalled();expect(screen.getByRole('alert').textContent).toContain('objects.0.scale.0');rerender(<ScenePlanEditor node={node} disabled={true} onSave={save}/>);expect((screen.getByLabelText('添加场景物体')as HTMLSelectElement).closest('fieldset')?.disabled).toBe(true);cleanup()})});
it('allows previewing a valid dirty draft once the viewport is ready',()=>{
 expect(canPreviewScene({disabled:false,recording:false,dirty:true,viewportReady:true,visibleObjectCount:9,parsed:true})).toBe(true);
 expect(canPreviewScene({disabled:false,recording:false,dirty:true,viewportReady:true,visibleObjectCount:0,parsed:true})).toBe(false);
});

it('renders the current WebGL frame and bounds the screenshot sent for visual review',()=>{
 const source=document.createElement('canvas');source.width=2560;source.height=1440;
 const renderScene=vi.fn(),drawImage=vi.fn();
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage} as unknown as CanvasRenderingContext2D);
 const qualities:number[]=[];
 vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockImplementation((_type,quality)=>{qualities.push(quality??0);return qualities.length<3?'data:image/jpeg;base64,'+'A'.repeat(410_000):'data:image/jpeg;base64,/9j/2Q=='});
 const renderer={domElement:source,render:renderScene};
 const result=captureSceneScreenshot(renderer,{},{});
 expect(renderScene).toHaveBeenCalledOnce();expect(drawImage).toHaveBeenCalledWith(source,0,0,1024,576);
 expect(result.length).toBeLessThan(400_000);expect(qualities).toEqual([.72,.62,.52]);
 vi.restoreAllMocks();
});

it('retains larger corridor dimensions and scene metadata when editing and saving',()=>{
 const save=vi.fn();render(<ScenePlanEditor node={{...node,params:{modelingPlan:{version:1,title:'楼梯与走廊',objects:[{name:'floor',shape:'cube',scale:[6,14,.2]}]}}}} disabled={false} onSave={save}/>);
 expect((screen.getByLabelText('scale Y') as HTMLInputElement).value).toBe('14');
 expect((screen.getByLabelText('scale Y') as HTMLInputElement).max).toBe('100');
 fireEvent.change(screen.getByLabelText('rotation Z'),{target:{value:'.1'}});
 fireEvent.click(screen.getByText('保存场景计划（不执行）'));
 expect(save).toHaveBeenCalledWith(expect.objectContaining({title:'楼梯与走廊',objects:[expect.objectContaining({scale:[6,14,.2]})]}));cleanup();
});

it('starts with no objects and exposes no apple-drop template, with playback and export disabled',()=>{
 const save=vi.fn();render(<ScenePlanEditor node={node} disabled={false} onSave={save}/>);
 expect(screen.getByText('从空白场景开始')).toBeTruthy();
 expect(screen.getByRole('group',{name:'场景物体列表'}).children).toHaveLength(0);
 expect(screen.queryByText('设置苹果落地场景计划（不导出）')).toBeNull();
 expect((screen.getByText('播放物理模拟')as HTMLButtonElement).disabled).toBe(true);
 expect((screen.getByText('导出场景MP4到画布')as HTMLButtonElement).disabled).toBe(true);
 expect(save).not.toHaveBeenCalled();cleanup();
});
it('saves deletion of the final object as an empty plan and stays empty after reopening',()=>{
 const save=vi.fn(),savedNode={...node,params:{modelingPlan:{version:1,objects:[{name:'Existing',shape:'cube'}]}}};
 const view=render(<ScenePlanEditor node={savedNode} disabled={false} onSave={save}/>);
 fireEvent.click(screen.getByText('删除选中物体'));
 fireEvent.click(screen.getByText('保存场景计划（不执行）'));
 expect(save).toHaveBeenCalledWith(expect.objectContaining({version:1,objects:[],background:'#20232b'}));
 view.unmount();render(<ScenePlanEditor node={{...node,params:{modelingPlan:save.mock.calls[0][0]}}} disabled={false} onSave={save}/>);
 expect(screen.getByRole('group',{name:'场景物体列表'}).children).toHaveLength(0);
 expect(screen.getByText('从空白场景开始')).toBeTruthy();cleanup();
});
it('clears a saved scene only on request, removes orphan impulses, and can discard changes',()=>{
 const save=vi.fn(),savedNode={...node,params:{modelingPlan:{version:1,objects:[{name:'已有苹果',shape:'apple',bodyGroup:'fruit'}],events:[{time:1,type:'impulse',objectGroup:'fruit',vector:[1,0,0]}]}}};
 render(<ScenePlanEditor node={savedNode} disabled={false} onSave={save}/>);
 expect(screen.getByRole('group',{name:'场景物体列表'}).textContent).toContain('已有苹果');expect(save).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('清空场景'));expect(save).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText('放弃未保存调整'));
 expect(screen.getByRole('group',{name:'场景物体列表'}).textContent).toContain('已有苹果');
 fireEvent.click(screen.getByText('清空场景'));fireEvent.click(screen.getByText('保存场景计划（不执行）'));
 expect(save).toHaveBeenCalledWith(expect.objectContaining({objects:[],events:[]}));cleanup();
});
