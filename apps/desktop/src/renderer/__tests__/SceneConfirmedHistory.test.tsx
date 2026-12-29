import React,{useState} from 'react';
import {Blob as BufferBlob} from 'node:buffer';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';import '@testing-library/jest-dom/vitest';
import {webModelingPlanSchema,sceneReviewPlanKey,type StudioNode,type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {ScenePlanEditor} from '../videoStudio/modeling/ScenePlanEditor';
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks()});
const scene=webModelingPlanSchema.parse({version:1,objects:[{name:'body',shape:'cube',bodyGroup:'actor'},{name:'arch',shape:'sphere'}],events:[{time:0,type:'impulse',objectGroup:'actor',vector:[0,0,1]}]});
const button=(name:string)=>screen.getByRole('button',{name});const add=()=>fireEvent.change(screen.getByLabelText('添加场景物体'),{target:{value:'cube'}});const save=()=>fireEvent.click(button('保存场景计划（不执行）'));
function harness(initial:WebModelingPlan){
 let release!:()=>void;const submitted:WebModelingPlan[]=[];
 function App(){const [plan,setPlan]=useState(initial),[revision,setRevision]=useState('r1'),[key,setKey]=useState(0),[request,setRequest]=useState<string>();const node={id:'n',params:{modelingPlan:plan},status:'draft',outputAssetIds:[]} as unknown as StudioNode;
 return <><button onClick={()=>setKey(x=>x+1)}>reopen</button><ScenePlanEditor key={key} node={node} projectId="p" revision={revision} savedSceneRevision={revision==='r1'?undefined:revision} savedScenePlanKey={sceneReviewPlanKey(plan)} savedSceneRequestId={request} disabled={false} onSave={vi.fn()} persistScene={async (next,id)=>{submitted.push(next);await new Promise<void>(r=>release=r);setPlan(next);setRequest(id);setRevision('r'+(submitted.length+1))}}/></>}
 render(<App/>);return {submitted,finish:()=>act(async()=>release())};
}
it.each([webModelingPlanSchema.parse({version:1,objects:[]}),scene])('returns to a confirmed slow-save snapshot without losing redo or ignoring tiny edits (%j)',async initial=>{
 const h=harness(initial);add();save();add();await h.finish();expect(screen.getByText(/后续调整仍未保存/)).toBeTruthy();
 fireEvent.click(button('撤销场景'));expect(screen.getByText(/已保存/,{selector:'.web-scene-state'})).toBeTruthy();expect(button('保存场景计划（不执行）')).toBeDisabled();expect(button('重做场景')).toBeEnabled();expect(h.submitted).toHaveLength(1);
 fireEvent.click(button('重做场景'));expect(screen.getByText(/未保存/,{selector:'.web-scene-state'})).toBeTruthy();fireEvent.click(button('撤销场景'));expect(button('保存场景计划（不执行）')).toBeDisabled();
 const x=screen.getByLabelText('location X') as HTMLInputElement;fireEvent.change(x,{target:{value:String(Number(x.value)+.000001)}});expect(button('保存场景计划（不执行）')).toBeEnabled();add();fireEvent.click(button('撤销场景'));expect(button('保存场景计划（不执行）')).toBeEnabled();fireEvent.click(button('撤销场景'));expect(button('保存场景计划（不执行）')).toBeDisabled();expect(button('重做场景')).toBeEnabled();expect(h.submitted).toHaveLength(1);
});
it.each([{index:0,value:'pending_Desk-73'},{index:1,value:'text with space'},{index:1,value:'pending_Desk-73'}])('downloads raw pending group %j without blur validation or history changes',async({index,value})=>{
 const h=harness(scene);add();save();fireEvent.click(button('reopen'));fireEvent.change(screen.getByLabelText('选中场景物体'),{target:{value:String(index)}});const input=screen.getByLabelText('复合刚体分组');fireEvent.change(input,{target:{value}});await h.finish();expect(screen.getByText(/其他页面的场景已确认落库/)).toBeTruthy();
 vi.useFakeTimers();vi.stubGlobal('Blob',BufferBlob);const blobs:Blob[]=[];vi.stubGlobal('URL',class extends URL {static createObjectURL(blob:Blob|MediaSource){blobs.push(blob as Blob);return 'blob:isolated'}static revokeObjectURL(){}});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
 const download=button('下载当前场景草稿副本');fireEvent.blur(input,{relatedTarget:download});fireEvent.click(download);expect(blobs).toHaveLength(1);const copy=JSON.parse(await blobs[0].text());expect(copy.pendingGroup).toEqual({index,object:scene.objects[index],value});expect(copy.plan.objects).toEqual(scene.objects);expect(copy.plan.events).toEqual(scene.events);expect(input).toHaveValue(value);expect(button('撤销场景')).toBeDisabled();expect(h.submitted).toHaveLength(1);await act(async()=>vi.runOnlyPendingTimersAsync());
});

it.each([webModelingPlanSchema.parse({version:1,objects:[]}),scene])('confirms an already undone pending edit immediately, keeping redo (%j)',async initial=>{
 const h=harness(initial);add();save();add();fireEvent.click(button('撤销场景'));await h.finish();expect(button('保存场景计划（不执行）')).toBeDisabled();expect(button('重做场景')).toBeEnabled();expect(screen.getByText(/已保存/,{selector:'.web-scene-state'})).toBeTruthy();
 fireEvent.click(button('重做场景'));expect(button('保存场景计划（不执行）')).toBeEnabled();fireEvent.click(button('撤销场景'));expect(button('保存场景计划（不执行）')).toBeDisabled();expect(h.submitted).toHaveLength(1);
});
it('keeps pending group text and history on a successful earlier receipt',async()=>{
 const h=harness(scene);add();save();fireEvent.change(screen.getByLabelText('复合刚体分组'),{target:{value:'pending-local'}});await h.finish();expect(screen.getByLabelText('复合刚体分组')).toHaveValue('pending-local');expect(button('撤销场景')).toBeEnabled();expect(h.submitted).toHaveLength(1);
});
