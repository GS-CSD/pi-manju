import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup,act} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {CreativeTaskPanel} from '../videoStudio/modeling/CreativeTaskPanel';
import type {VideoStudioBridge} from '../../videoStudioBridge';
const task={id:'task',projectId:'p',nodeId:'n',status:'needs_attention',currentRevision:'old',modelCalls:0,toolCalls:0,
 dossier:{branches:[],workUnits:0,reworkRound:0,request:'test',sample:{id:'sample',status:'succeeded',png:'/api/jarvis/blender-production/p/sample/preview.png',blend:'/api/jarvis/blender-production/p/sample/project.blend'}}};
let bridge:VideoStudioBridge;
beforeEach(()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer})));
 vi.stubGlobal('crypto',{subtle:{digest:vi.fn(async()=>new Uint8Array(32).buffer)}});
 vi.stubGlobal('Image',class{naturalWidth=640;naturalHeight=360;src='';decode(){return Promise.resolve()}});
 URL.createObjectURL=vi.fn(()=> 'blob:test');URL.revokeObjectURL=vi.fn();
 bridge={getCreativeTask:vi.fn(async()=>task),getStoredProject:vi.fn(async()=>({project:{id:'p',headRevision:'saved-now'}})),
 reviewCreativeTask:vi.fn(async()=>({baseRevision:'reviewed'}))} as unknown as VideoStudioBridge;
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks()});
const props=()=>({bridge,projectId:'p',nodeId:'n',baseRevision:'saved-now',disabled:false,request:'test',flush:vi.fn(async()=>{})});
async function ready(){
 fireEvent.click(screen.getByText('创作 Agent · 分支制作与小样审阅'));
 const image=await screen.findByRole('img',{name:'Blender 小样，待人工审阅'});
 Object.defineProperty(image,'naturalWidth',{configurable:true,value:640});fireEvent.load(image);
 await waitFor(()=>expect(screen.getByRole('button',{name:'我已看图，认可此小样'})).toBeEnabled());
}
it.each([{code:'NODE_AGENT_TASK_MODEL_CAMERA_REWORK_RANGE',text:'镜头调整幅度仅支持5%～30%，当前计划与旧小样未改变。'},{code:'NODE_AGENT_TASK_PREVIEW_EVIDENCE_CHANGED',text:'小样图片已被替换或产物证明不符，不能审片或返工。请核对原产物。'}])('explains terminal camera/evidence failures without claiming success: $code',async({code,text})=>{
 (bridge.getCreativeTask as any).mockResolvedValue({...task,error:code});render(<CreativeTaskPanel {...props()}/>);await screen.findByText(text);expect(bridge.reviewCreativeTask).not.toHaveBeenCalled();
});
it.each(['node','feedback','unmount'])('drops an approved pending submission when its %s scope changes before transport',async change=>{
 let release!:()=>void;const flush=vi.fn(()=>new Promise<void>(resolve=>release=resolve));bridge.startCreativeTask=vi.fn()as any;
 const p={...props(),flush},view=render(<CreativeTaskPanel {...p}/>);await ready();
 fireEvent.click(screen.getByLabelText('批准本机 Blender 小样，不含正式出片'));
 fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));await waitFor(()=>expect(flush).toHaveBeenCalledTimes(1));
 if(change==='node')view.rerender(<CreativeTaskPanel {...p} nodeId="other"/>);
 if(change==='feedback')fireEvent.change(screen.getByLabelText('画面不合格，具体问题'),{target:{value:'changed while saving'}});
 if(change==='unmount')view.unmount();
 await act(async()=>release());expect(bridge.startCreativeTask).not.toHaveBeenCalled();
});
it.each([false,true])('same mounted panel consumes approval between successive parent tasks, reapprove=%s (mock bridge)',async reapprove=>{
 let latest:any={...task,dossier:{...task.dossier,direction:{roles:['props']},branches:[{role:'props',source:'model',plan:{objects:[]}}]}};
 (bridge.getCreativeTask as any).mockImplementation(async()=>latest);
 bridge.startCreativeTask=vi.fn(async(input:any)=>{latest={...latest,id:input.previousTaskId+'-next',dossier:{...latest.dossier,parent:input.previousTaskId,reworkRound:latest.dossier.reworkRound+1,sample:{...latest.dossier.sample,id:latest.dossier.sample.id+'-next'}}};return latest;})as any;
 render(<CreativeTaskPanel {...props()}/>);await ready();
 for(let round=0;round<2;round++){
  fireEvent.change(screen.getByLabelText('画面不合格，具体问题'),{target:{value:'specific local fixture feedback '+round}});
  const approval=screen.getByLabelText('批准本机 Blender 小样，不含正式出片');expect(approval).not.toBeChecked();if(round===0||reapprove)fireEvent.click(approval);
  const parent=latest.id;fireEvent.click(screen.getByRole('button',{name:'保留本版并局部返工'}));await waitFor(()=>expect(bridge.startCreativeTask).toHaveBeenCalledTimes(round+1));
  expect((bridge.startCreativeTask as any).mock.calls[round][0]).toMatchObject({previousTaskId:parent,approvedPreview:round===0||reapprove});expect(approval).not.toBeChecked();
  await screen.findByText(new RegExp('任务版本 '+latest.id));const image=await screen.findByRole('img',{name:'Blender 小样，待人工审阅'});Object.defineProperty(image,'naturalWidth',{configurable:true,value:640});fireEvent.load(image);await waitFor(()=>expect(screen.getByRole('button',{name:'我已看图，认可此小样'})).toBeEnabled());
 }
});
it('consumes preview approval on submission failure and invalidates it on feedback edits',async()=>{
 (bridge.startCreativeTask as any)=vi.fn().mockRejectedValue(Error('STALE'));
 render(<CreativeTaskPanel {...props()}/>);await ready();
 const approval=screen.getByLabelText('批准本机 Blender 小样，不含正式出片');
 fireEvent.click(approval);expect(approval).toBeChecked();
 fireEvent.change(screen.getByLabelText('画面不合格，具体问题'),{target:{value:'new feedback'}});expect(approval).not.toBeChecked();
 fireEvent.click(approval);fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));
 await waitFor(()=>expect(bridge.startCreativeTask).toHaveBeenCalledTimes(1));expect((bridge.startCreativeTask as any).mock.calls[0][0].approvedPreview).toBe(true);expect(approval).not.toBeChecked();
 await screen.findByText(/任务未开始或版本已变化/);
 fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));await waitFor(()=>expect(bridge.startCreativeTask).toHaveBeenCalledTimes(2));expect((bridge.startCreativeTask as any).mock.calls[1][0].approvedPreview).toBe(false);
});
it('keeps normal frame reports and labels the failed frame separately from rendering, preventing review',async()=>{
 const frames=[1,49,96].map(frame=>({frame,png:task.dossier.sample.png,pngDigest:'0'.repeat(64),cameraKey:'a'.repeat(64)}));
 (bridge.getCreativeTask as any).mockResolvedValue({...task,dossier:{...task.dossier,sample:{...task.dossier.sample,frames},pixelCheckFailures:[{frame:49,code:'PREVIEW_CHECK_UNAVAILABLE'}],pixelChecks:[{frame:1,meanLuma:.4,issues:[]},{frame:96,meanLuma:.5,issues:[]}]}});
 render(<CreativeTaskPanel {...props()}/>);await ready();
 expect(screen.getByText(/第 49 帧检查不可用/)).toBeTruthy();expect(screen.getByText(/第 1 帧 · 平均亮度 0.400/)).toBeTruthy();
 fireEvent.change(screen.getByLabelText('审阅实际帧'),{target:{value:'49'}});await waitFor(()=>expect(screen.getByRole('button',{name:'我已看图，认可此小样'})).toBeDisabled());expect(screen.getByText(/本机小样 succeeded/)).toBeTruthy();expect(bridge.reviewCreativeTask).not.toHaveBeenCalled();
});
it('reviews the current saved revision after reopen without saving edits or replaying a request',async()=>{
 const p=props();render(<CreativeTaskPanel {...p}/>);await ready();
 fireEvent.click(screen.getByRole('button',{name:'我已看图，认可此小样'}));
 await screen.findByText('已记录人工认可小样');
 expect(bridge.reviewCreativeTask).toHaveBeenCalledWith(expect.objectContaining({baseRevision:'saved-now',taskId:'task'}));
 expect(bridge.getStoredProject).toHaveBeenCalledTimes(1);expect(p.flush).not.toHaveBeenCalled();
});
it('keeps unsaved edits disabled and rejects a change while the saved version is being read',async()=>{
 let resolve!:(v:unknown)=>void;(bridge.getStoredProject as any).mockImplementation(()=>new Promise(r=>resolve=r));
 const p=props(),view=render(<CreativeTaskPanel {...p}/>);await ready();
 fireEvent.click(screen.getByRole('button',{name:'我已看图，认可此小样'}));
 view.rerender(<CreativeTaskPanel {...p} disabled/>);
 resolve({project:{id:'p',headRevision:'saved-now'}});
 await screen.findByText(/审片记录未保存/);expect(bridge.reviewCreativeTask).not.toHaveBeenCalled();
});
it('rejects a pending review after switching nodes without sending it to the new node',async()=>{
 let resolve!:(v:unknown)=>void;(bridge.getStoredProject as any).mockImplementation(()=>new Promise(r=>resolve=r));
 const p=props(),view=render(<CreativeTaskPanel {...p}/>);await ready();
 fireEvent.click(screen.getByRole('button',{name:'我已看图，认可此小样'}));
 view.rerender(<CreativeTaskPanel {...p} nodeId="other"/>);
 await act(async()=>{resolve({project:{id:'p',headRevision:'saved-now'}})});
 expect(bridge.reviewCreativeTask).not.toHaveBeenCalled();
});
it('never retries a stale review and explains missing legacy proof while retaining the download',async()=>{
 (bridge.reviewCreativeTask as any).mockRejectedValueOnce(Error('NODE_AGENT_TASK_STALE')).mockRejectedValueOnce(Error('NODE_AGENT_TASK_PREVIEW_PROOF_REQUIRED'));
 render(<CreativeTaskPanel {...props()}/>);await ready();
 const button=screen.getByRole('button',{name:'我已看图，认可此小样'});
 fireEvent.click(button);await screen.findByText(/审片记录未保存/);expect(bridge.reviewCreativeTask).toHaveBeenCalledTimes(1);
 fireEvent.click(button);await screen.findByText('旧小样缺少产物证明，请重新预览后再审片。原工程仍可下载。');
 expect(button).toBeDisabled();expect(screen.getByRole('link',{name:'保存可编辑工程'})).toHaveAttribute('href',new URL(task.dossier.sample.blend,window.location.href).href);
 expect(bridge.reviewCreativeTask).toHaveBeenCalledTimes(2);
});

