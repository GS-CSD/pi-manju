import React from 'react';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import '@testing-library/jest-dom/vitest';
import {webModelingPlanSchema,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../videoStudioBridge';
import {ScenePlanEditor} from '../videoStudio/modeling/ScenePlanEditor';
afterEach(cleanup);
const plan=webModelingPlanSchema.parse({version:1,objects:[{name:'original',shape:'sphere'}]});
const node={id:'n',params:{modelingPlan:plan},status:'draft',outputAssetIds:[]} as unknown as StudioNode;
const task={id:'t',status:'needs_attention',baseRevision:'r1',currentRevision:'r2',modelCalls:0,toolCalls:0,
 dossier:{request:'manual',branches:[],workUnits:0,reworkRound:0}};
const add=()=>fireEvent.change(screen.getByLabelText('添加场景物体'),{target:{value:'cube'}});
const btn=(name:string)=>screen.getByRole('button',{name});
const open=()=>fireEvent.click(screen.getByText('创作 Agent · 分支制作与小样审阅'));
it('preserves a real local draft and undo/redo when task loading completes, then explicitly adopts after discard',async()=>{
 let finish!:(v:unknown)=>void;
 const get=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValue(task),adopt=vi.fn(async(_id:string,_expected:string,_desired:string,_allowed?:()=>boolean)=>{}),save=vi.fn();
 const bridge={getCreativeTask:get,startCreativeTask:vi.fn()} as unknown as VideoStudioBridge;
 render(<ScenePlanEditor node={node} revision="r1" projectId="p" bridge={bridge} creativeAdopt={adopt} disabled={false} onSave={save}/>);open();add();
 await act(async()=>{finish(task)});
 await screen.findByText(/采用后台保存版本失败/);
 expect(adopt).not.toHaveBeenCalled();expect(btn('撤销场景')).toBeEnabled();
 expect(screen.getByLabelText('选中场景物体')).toHaveValue('1');
 fireEvent.click(btn('撤销场景'));expect(btn('重做场景')).toBeEnabled();expect(btn('放弃未保存调整')).toBeEnabled();
 expect(btn('重新核对并采用后台版本')).toBeDisabled();
 fireEvent.click(btn('重做场景'));expect(screen.getByLabelText('选中场景物体')).toHaveValue('1');
 fireEvent.click(btn('放弃未保存调整'));expect(btn('重新核对并采用后台版本')).toBeEnabled();
 fireEvent.click(btn('重新核对并采用后台版本'));
 await waitFor(()=>expect(adopt).toHaveBeenCalledOnce());
 expect(adopt.mock.calls[0][0]).toBe('p');expect(save).not.toHaveBeenCalled();
});
it.each(['edit','undo','discard','group','unmount'])('vetoes final adoption after %s while the project read is held',async action=>{
 let finish!:()=>void;const applied=vi.fn();
 const adopt=vi.fn(async(_id:string,_expected:string,_desired:string,allowed?:()=>boolean)=>{
  await new Promise<void>(resolve=>{finish=resolve});
  if(!allowed?.())throw Error('local scene or owner changed');applied();
 });
 const bridge={getCreativeTask:vi.fn(async()=>task),startCreativeTask:vi.fn()} as unknown as VideoStudioBridge;
 const view=render(<ScenePlanEditor node={node} revision="r1" projectId="p" bridge={bridge} creativeAdopt={adopt} disabled={false} onSave={vi.fn()}/>);open();
 await waitFor(()=>expect(adopt).toHaveBeenCalledOnce());
 if(action==='unmount')view.unmount();else if(action==='group')fireEvent.change(screen.getByLabelText('复合刚体分组'),{target:{value:'pending'}});
 else {add();if(action==='undo')fireEvent.click(btn('撤销场景'));if(action==='discard')fireEvent.click(btn('放弃未保存调整'));}
 await act(async()=>{finish()});expect(applied).not.toHaveBeenCalled();
 if(action!=='unmount'){await screen.findByText(/采用后台保存版本失败/);if(action==='edit')expect(btn('撤销场景')).toBeEnabled();}
});

it('remembers editing and explicit discard before task loading finishes, across automatic reads',async()=>{
 let finish!:(v:unknown)=>void;const adopt=vi.fn(async()=>{});
 const bridge={startCreativeTask:vi.fn(),getCreativeTask:vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValue(task)} as unknown as VideoStudioBridge;
 const props={node,revision:'r1',projectId:'p',bridge,creativeAdopt:adopt,disabled:false,onSave:vi.fn()};
 const view=render(<ScenePlanEditor {...props}/>);open();add();fireEvent.click(btn('放弃未保存调整'));
 await act(async()=>{finish(task)});await screen.findByText(/采用后台保存版本失败/);expect(adopt).not.toHaveBeenCalled();
 view.rerender(<ScenePlanEditor {...props} bridge={{...bridge}}/>);
 await waitFor(()=>expect(bridge.getCreativeTask).toHaveBeenCalledTimes(2));expect(adopt).not.toHaveBeenCalled();
 fireEvent.click(btn('重新核对并采用后台版本'));await waitFor(()=>expect(adopt).toHaveBeenCalledOnce());
});
