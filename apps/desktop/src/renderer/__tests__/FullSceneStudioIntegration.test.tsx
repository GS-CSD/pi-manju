import { removeTestDatabase } from "../../__tests__/removeTestDatabase";
import React from 'react';
import { webcrypto } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createEmptyVideoProject, sceneReviewContextKey } from '@jarvis/runtime/videoStudio/browser';
import { createProjectDatabase } from '../../projectDatabase';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { FullSceneJob, FullSceneStartInput } from '../../canvas/scene/fullSceneTypes';
import { VideoStudio } from '../videoStudio/VideoStudio';
vi.mock('@xyflow/react',()=>({Background:()=>null,BackgroundVariant:{Dots:'dots'},Handle:()=>null,MarkerType:{ArrowClosed:'arrowclosed'},MiniMap:()=>null,Position:{Left:'left',Right:'right'},ReactFlow:({nodes,onNodeClick,children}:any)=><div>{nodes.map((node:any)=><button key={node.id} onClick={event=>onNodeClick(event,node)}>{node.data.title}</button>)}{children}</div>}));

it('opens full source instead of Three, flushes before execution, and applies a real-render suggestion only through the original proposal button',async()=>{
  vi.stubGlobal('crypto',webcrypto);localStorage.clear();localStorage.setItem('jarvis.videoStudio.agentEngine','codex');
  const directory=await mkdtemp(path.join(os.tmpdir(),'native-studio-chain-')),db=createProjectDatabase(path.join(directory,'projects.sqlite'));
  const project=createEmptyVideoProject({id:'native',title:'Native scene project',prompt:'从地面到太空的完整场景',createdAt:'2026-12-07T00:00:00Z',initialRevisionId:'r1'});
  project.brief={...project.brief,objective:'从地面到太空的完整场景',constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]};
  project.graph.nodes.push({id:'scene',title:'完整太空场景',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{modelingPlan:{version:2,kind:'blender-program',title:'Earth',script:'import bpy\n# initial scene',durationSeconds:8,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}}},status:'draft',approval:'required',outputAssetIds:[]});
  await db.save({project,expectedVersion:null,makeActive:true});
  let job:FullSceneJob;
  const start=vi.fn(async(input:FullSceneStartInput)=>{
    const current=(await db.get(input.projectId))!.project;expect(current.headRevision).toBe(input.baseRevision);
    job={id:'native-run',projectId:current.id,nodeId:'scene',baseRevision:current.headRevision,planHash:input.planHash,contextKey:sceneReviewContextKey(current,'scene'),status:'succeeded',createdAt:'now',updatedAt:'now',files:{blend:'/api/jarvis/studio-media/native/native-run/scene.blend',start:'/api/jarvis/studio-media/native/native-run/start.png',middle:'/api/jarvis/studio-media/native/native-run/middle.png',end:'/api/jarvis/studio-media/native/native-run/end.png'}};
    return structuredClone(job);
  });
  const review=vi.fn(async(input:any)=>{
    expect(input).toMatchObject({engine:'codex',model:{provider:'explicit',id:'gpt-6.2-sol'},confirmedImageInput:true});
    const current=(await db.get('native'))!.project,params=structuredClone(current.graph.nodes[0].params);
    (params.modelingPlan as any).script='import bpy\n# corrected after actual-render evidence';
    const request='请检查这次实际渲染并只修正当前场景。';
    const text=JSON.stringify({baseRevision:current.headRevision,summary:'修正地表遮挡与构图',affectedNodeIds:['scene'],missingInputs:[],operations:[{type:'setBrief',sourceRequest:request,brief:current.brief},{type:'setNodeParams',nodeId:'scene',params}]});
    return {request,reply:{text,engine:'codex',model:'gpt-6.2-sol'},job:{...job,review:{requestId:input.requestId,status:'completed',createdAt:'now',text}}};
  });
  const model={provider:'explicit',id:'gpt-6.2-sol',name:'Sol test route',engine:'codex',engines:['codex']};
  const bridge={loadProjectLibrary:db.load,saveStoredProject:db.save,getStoredProject:db.get,removeStoredProject:db.remove,
    listProviders:vi.fn().mockResolvedValue([]),listModels:vi.fn().mockResolvedValue([]),listJobs:vi.fn().mockResolvedValue([]),
    askPiStudioAgent:vi.fn(),getPiStudioAgentStatus:vi.fn().mockResolvedValue({available:true,configured:true,model,models:[model]}),
    getProjectPiInstance:db.getProjectPiInstance,listSceneReviewEvidence:vi.fn().mockResolvedValue([]),
    startFullScene:start,getFullScene:vi.fn(async()=>job),cancelFullScene:vi.fn(),reviewFullScene:review} as unknown as VideoStudioBridge;
  try{
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
    fireEvent.click(await screen.findByRole('button',{name:'完整太空场景'}));
    expect(await screen.findByRole('region',{name:'完整 Blender 场景'})).toBeTruthy();
    expect(screen.queryByText('从空白场景开始')).toBeNull();
    fireEvent.click(screen.getByLabelText('允许在本机隔离环境运行此场景并渲染三帧'));
    fireEvent.click(screen.getByRole('button',{name:'渲染预览'}));
    await screen.findByRole('img',{name:'中间关键帧'});
    fireEvent.click(screen.getByRole('button',{name:'更多操作'}));
    await waitFor(()=>expect(screen.getAllByRole('img')).toHaveLength(4));
    const consent=screen.getByLabelText(/我确认所选模型支持图片输入/);
    await waitFor(()=>expect((consent as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(consent);fireEvent.click(screen.getByRole('button',{name:'复核实际渲染（三帧）'}));
    const apply=await screen.findByRole('button',{name:'应用方案'});
    expect((await db.get('native'))!.project.graph.nodes[0].params.modelingPlan).toMatchObject({script:'import bpy\n# initial scene'});
    expect(start).toHaveBeenCalledTimes(1);expect(review).toHaveBeenCalledTimes(1);
    fireEvent.click(apply);
    await waitFor(async()=>expect((await db.get('native'))!.project.graph.nodes[0].params.modelingPlan).toMatchObject({version:2,script:'import bpy\n# corrected after actual-render evidence'}));
    expect(start).toHaveBeenCalledTimes(1);expect(review).toHaveBeenCalledTimes(1);
  }finally{cleanup();await new Promise(resolve=>setTimeout(resolve,40));await db.close();await removeTestDatabase(directory);localStorage.clear();vi.unstubAllGlobals();}
});