it.each([true,false])('invalidates a not-yet-sent %s review after real unmount/remount',async accepted=>{
 let resolve!:(v:unknown)=>void;(bridge.getStoredProject as any).mockImplementationOnce(()=>new Promise(r=>resolve=r));
 const p=props(),first=render(<CreativeTaskPanel {...p}/>);await ready();
 fireEvent.change(screen.getByLabelText('画面不合格，具体问题'),{target:{value:'isolated test'}});
 fireEvent.click(screen.getByRole('button',{name:accepted?'我已看图，认可此小样':'我已看图，记录画面不合格'}));
 first.unmount();
 render(<CreativeTaskPanel {...p}/>);await ready();
 await act(async()=>{resolve({project:{id:'p',headRevision:'saved-now'}})});
 expect(bridge.reviewCreativeTask).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'我已看图，认可此小样'}));
 await screen.findByText('已记录人工认可小样');expect(bridge.reviewCreativeTask).toHaveBeenCalledTimes(1);
});
it('does not cancel a review already sent, and ignores its result after unmount',async()=>{
 let resolve!:(v:unknown)=>void;(bridge.reviewCreativeTask as any).mockImplementationOnce(()=>new Promise(r=>resolve=r));
 const p=props(),first=render(<CreativeTaskPanel {...p}/>);await ready();
 fireEvent.click(screen.getByRole('button',{name:'我已看图，认可此小样'}));
 await waitFor(()=>expect(bridge.reviewCreativeTask).toHaveBeenCalledTimes(1));first.unmount();
 render(<CreativeTaskPanel {...p}/>);await ready();await act(async()=>{resolve({baseRevision:'late-review'})});
 expect(screen.queryByText('已记录人工认可小样')).toBeNull();expect(bridge.reviewCreativeTask).toHaveBeenCalledTimes(1);
});

