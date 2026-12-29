import React from 'react';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import type {StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {ScenePlanEditor} from '../videoStudio/modeling/ScenePlanEditor';

afterEach(cleanup);
const node={id:'m',params:{},status:'draft',outputAssetIds:[]} as unknown as StudioNode;
const click=(name:string)=>fireEvent.click(screen.getByText(name));
const add=()=>fireEvent.change(screen.getByLabelText('添加场景物体'),{target:{value:'cube'}});
const disabled=(name:string)=>(screen.getByText(name) as HTMLButtonElement).disabled;
const undo='撤销场景',redo='重做场景';
const press=(options:Record<string,unknown>={})=>fireEvent.keyDown(screen.getByLabelText('页面内场景编辑器'),{ctrlKey:true,key:'z',...options});

it('only travels through draft edits, protecting native inputs, shortcuts and save',()=>{
  const save=vi.fn(),review=vi.fn(),exportVideo=vi.fn();
  render(<ScenePlanEditor disabled={false} node={node} onSave={save} onVisualReview={review} onVideo={exportVideo}/>);
  add();
  for (const key of ['物体提示词','物体名称','场景输出画幅'])
    expect(fireEvent.keyDown(screen.getByLabelText(key),{ctrlKey:true,key:'z'})).toBe(true);
  for (const flags of [{repeat:true},{isComposing:true},{altKey:true}])expect(press(flags)).toBe(true);
  expect(press()).toBe(false);
  expect(screen.queryByLabelText('物体名称')).toBeNull();
  press({key:'y'});
  fireEvent.change(screen.getByLabelText('location X'),{target:{value:'3'}});
  click(undo);
  expect((screen.getByLabelText('location X') as HTMLInputElement).value).toBe('0');
  press({ctrlKey:false,metaKey:true,shiftKey:true});
  expect(save).not.toHaveBeenCalled();
  click('保存场景计划（不执行）');
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].objects[0].location[0]).toBe(3);
  expect(disabled(undo)).toBe(true);
  expect(press()).toBe(true);
  expect(review).not.toHaveBeenCalled();
  expect(exportVideo).not.toHaveBeenCalled();
});

it('clears the branch on edits and invalidates history on revisions, receipts and project changes',()=>{
  const save=vi.fn();
  const view=(projectId:string,revision:string,n=node,locked=false)=>
    <ScenePlanEditor projectId={projectId} revision={revision} node={n} onSave={save} disabled={locked}/>;
  const {rerender}=render(view('a','1'));
  add();click(undo);add();
  expect(disabled(redo)).toBe(true);
  rerender(view('a','2'));expect(disabled(undo)).toBe(true);
  add();click(undo);
  rerender(view('a','2',{...node,jobId:'receipt'}));expect(disabled(redo)).toBe(true);
  add();rerender(view('a','2',node,true));expect(press()).toBe(true);
  rerender(view('b','2'));expect(screen.queryByLabelText('物体名称')).toBeNull();
  add();click('放弃未保存调整');
  expect(disabled(undo)).toBe(true);
  add();rerender(view('b','2',{...node,params:{modelingPlan:{version:1,objects:[]}}}));
  expect(screen.queryByLabelText('物体名称')).toBeNull();
  expect(disabled(undo)).toBe(true);
  expect(save).not.toHaveBeenCalled();
});

it('bounds history at 30 and restores the selected object after deletion',()=>{
  render(<ScenePlanEditor disabled={false} node={node} onSave={vi.fn()}/>);
  add();click('删除选中物体');click(undo);
  const name=screen.getByLabelText('物体名称') as HTMLInputElement;
  for(let i=0;i<31;i++)fireEvent.change(name,{target:{value:'cube'+i}});
  for(let i=0;i<30;i++)click(undo);
  expect(name.value).toBe('cube0');
  expect(disabled(undo)).toBe(true);
});

// Blender capability detection can finish after a user has already edited.
it('keeps scene history when renderer discovery changes only the execution engine',()=>{
 const save=vi.fn();
 const {rerender}=render(<ScenePlanEditor node={node} disabled={false} onSave={save} engine="three"/>);
 add();expect(disabled(undo)).toBe(false);
 rerender(<ScenePlanEditor node={node} disabled={false} onSave={save} engine="blender"/>);
 expect(disabled(undo)).toBe(false);click(undo);expect(disabled(redo)).toBe(false);
 rerender(<ScenePlanEditor node={node} disabled={false} onSave={save} engine="three"/>);
 expect(disabled(redo)).toBe(false);click(redo);expect(screen.getByLabelText('物体名称')).toBeTruthy();
 expect(save).not.toHaveBeenCalled();
});
