import React from 'react';
import{afterEach,expect,it,vi}from'vitest';import{cleanup,render,screen,fireEvent,waitFor,act}from'@testing-library/react';import'@testing-library/jest-dom/vitest';
import{CreativeTaskPanel}from'../videoStudio/modeling/CreativeTaskPanel';import type{VideoStudioBridge}from'../../videoStudioBridge';
afterEach(()=>{cleanup();vi.restoreAllMocks()});
const route={engine:'pi' as const,model:{provider:'isolated-fixture',id:'no-real-model'}};
it.each(['flush','read']as const)('invalidates in-flight approval at %s for version/disable transitions, including restored scopes',async phase=>{
 // Each case has its own mount/bridge; all callbacks are local doubles, no provider.
 for(const mode of ['revision','revision-back','disabled','disabled-back','head-only','normal']){
  let release!:()=>void,head='saved-now';const gate=new Promise<void>(resolve=>release=resolve);
  const flush=vi.fn(async()=>{if(phase==='flush')await gate;return true;});
  const get=vi.fn(async()=>{if(phase==='read')await gate;return{project:{id:'p',headRevision:head}};});
  const start=vi.fn(async(_input:unknown)=>undefined),bridge={getCreativeTask:vi.fn(async()=>undefined),getStoredProject:get,startCreativeTask:start}as unknown as VideoStudioBridge;
  const props={bridge,projectId:'p',nodeId:'n',baseRevision:'saved-now',route,disabled:false,request:'synthetic brief',flush};const view=render(<CreativeTaskPanel {...props}/>);
  fireEvent.click(screen.getByText('创作 Agent · 分支制作与小样审阅'));
  for(const label of [/批准所选模型规划/,/批准本机 Blender 小样，不含正式出片/,/仅本次：批准将/])fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));await waitFor(()=>expect(phase==='read'?get:flush).toHaveBeenCalledTimes(1));
  if(mode.startsWith('revision')){head='changed-head';view.rerender(<CreativeTaskPanel {...props} baseRevision={head}/>);if(mode.endsWith('back')){head='saved-now';view.rerender(<CreativeTaskPanel {...props}/>);}}
  if(mode.startsWith('disabled')){view.rerender(<CreativeTaskPanel {...props} disabled/>);if(mode.endsWith('back'))view.rerender(<CreativeTaskPanel {...props}/>);}
  if(mode==='head-only')head='foreign-head';
  await act(async()=>release());if(mode==='disabled')await screen.findByRole('alert');else await waitFor(()=>expect(screen.getByRole('button',{name:'保存需求并开始创作任务'})).toBeEnabled());
  console.log('ISOLATED APPROVAL SCOPE',phase,mode,'requests',start.mock.calls.length);
  expect(start).toHaveBeenCalledTimes(mode==='normal'?1:0);
  if(mode==='normal')expect(start.mock.calls[0][0]).toMatchObject({baseRevision:'saved-now',authorizedModel:true,approvedPreview:true,approvedVisualReview:true,policy:{maxModelCalls:null,noProgressLimit:3}});
  else{
   expect(screen.getByLabelText(/批准本机 Blender 小样，不含正式出片/)).not.toBeChecked();expect(screen.getByLabelText(/仅本次：批准将/)).not.toBeChecked();
   // A later explicit submission with fresh checks is allowed on the new version.
   head='saved-now';view.rerender(<CreativeTaskPanel {...props}/>);
   for(const label of [/批准所选模型规划/,/批准本机 Blender 小样，不含正式出片/,/仅本次：批准将/]){const box=screen.getByLabelText(label);if(!(box as HTMLInputElement).checked)fireEvent.click(box);}
   fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));await waitFor(()=>expect(start).toHaveBeenCalledTimes(1));expect(start.mock.calls[0][0]).toMatchObject({baseRevision:'saved-now',approvedPreview:true,approvedVisualReview:true});
  }
  view.unmount();
 }
});
it('does not submit when normal flush reports a failed save',async()=>{
 const start=vi.fn(),get=vi.fn(async()=>({project:{id:'p',headRevision:'r'}}));const bridge={getCreativeTask:vi.fn(),getStoredProject:get,startCreativeTask:start}as unknown as VideoStudioBridge;
 render(<CreativeTaskPanel bridge={bridge} projectId="p" nodeId="n" baseRevision="r" route={route} disabled={false} request="test" flush={async()=>false}/>);fireEvent.click(screen.getByText('创作 Agent · 分支制作与小样审阅'));fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));await screen.findByRole('alert');expect(start).not.toHaveBeenCalled();expect(get).not.toHaveBeenCalled();
});

it('submits an independent model limit and revokes approvals on a budget edit without changing route',async()=>{
 const start=vi.fn(async()=>undefined),bridge={getCreativeTask:vi.fn(async()=>undefined),getStoredProject:vi.fn(async()=>({project:{id:'p',headRevision:'r'}})),startCreativeTask:start}as unknown as VideoStudioBridge;
 render(<CreativeTaskPanel bridge={bridge} projectId="p" nodeId="n" baseRevision="r" route={route} disabled={false} request="fixture" flush={async()=>true}/>);
 fireEvent.click(screen.getByText('创作 Agent · 分支制作与小样审阅'));
 fireEvent.click(screen.getByLabelText(/批准所选模型规划/));fireEvent.click(screen.getByLabelText(/批准本机 Blender 小样，不含正式出片/));
 fireEvent.click(screen.getByLabelText('限制模型轮次'));
 fireEvent.change(screen.getByLabelText('模型轮次上限'),{target:{value:'7'}});
 expect(screen.getByLabelText(/批准所选模型规划/)).not.toBeChecked();expect(screen.getByLabelText(/批准本机 Blender 小样，不含正式出片/)).not.toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'保存需求并开始创作任务'}));await waitFor(()=>expect(start).toHaveBeenCalledTimes(1));
 expect(start).toHaveBeenCalledWith(expect.objectContaining({engine:'pi',model:route.model,authorizedModel:false,approvedPreview:false,policy:{maxModelCalls:7,maxToolCalls:24,noProgressLimit:3,maxRepairs:2,maxDurationMs:600000}}));
});