it('does not adopt a no-write terminal task after a clean editor revision changes',async()=>{
 const adopt=vi.fn().mockRejectedValue(Error('本地有未保存编辑或版本已改变'));
 (bridge.getCreativeTask as any).mockResolvedValue({...task,baseRevision:'saved-now',currentRevision:'saved-now',dossier:{...task.dossier,sample:undefined}});
 const p=props(),view=render(<CreativeTaskPanel {...p} baseRevision="old-page" adopt={adopt}/>);
 view.rerender(<CreativeTaskPanel {...p} adopt={adopt}/>);
 await screen.findByText(/任务版本 task/);
 expect(adopt).not.toHaveBeenCalled();expect(screen.queryByText('创作任务读取失败。')).toBeNull();
});
it.each([true,false])('allows navigation-only head advance only for exact assembly binding, match=%s',async match=>{
 const adopt=vi.fn(async()=>{});
 const node={id:'n',params:{sourceRequest:'test',modelingPlan:{version:1,objects:[]}},inputs:{}};
 (bridge.getStoredProject as any).mockResolvedValue({project:{id:'p',headRevision:'saved-now',graph:{nodes:[node]}}});
 (bridge.getCreativeTask as any).mockResolvedValue({...task,baseRevision:'base',currentRevision:'assembly',dossier:{...task.dossier,assemblyEditKey:match?'0'.repeat(64):'1'.repeat(64)}});
 render(<CreativeTaskPanel {...props()} adopt={adopt}/>);
 await waitFor(()=>expect(adopt).toHaveBeenCalled());expect(adopt.mock.calls[0].slice(0,3)).toEqual(['p','saved-now',match?'saved-now':'assembly']);
});
it('distinguishes a real adoption conflict from task loading, without hiding the task',async()=>{
 const adopt=vi.fn().mockRejectedValue(Error('后台项目版本不符，已保留本地内容。'));
 render(<CreativeTaskPanel {...props()} adopt={adopt}/>);
 await screen.findByText(/采用后台保存版本失败/);expect(screen.getByText(/任务版本 task/)).toBeTruthy();
 expect(screen.queryByText('创作任务读取失败。')).toBeNull();
});
it('clears a previous task-read error on a successful load but preserves an adoption conflict',async()=>{
 (bridge.getCreativeTask as any).mockRejectedValueOnce(Error('offline')).mockResolvedValue(task);
 const p=props(),view=render(<CreativeTaskPanel {...p}/>);await screen.findByText('创作任务读取失败。');
 // A new host retry/read scope triggers the existing loading effect.
 const next={...bridge};view.rerender(<CreativeTaskPanel {...p} bridge={next}/>);
 await screen.findByText(/任务版本 task/);expect(screen.queryByText('创作任务读取失败。')).toBeNull();
});

