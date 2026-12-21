import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject,planCanvasWorkflow,sceneBoardInput,type CanvasWorkflowRun } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { VideoStudio } from '../videoStudio/VideoStudio';

vi.mock('@xyflow/react', () => ({ Background: () => null, BackgroundVariant: { Dots: 'dots' }, Handle: () => null, MarkerType: { ArrowClosed: 'arrowclosed' }, MiniMap: () => null, Position: { Left: 'left', Right: 'right' }, ReactFlow: ({ nodes, onNodeClick, children }: any) => <div>{nodes.map((node: any) => <button key={node.id} onClick={event => onNodeClick(event, node)}>{node.data.title}</button>)}{children}</div> }));
vi.mock('../videoStudio/modeling/storyboardImages',()=>({storyboardImages:async (project:any,id:string,signal:AbortSignal,mode?:string)=>{
  const board=sceneBoardInput(project,id);
  if(!board)return;
  if(board.missing.length&&mode!=='existing')throw Error('missing first frame');
  if(!board.frames.length)return;
  return {assetIds:board.frames.map(frame=>frame.asset.id),images:['data:image/jpeg;base64,/9j/2Q==']};
}}));
afterEach(() => { cleanup(); localStorage.clear(); });

async function openStudio(blank=true,failSave=false,chain=false,engine='Blender') {
  localStorage.setItem('jarvis.studio.modelingEngine','blender');
  const project=createEmptyVideoProject({id:'blank',title:'Blank',prompt:'机甲起飞',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
  const scene={id:'scene',title:'机甲起飞',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{sourceRequest:'目标'},status:'draft' as const,approval:'required' as const,outputAssetIds:[]};
  if(blank)project.graph.nodes.push(scene);
  let record={project,version:1,savedAt:'now'};
  const model={provider:'studio-api-test',id:'vision',name:'Vision',engine:'pi',engines:['pi','codex']};
  const save=vi.fn(async input=>{
    if(failSave)throw Error('database error');
    record={project:input.project,version:record.version+1,savedAt:'now'};return record;
  });
  const start=vi.fn(async input=>{
    expect(record.project.headRevision).toBe(input.baseRevision);
    if(!chain)expect(record.project.graph.nodes.find(n=>n.id===input.nodeId)?.params.sourceRequest).toBe('目标');
    return {...input,kind:'blender',status:'running',phase:'creating',id:'active',currentRevision:input.baseRevision};
  });
  const ask=vi.fn(async ({project,request,storyboardAnalysis})=>({configured:true,text:JSON.stringify(storyboardAnalysis?.phase==='cast'?{analysis:'仅机械环境',characters:[]}:storyboardAnalysis ? {
    analysis:"先静止再升空",shared:"冷色",shots:["启动","起飞"].map(source=>({source,duration:2,description:source,framing:"全景",motion:"跟拍",analysis:"动作衔接"}))
  } : {baseRevision:project.headRevision,summary:'自动创作计划',affectedNodeIds:['scene'],missingInputs:[],operations:[
    {type:'setBrief',sourceRequest:request,brief:{...project.brief,objective:request,constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]}},
    {type:'addNode',node:scene}
  ]})}));
  const bridge={loadProjectLibrary:vi.fn(async()=>({projects:[record],activeProjectId:'blank',warnings:[]})),saveStoredProject:save,getStoredProject:vi.fn(async()=>record),removeStoredProject:vi.fn(),
    listProviders:vi.fn().mockResolvedValue([]),listModels:vi.fn().mockResolvedValue([]),listJobs:vi.fn().mockResolvedValue([]),
    getFullSceneAutomation:vi.fn().mockResolvedValue(undefined),startFullSceneAutomation:start,cancelFullSceneAutomation:vi.fn(),
    getPiStudioAgentStatus:vi.fn().mockResolvedValue({available:true,configured:true,model,models:[model],message:'ready'}),askPiStudioAgent:ask} as unknown as VideoStudioBridge;
  let run:CanvasWorkflowRun;
  let finish!:(result:CanvasWorkflowRun)=>void;
  const terminal=new Promise<CanvasWorkflowRun>(resolve=>{finish=resolve;});
  if(chain){
    bridge.listProviders=vi.fn().mockResolvedValue([{id:'pic',name:'图片',manifestId:'minimax-image',baseUrl:'https://example.com',credentials:[]}]);
    bridge.listModels=vi.fn().mockResolvedValue([{connectionId:'pic',remoteId:'image-01',displayName:'Image',capabilities:[{verified:true,id:'image.generate',operationId:'image.generate'}]}]);
    bridge.startWorkflow=vi.fn(async input=>{
      const next=structuredClone(input.project);
      run={id:'stills',project:next,projectId:next.id,baseRevision:next.headRevision,status:'running',
        plan:planCanvasWorkflow(next,input.storyboardId,input.storyboardImages),jobs:{},completedNodeIds:[]};
      return structuredClone(run);
    });
    bridge.getWorkflow=vi.fn(async()=>terminal);
    bridge.stopWorkflow=vi.fn(async()=>({...run,status:'stopped' as const}));
  }
  function settle(status:CanvasWorkflowRun['status']){
    for(const [i,id] of run.plan.executeNodeIds.entries()){
      const n=run.project.graph.nodes.find(n=>n.id===id)!;
      const asset='shot_'+i;
      run.project.assetIndex[asset]={id:asset,name:asset,kind:'image',uri:'https://example.com/'+asset+'.png',createdAt:project.createdAt,provenance:{source:'generated',nodeId:id,parentAssetIds:[]}};
      n.status='succeeded';n.outputAssetIds=[asset];run.completedNodeIds.push(id);
      if(status==='failed')break;
    }
    finish({...run,status});
  }
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  await screen.findByText('Vision');
  if (!blank) {
    fireEvent.change(screen.getByLabelText('Studio prompt'),{target:{value:chain?'用 '+engine+' 制作机甲短片\n0–2秒 启动\n2–4秒 起飞':'场景创作'}});
    fireEvent.submit(screen.getByLabelText('Studio planner composer'));
    await screen.findByRole('button',{name:'应用方案'});
    if(chain){
      expect(ask.mock.calls.map(([input])=>input.storyboardAnalysis.phase)).toEqual(['cast','shots']);
      ask.mockClear(); // Subsequent calls must be gated by the frame/scene authorization.
    }
  }
  return {start,save,ask,bridge,settle};
}

it.each([true,false])('starts exactly one bound task directly in chat, already on canvas: %s',async blank=>{
  const {start}=await openStudio(blank);
  if(blank)fireEvent.click(screen.getByRole('button',{name:'机甲起飞'}));
  const action=await screen.findByRole('button',{name:blank?'授权自动创作':'应用并授权自动创作'});
  await waitFor(()=>expect(action.hasAttribute('disabled')).toBe(false));
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(action);
  await waitFor(()=>expect(start).toHaveBeenCalledTimes(1));
  expect(start).toHaveBeenCalledWith(expect.objectContaining({projectId:'blank',nodeId:'scene',model:{provider:'studio-api-test',id:'vision'},creationMode:'blank',settingsMode:'agent',publishToCanvas:true,confirmedExecution:true,confirmedImageInput:true,confirmedAutoApply:true}));
  expect(screen.queryByRole('dialog',{name:'节点 Agent 任务'})).toBeNull();
  expect(screen.queryByRole('dialog',{name:'3D 场景工作台'})).toBeNull();
  expect(await screen.findByRole('button',{name:'停止自动任务'})).toBeTruthy();
});
it('ordinary apply never starts a paid task or opens the removed blank screen',async()=>{
  const {start}=await openStudio(false);
  fireEvent.click(screen.getByRole('button',{name:'应用方案'}));
  await screen.findByRole('button',{name:'授权自动创作'});
  expect(start).not.toHaveBeenCalled();
  expect(screen.queryByText('从空白创作 3D 场景')).toBeNull();
});
it('stops before execution if the reviewed snapshot cannot be saved',async()=>{
  const {start,save}=await openStudio(false,true);
  fireEvent.click(screen.getByRole('button',{name:'应用并授权自动创作'}));
  await waitFor(()=>expect(save).toHaveBeenCalled());
  await screen.findByRole('button',{name:'授权自动创作'});
  expect(start).not.toHaveBeenCalled();
});

it.each(['success','failed','cancel'] as const)('waits for the exact authorized first-frame workflow before Blender: %s',async mode=>{
  const {start,bridge,settle,ask}=await openStudio(false,false,true);
  const action=await screen.findByRole('button',{name:'应用并授权自动创作'});
  expect(action.hasAttribute('disabled')).toBe(true);
  const field=await screen.findByRole('combobox',{name:'建模首帧模型'}) as HTMLSelectElement;
  fireEvent.change(field,{target:{value:field.options[1].value}});
  expect(bridge.startWorkflow).not.toHaveBeenCalled();
  fireEvent.click(action);
  await waitFor(()=>expect(bridge.getWorkflow).toHaveBeenCalled());
  expect(bridge.startWorkflow).toHaveBeenCalledTimes(1);
  expect(bridge.startWorkflow).toHaveBeenCalledWith(expect.objectContaining({storyboardImages:[1,2]}));
  expect(start).not.toHaveBeenCalled();
  if(mode==='cancel')fireEvent.click(screen.getByRole('button',{name:'停止补图和建模'}));
  // A late success after cancellation must not authorize another task.
  settle(mode==='failed'?'failed':'succeeded');
  if(mode==='success'){
    await waitFor(()=>expect(start).toHaveBeenCalledTimes(1));
    expect(start.mock.calls[0][0].storyboardImages.assetIds).toEqual(['shot_0','shot_1']);
  }else{
    await screen.findByRole('button',{name:'授权自动创作'});
    expect(start).not.toHaveBeenCalled();
  }
  expect(ask).not.toHaveBeenCalled();
});

it('continues the applied Three.js storyboard locally before any more planner calls',async()=>{
  const {bridge,ask,start,settle}=await openStudio(false,false,true,'Three.js 和 WebGL');
  fireEvent.click(screen.getByRole('button',{name:'应用方案'}));
  const draft=screen.getByLabelText('Studio prompt');
  fireEvent.change(draft,{target:{value:'继续生成'}});
  fireEvent.submit(screen.getByLabelText('Studio planner composer'));
  expect(ask).not.toHaveBeenCalled();
  expect(bridge.startWorkflow).not.toHaveBeenCalled();
  const action=await screen.findByRole('button',{name:'授权补图并生成 Three.js 场景'});
  expect(action.hasAttribute('disabled')).toBe(true);
  const picker=screen.getByRole('combobox',{name:'建模首帧模型'}) as HTMLSelectElement;
  fireEvent.change(picker,{target:{value:picker.options[1].value}});
  fireEvent.click(action);
  await waitFor(()=>expect(bridge.getWorkflow).toHaveBeenCalled());
  expect(ask).not.toHaveBeenCalled();
  settle('succeeded');
  await waitFor(()=>expect(ask).toHaveBeenCalledTimes(1));
  const submitted=vi.mocked(bridge.startWorkflow!).mock.calls[0][0];
  const scene=submitted.project.graph.nodes.find(n=>n.capabilityId==='model.generate')!;
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({selectedNodeId:scene.id,modelingEngine:'three',
    imageDataUrls:['data:image/jpeg;base64,/9j/2Q=='],request:expect.stringContaining('studio_web_scene_draft')}));
  expect(start).not.toHaveBeenCalled();
});

it('can skip missing frames without an image model and submit the existing Three.js board once',async()=>{
  const {bridge,ask,start}=await openStudio(false,false,true,'Three.js 和 WebGL');
  fireEvent.click(screen.getByRole('button',{name:'应用方案'}));
  const skip=await screen.findByRole('checkbox',{name:'跳过补图，直接用 Three.js 生成'});
  fireEvent.click(skip);
  expect(screen.queryByLabelText('建模首帧模型')).toBeNull();
  fireEvent.click(skip);
  expect(screen.getByRole('button',{name:'授权补图并生成 Three.js 场景'}).hasAttribute('disabled')).toBe(true);
  fireEvent.click(skip);
  expect(ask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'授权直接生成 Three.js 场景'}));
  await waitFor(()=>expect(ask).toHaveBeenCalledTimes(1));
  const input=ask.mock.calls[0][0];
  expect(input.modelingEngine).toBe('three');
  expect(input.imageDataUrls).toBeUndefined();
  expect(input.request).toContain('第 1 镜 0–2 秒');
  expect(input.request).toContain('第 2 镜 2–4 秒');
  expect(input.request).toContain('studio_web_scene_draft');
  expect(input.request).toContain('不生成图片');
  expect(bridge.startWorkflow).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});
