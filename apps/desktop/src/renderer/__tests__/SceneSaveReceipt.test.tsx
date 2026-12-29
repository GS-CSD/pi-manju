import React,{useState} from 'react';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';import '@testing-library/jest-dom/vitest';
import {webModelingPlanSchema,sceneReviewPlanKey,type StudioNode,type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {ScenePlanEditor} from '../videoStudio/modeling/ScenePlanEditor';
afterEach(cleanup);
const original=webModelingPlanSchema.parse({version:1,objects:[{name:'base',shape:'sphere'}]});
const node=(plan=original)=>({id:'n',params:{modelingPlan:plan},status:'draft',outputAssetIds:[]}) as unknown as StudioNode;
const btn=(name:string)=>screen.getByRole('button',{name});
const add=()=>fireEvent.change(screen.getByLabelText('添加场景物体'),{target:{value:'cube'}});
const save=()=>fireEvent.click(btn('保存场景计划（不执行）'));
it('keeps dirty draft and history when explicit database persistence fails',async()=>{
 const persist=vi.fn(async()=>{throw Error('PROJECT_CONFLICT')});
 render(<ScenePlanEditor node={node()} projectId="p" revision="r1" disabled={false} persistScene={persist} onSave={vi.fn()}/>);add();save();
 await screen.findByText(/场景保存冲突/);expect(screen.getByText(/2 个对象.*未保存/)).toBeTruthy();expect(btn('撤销场景')).toBeEnabled();
 fireEvent.click(btn('撤销场景'));expect(btn('重做场景')).toBeEnabled();fireEvent.click(btn('重做场景'));expect(screen.getByLabelText('选中场景物体')).toHaveValue('1');
});
it('does not clear edits or undo/redo after a matching earlier snapshot is saved',async()=>{
 let release!:()=>void;const captured:WebModelingPlan[]=[];
 function Harness(){const [plan,setPlan]=useState(original),[rev,setRev]=useState('r1'),[request,setRequest]=useState<string>();return <ScenePlanEditor node={node(plan)} projectId="p" revision={rev} savedSceneRevision={rev==='r1'?undefined:rev} savedScenePlanKey={sceneReviewPlanKey(plan)} savedSceneRequestId={request} disabled={false} onSave={vi.fn()} persistScene={async (value,id)=>{captured.push(value);await new Promise<void>(r=>{release=r});setRequest(id);setPlan(value);setRev('r'+(captured.length+1))}}/>}
 render(<Harness/>);add();save();expect(screen.getByText(/正在保存/)).toBeTruthy();expect(btn('保存场景计划（不执行）')).toBeDisabled();add();
 await act(async()=>{release()});await screen.findByText(/后续调整仍未保存/);expect(screen.getByText(/3 个对象.*未保存/)).toBeTruthy();expect(btn('撤销场景')).toBeEnabled();
 fireEvent.click(btn('撤销场景'));expect(btn('重做场景')).toBeEnabled();fireEvent.click(btn('重做场景'));save();await act(async()=>{release()});
 await screen.findByText('场景已确认写入项目数据库。');expect(screen.getByText(/3 个对象.*已保存/)).toBeTruthy();expect(btn('撤销场景')).toBeDisabled();expect(captured.map(p=>p.objects.length)).toEqual([2,3]);
});
it('preserves a new mounted editor draft when an earlier mounted editor save is acknowledged',async()=>{
 let release!:()=>void;
 function Harness(){const [plan,setPlan]=useState(original),[rev,setRev]=useState('r1'),[key,setKey]=useState(0),[request,setRequest]=useState<string>();return <><button onClick={()=>setKey(k=>k+1)}>reopen</button><ScenePlanEditor key={key} node={node(plan)} projectId="p" revision={rev} savedSceneRevision={rev==='r1'?undefined:rev} savedScenePlanKey={sceneReviewPlanKey(plan)} savedSceneRequestId={request} disabled={false} onSave={vi.fn()} persistScene={async (value,id)=>{await new Promise<void>(r=>{release=r});setRequest(id);setPlan(value);setRev('r2')}}/></>}
 render(<Harness/>);add();save();fireEvent.click(btn('reopen'));add();fireEvent.change(screen.getByLabelText('物体名称'),{target:{value:'later-editor'}});
 await act(async()=>{release()});expect(screen.getByLabelText('物体名称')).toHaveValue('later-editor');expect(screen.getByText(/2 个对象.*未保存/)).toBeTruthy();expect(btn('撤销场景')).toBeEnabled();
});

it('retains pending group text while an earlier scene save is acknowledged',async()=>{
 let release!:()=>void;
 function Harness(){const [plan,setPlan]=useState(original),[rev,setRev]=useState('r1'),[request,setRequest]=useState<string>();return <ScenePlanEditor node={node(plan)} projectId="p" revision={rev} savedSceneRevision={rev==='r1'?undefined:rev} savedScenePlanKey={sceneReviewPlanKey(plan)} savedSceneRequestId={request} disabled={false} onSave={vi.fn()} persistScene={async (value,id)=>{await new Promise<void>(r=>{release=r});setRequest(id);setPlan(value);setRev('r2')}}/>}
 render(<Harness/>);add();save();fireEvent.change(screen.getByLabelText('复合刚体分组'),{target:{value:'later_group'}});await act(async()=>{release()});expect(screen.getByLabelText('复合刚体分组')).toHaveValue('later_group');expect(screen.getByText(/组合名待确认/)).toBeTruthy();
});


it('adopts a previous mount acknowledgement when the new editor has no local changes',async()=>{
 let release!:()=>void;const captured:WebModelingPlan[]=[];
 function Harness(){const [plan,setPlan]=useState(original),[rev,setRev]=useState('r1'),[key,setKey]=useState(0),[request,setRequest]=useState<string>();return <><button onClick={()=>setKey(k=>k+1)}>reopen</button><ScenePlanEditor key={key} node={node(plan)} projectId="p" revision={rev} savedSceneRevision={rev==='r1'?undefined:rev} savedScenePlanKey={sceneReviewPlanKey(plan)} savedSceneRequestId={request} disabled={false} onSave={vi.fn()} persistScene={async (value,id)=>{captured.push(value);await new Promise<void>(r=>{release=r});setRequest(id);setPlan(value);setRev('r'+(captured.length+1))}}/></>}
 render(<Harness/>);add();save();fireEvent.click(btn('reopen'));await act(async()=>{release()});
 expect(screen.getByText(/2 个对象.*已保存/)).toBeTruthy();add();save();await act(async()=>{release()});
 expect(captured.map(p=>p.objects.length)).toEqual([2,3]);expect(screen.getByText(/3 个对象.*已保存/)).toBeTruthy();
});
it('blocks stale local saves after another mount acknowledgement without clearing undo or redo',async()=>{
 let release!:()=>void;const captured:WebModelingPlan[]=[];
 function Harness(){const [plan,setPlan]=useState(original),[rev,setRev]=useState('r1'),[key,setKey]=useState(0),[request,setRequest]=useState<string>();return <><button onClick={()=>setKey(k=>k+1)}>reopen</button><button onClick={()=>setRev('r-later')}>advance revision</button><ScenePlanEditor key={key} node={node(plan)} projectId="p" revision={rev} savedSceneRevision={rev==='r1'?undefined:rev} savedScenePlanKey={sceneReviewPlanKey(plan)} savedSceneRequestId={request} disabled={false} onSave={vi.fn()} persistScene={async (value,id)=>{captured.push(value);await new Promise<void>(r=>{release=r});setRequest(id);setPlan(value);setRev('r'+(captured.length+1))}}/></>}
 render(<Harness/>);add();save();fireEvent.click(btn('reopen'));add();fireEvent.change(screen.getByLabelText('物体名称'),{target:{value:'local-B'}});await act(async()=>{release()});
 expect(screen.getByLabelText('物体名称')).toHaveValue('local-B');expect(btn('撤销场景')).toBeEnabled();expect(screen.getByText(/其他页面的场景已确认落库/)).toBeTruthy();
 fireEvent.click(btn('advance revision'));expect(screen.getByText(/其他页面的场景已确认落库/)).toBeTruthy();save();expect(captured).toHaveLength(1);fireEvent.click(btn('撤销场景'));expect(btn('重做场景')).toBeEnabled();fireEvent.click(btn('重做场景'));expect(screen.getByLabelText('物体名称')).toHaveValue('local-B');
 fireEvent.click(btn('放弃未保存调整'));expect(screen.getByText(/2 个对象.*已保存/)).toBeTruthy();add();save();await act(async()=>{release()});expect(captured.map(p=>p.objects.length)).toEqual([2,3]);
});
it.each([[],original.objects].map(objects=>({objects})))('undoes back to the saved editor defaults without losing redo (%j)',({objects})=>{
 const plan=webModelingPlanSchema.parse({version:1,objects});render(<ScenePlanEditor node={node(plan)} projectId="p" revision="r1" disabled={false} onSave={vi.fn()}/>);
 add();fireEvent.click(btn('撤销场景'));expect(screen.getByText(new RegExp(objects.length+' 个对象.*已保存'))).toBeTruthy();expect(btn('保存场景计划（不执行）')).toBeDisabled();expect(btn('重做场景')).toBeEnabled();
 fireEvent.click(btn('重做场景'));expect(screen.getByText(/未保存/,{selector:'.web-scene-state'})).toBeTruthy();
});
it('clears a previous success notice on the next actual edit',async()=>{
 render(<ScenePlanEditor node={node()} projectId="p" revision="r1" disabled={false} persistScene={async()=>{}} onSave={vi.fn()}/>);add();save();await screen.findByText('场景已确认写入项目数据库。');add();expect(screen.queryByText('场景已确认写入项目数据库。')).toBeNull();
});

it.each(['redo','group'])('preserves a new mount %s-only draft across another owner acknowledgement',async mode=>{
 let release!:()=>void;const captured:WebModelingPlan[]=[];
 function Harness(){const [plan,setPlan]=useState(original),[rev,setRev]=useState('r1'),[key,setKey]=useState(0),[request,setRequest]=useState<string>();return <><button onClick={()=>setKey(k=>k+1)}>reopen</button><ScenePlanEditor key={key} node={node(plan)} projectId="p" revision={rev} savedSceneRevision={rev==='r1'?undefined:rev} savedScenePlanKey={sceneReviewPlanKey(plan)} savedSceneRequestId={request} disabled={false} onSave={vi.fn()} persistScene={async (value,id)=>{captured.push(value);await new Promise<void>(r=>{release=r});setRequest(id);setPlan(value);setRev('r2')}}/></>}
 render(<Harness/>);add();save();fireEvent.click(btn('reopen'));
 if(mode==='redo'){add();fireEvent.click(btn('撤销场景'));expect(btn('重做场景')).toBeEnabled()}
 else fireEvent.change(screen.getByLabelText('复合刚体分组'),{target:{value:'pending-local'}});
 await act(async()=>{release()});expect(screen.getByText(/其他页面的场景已确认落库/)).toBeTruthy();expect(btn('保存场景计划（不执行）')).toBeDisabled();expect(captured).toHaveLength(1);
 if(mode==='redo')expect(btn('重做场景')).toBeEnabled();else expect(screen.getByLabelText('复合刚体分组')).toHaveValue('pending-local');
});