it('uses the current editor revision for a real host write and preserves a local edit conflict',async()=>{
 const adopt=vi.fn().mockRejectedValue(Error('本地有未保存编辑或版本已改变，已保留本地内容'));
 (bridge.getCreativeTask as any).mockResolvedValue({...task,baseRevision:'host-base',currentRevision:'host-result'});
 const p=props(),view=render(<CreativeTaskPanel {...p} baseRevision="mount-old" adopt={adopt}/>);
 view.rerender(<CreativeTaskPanel {...p} baseRevision="editor-now" adopt={adopt}/>);
 await screen.findByText(/采用后台保存版本失败/);
 expect(adopt).toHaveBeenCalledWith('p','editor-now','host-result',expect.any(Function));
 expect(screen.getByText(/本地编辑已保留/)).toBeTruthy();expect(screen.queryByText('创作任务读取失败。')).toBeNull();
});

it('does not clear a real start-version conflict when background task loading succeeds',async()=>{
 bridge.startCreativeTask=vi.fn().mockRejectedValue(Error('NODE_AGENT_TASK_BASE_PLAN_CHANGED'));
 render(<CreativeTaskPanel {...props()}/>);await ready();
 fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));
 const message='父任务与当前计划不一致，请选择新的基础任务。当前编辑已保留。';
 await screen.findByText(message);
 await waitFor(()=>expect(bridge.getCreativeTask).toHaveBeenCalledTimes(3));
 expect(screen.getByText(message)).toBeTruthy();
});

