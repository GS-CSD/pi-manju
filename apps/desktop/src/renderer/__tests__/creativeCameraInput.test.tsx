import React from 'react';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {creativeCameraInputProblem} from '../videoStudio/modeling/creativeCameraInput';
import {CreativeTaskPanel} from '../videoStudio/modeling/CreativeTaskPanel';
import type {VideoStudioBridge} from '../../videoStudioBridge';
afterEach(cleanup);
const camera={position:[0,-6,2],target:[0,0,1],fov:40};
const data=()=>({direction:{intent:'not echoed'},branches:[{role:'motion',rationale:'PRIVATE-NOTE',source:'manual',geometry:[],plan:{version:1,objects:[],camera:{...camera},cameras:[{...camera,id:'c1',name:'PRIVATE-CAMERA'}],activeCameraId:'c1'}}]});
const click=()=>fireEvent.click(screen.getByRole('button',{name:'执行离线分支制作'}));
function setup(){
 const flush=vi.fn(async()=>{}),start=vi.fn(async(..._args:unknown[])=>undefined),stored=vi.fn(async()=>({project:{id:'p',headRevision:'r'}}));
 const bridge={getCreativeTask:vi.fn(async()=>undefined),getStoredProject:stored,startCreativeTask:start} as unknown as VideoStudioBridge;
 render(<CreativeTaskPanel bridge={bridge} projectId="p" nodeId="n" baseRevision="r" disabled={false} request="original brief" flush={flush}/>);
 const fill=(value:unknown)=>fireEvent.change(screen.getByLabelText('人工分支数据'),{target:{value:typeof value==='string'?value:JSON.stringify(value)}});
 return {flush,start,stored,fill};
}
it.each(['id','pose'])('explains a branch %s error before any save or start, then permits the corrected input',async mode=>{
 const p=setup(),input=data(),plan=input.branches[0].plan;
 if(mode==='id')plan.activeCameraId='absent';else plan.camera.fov=68;
 p.fill(input);click();const alert=await screen.findByRole('alert');expect(alert.textContent).toContain('motion 分支');expect(alert.textContent).toContain(mode==='id'?'plan.activeCameraId':'plan.camera');expect(alert.textContent).toContain('请');expect(alert.textContent).not.toMatch(/PRIVATE|absent|original brief/);
 expect(p.flush).not.toHaveBeenCalled();expect(p.stored).not.toHaveBeenCalled();expect(p.start).not.toHaveBeenCalled();
 const corrected=data();p.fill(corrected);click();await waitFor(()=>expect(p.start).toHaveBeenCalledTimes(1));expect(p.start.mock.calls[0][0]).toEqual(expect.objectContaining({authorizedModel:false,approvedPreview:false,localPlan:corrected}));expect(screen.queryByRole('alert')).toBeNull();
});
it.each(['HTTP 400','PROJECT_CONFLICT','start failed'])('does not label an unrelated %s failure as a camera error',async code=>{
 const p=setup();p.start.mockRejectedValue(Error(code));p.fill(data());click();await screen.findByText('任务未开始或版本已变化。请保留编辑，核对项目保存状态及原任务。');expect(screen.getByRole('alert').textContent).not.toContain('plan.camera');
});
it('keeps JSON syntax failures separate from camera validation and makes no request',()=>{
 const p=setup();p.fill('{');click();expect(screen.getByRole('alert').textContent).toContain('不是有效 JSON');expect(p.start).not.toHaveBeenCalled();expect(p.flush).not.toHaveBeenCalled();
});
it('returns no camera diagnostic for unrelated schema errors or untrusted role text',()=>{
 for(const value of [null,{}, {branches:null}])expect(creativeCameraInputProblem(value)).toBeUndefined();
 const a=data();a.branches[0].plan.version=2;expect(creativeCameraInputProblem(a)).toBeUndefined();
 const b=data();b.branches[0].role='PRIVATE-ROLE';b.branches[0].plan.activeCameraId='absent';expect(creativeCameraInputProblem(b)).toBeUndefined();
});
it('uses the validated branch role and never alters supplied input',()=>{
 const input=data();input.branches[0].role='environment';input.branches[0].plan.activeCameraId='absent';const before=JSON.stringify(input);expect(creativeCameraInputProblem(input)).toContain('environment 分支');expect(JSON.stringify(input)).toBe(before);
});