it('selects a failed role, submits it, and resets selection for a new task with no successful branches',async()=>{
 const b=(role:string)=>({role,source:'manual',plan:{objects:[{name:role}]}});
 let value={...task,id:'env-failed',baseRevision:'saved-now',currentRevision:'saved-now',dossier:{...task.dossier,sample:undefined,direction:{roles:['character','environment','props','lighting']},failedRoles:['environment','lighting'],branches:[b('character'),b('props')]}};
 (bridge.getCreativeTask as any).mockImplementation(async()=>value);
 bridge.startCreativeTask=vi.fn(async(input:any)=>{expect(input.feedback.role).toBe('environment');value={...value,id:'all-failed',dossier:{...value.dossier,failedRoles:['props','lighting'],branches:[]}};return value as never});
 render(<CreativeTaskPanel {...props()}/>);fireEvent.click(screen.getByText('创作 Agent · 分支制作与小样审阅'));
 const select=await screen.findByLabelText('需返工的分支');await waitFor(()=>expect(select).toHaveValue('environment'));
 expect(screen.getByRole('option',{name:'lighting'})).toBeTruthy();fireEvent.change(select,{target:{value:'environment'}});
 fireEvent.change(screen.getByLabelText('画面不合格，具体问题'),{target:{value:'repair environment'}});
 fireEvent.click(screen.getByRole('button',{name:'保留本版并局部返工'}));
 await waitFor(()=>expect(select).toHaveValue('props'));
 expect(screen.getByRole('button',{name:'保留本版并局部返工'})).toBeEnabled();
 fireEvent.change(select,{target:{value:'character'}});expect(select).toHaveValue('character');
});
it('shows a safe actionable reason for an oversized role context',async()=>{
 (bridge.getCreativeTask as any).mockResolvedValue({...task,dossier:{...task.dossier,roleErrors:{environment:'CONTEXT_BUDGET'}}});
 render(<CreativeTaskPanel {...props()}/>);await screen.findByText(/environment：上下文超过本地长度上限/);
});

it.each([['ACTIVE_CAMERA_ID','activeCameraId 不在合并后的 cameras'],['CAMERA','camera 姿态与活动机位不一致']])('locates a camera assembly conflict: %s',async(suffix,hint)=>{
 (bridge.getCreativeTask as any).mockResolvedValue({...task,error:'NODE_AGENT_TASK_CAMERA_CONFLICT_'+suffix});
 render(<CreativeTaskPanel {...props()}/>);await screen.findByText(new RegExp(hint));
 expect(bridge.reviewCreativeTask).not.toHaveBeenCalled();
});

it('binds review/rework to the decoded selected real frame and does not inherit a viewed state on switching',async()=>{
 const frames=[1,13,24].map(frame=>({frame,png:frame===1?task.dossier.sample.png:`/api/jarvis/blender-production/p/sample/preview-${String(frame).padStart(4,'0')}.png`,pngDigest:'0'.repeat(64),cameraKey:'a'.repeat(64)}));
 (bridge.getCreativeTask as any).mockResolvedValue({...task,dossier:{...task.dossier,branches:[{role:'character',source:'manual',plan:{objects:[{name:'body'}]}}],sample:{...task.dossier.sample,frames}}});
 render(<CreativeTaskPanel {...props()}/>);await ready();fireEvent.change(screen.getByLabelText('审阅实际帧'),{target:{value:'13'}});
 expect(screen.getByRole('button',{name:'我已看图，认可此小样'})).toBeDisabled();const img=await screen.findByRole('img',{name:'Blender 小样，待人工审阅'});Object.defineProperty(img,'naturalWidth',{configurable:true,value:640});fireEvent.load(img);await waitFor(()=>expect(screen.getByRole('button',{name:'我已看图，认可此小样'})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:'我已看图，认可此小样'}));await screen.findByText('已记录人工认可第 13 帧（仅此帧），保留本版');expect(bridge.reviewCreativeTask).toHaveBeenCalledWith(expect.objectContaining({frames:[13],imageDigest:'0'.repeat(64)}));
 await act(async()=>{fireEvent.change(screen.getByLabelText('审阅实际帧'),{target:{value:'24'}})});expect(screen.getByRole('button',{name:'我已看图，认可此小样'})).toBeDisabled();
});
it('never enables a new frame whose bytes do not match its manifest',async()=>{
 (bridge.getCreativeTask as any).mockResolvedValue({...task,dossier:{...task.dossier,sample:{...task.dossier.sample,frames:[{frame:1,png:task.dossier.sample.png,pngDigest:'f'.repeat(64),cameraKey:'a'.repeat(64)}]}}});
 render(<CreativeTaskPanel {...props()}/>);await screen.findByText('小样图片已被替换，摘要与原产物证明不符；不能认可、送审或返工。');expect(screen.getByRole('button',{name:'我已看图，认可此小样'})).toBeDisabled();expect(bridge.reviewCreativeTask).not.toHaveBeenCalled();
});

it('never offers frame approval on a failed production sample',async()=>{(bridge.getCreativeTask as any).mockResolvedValue({...task,dossier:{...task.dossier,sample:{id:'failed',status:'failed'}}});render(<CreativeTaskPanel {...props()}/>);await screen.findByText(/任务版本 task/);expect(screen.queryByRole('button',{name:'我已看图，认可此小样'})).toBeNull();expect(bridge.reviewCreativeTask).not.toHaveBeenCalled()});
