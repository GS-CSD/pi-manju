import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { FullSceneAutomationTask } from '../../canvas/scene/fullSceneAutomationTypes';
import { VideoStudio } from '../videoStudio/VideoStudio';
vi.mock('@xyflow/react', () => ({ Background: () => null, BackgroundVariant: { Dots: 'dots' }, Handle: () => null, MarkerType: { ArrowClosed: 'arrowclosed' }, MiniMap: () => null, Position: { Left: 'left', Right: 'right' }, ReactFlow: ({ nodes, onNodeClick, children }: any) => <div>{nodes.map((node: any) => <button key={node.id} onClick={event => onNodeClick(event, node)}>{node.data.title}</button>)}{children}</div> }));
afterEach(() => { cleanup(); localStorage.clear(); });
it.each(['running', 'cancelled'] as const)('refresh reconnects %s automation through settlement without creating a revision, resetting its node, saving, or posting start', async status => {
  const project = createEmptyVideoProject({ id: 'p', title: 'Automation refresh', prompt: 'Scene', createdAt: '2026-12-07T00:00:00Z', initialRevisionId: 'host-exact-revision' });
  project.graph.nodes.push({ id: 'scene', title: '自动任务场景', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 2, kind: 'blender-program', title: 'Scene', script: 'import bpy', durationSeconds: 8, fps: 24, output: { aspectRatio: '16:9', resolution: '720p' } } }, status: 'draft', approval: 'required', outputAssetIds: [] });
  const task: FullSceneAutomationTask = { id: 'active', projectId: 'p', nodeId: 'scene', baseRevision: project.headRevision, currentRevision: project.headRevision, status, settling: status === 'cancelled', phase: 'repairing', toolCalls: 2, modelCalls: 3, repairs: 1, renderConstraints: { engine: 'BLENDER_EEVEE', samples: 64 }, history: [], policy: { maxToolCalls: 32, maxRepairs: 3, maxDurationMs: 2400000 }, createdAt: 'now', updatedAt: 'now' };
  const start = vi.fn(), save = vi.fn(), cancel = vi.fn(), getStored = vi.fn();
  const record = { project, version: 4, savedAt: 'now' };
  getStored.mockResolvedValue(record);
  const bridge = { loadProjectLibrary: vi.fn(async () => ({ projects: [record], activeProjectId: 'p', warnings: [] })), saveStoredProject: save, getStoredProject: getStored, removeStoredProject: vi.fn(),
    listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), listJobs: vi.fn().mockResolvedValue([]),
    getFullSceneAutomation: vi.fn().mockResolvedValue(task), startFullSceneAutomation: start, cancelFullSceneAutomation: cancel } as unknown as VideoStudioBridge;
  for (let refresh = 0; refresh < 2; refresh++) {
    const view = render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
    fireEvent.click(await screen.findByRole('button', { name: '自动任务场景' }));
    await screen.findByRole('region', { name: '完整 Blender 场景' });
    expect(screen.queryByRole('region', { name: '自动修复与视频交付' })).toBeNull();
    expect(screen.queryByRole('button', { name: '自动修复并生成视频' })).toBeNull();
    expect(screen.getByRole('button', { name: '渲染预览' }).hasAttribute('disabled')).toBe(true);
    await waitFor(() => expect(screen.getAllByText(status === 'cancelled' ? /正在收尾已提交的操作/ : /修正源码/).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: '关闭建模页面' }));
    expect(screen.getAllByRole('button', { name: '停止自动任务' }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '查看 Agent 执行进度' }));
    await screen.findByRole('dialog', { name: '节点 Agent 任务' });
    expect(screen.getByRole('region', { name: '自动修复与视频交付' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '继续修订视频' })).toBeNull();
    expect(screen.getByRole('button', { name: '继续修订视频', hidden:true }).hasAttribute('disabled')).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 550));
    expect(start).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled(); expect(getStored).not.toHaveBeenCalled();
    view.unmount();
  }
  expect(cancel).not.toHaveBeenCalled(); expect(project.headRevision).toBe('host-exact-revision');
});
it.each([
 ['model.generate','3D 场景工作台'],['timeline.compose','节点剪辑工作台'],['code.video','代码视频工作台']
] as const)('keeps a scoped authorization entry in a single %s native page without reviving the floating launcher',async(capabilityId,label)=>{
 const project=createEmptyVideoProject({id:'single',title:'单节点委托',prompt:'目标',createdAt:'2026-12-09T00:00:00Z',initialRevisionId:'r'});
 const node:StudioNode={id:'only',title:'唯一节点',capabilityId,capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{},status:'draft',approval:'required',outputAssetIds:[]};
 if(capabilityId==='model.generate')node.params.modelingPlan={version:2,kind:'blender-program',title:'已有场景',script:'import bpy',durationSeconds:8,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
 if(capabilityId==='code.video'){
  node.outputAssetIds=['html'];project.assetIndex.html={id:'html',kind:'text',name:'待检查代码',uri:'jarvis-text:html',text:'not runnable',createdAt:project.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
 }
 project.graph.nodes=[node];const record={project,version:1,savedAt:'now'},start=vi.fn(),sceneStart=vi.fn(),askAi=vi.fn();
 const bridge={loadProjectLibrary:vi.fn().mockResolvedValue({projects:[record],activeProjectId:project.id,warnings:[]}),saveStoredProject:vi.fn(),getStoredProject:vi.fn().mockResolvedValue(record),removeStoredProject:vi.fn(),listProviders:vi.fn().mockResolvedValue([]),listModels:vi.fn().mockResolvedValue([]),listJobs:vi.fn().mockResolvedValue([]),getNodeAgentTask:vi.fn().mockResolvedValue(undefined),startNodeAgentTask:start,cancelNodeAgentTask:vi.fn(),getFullSceneAutomation:vi.fn().mockResolvedValue(undefined),startFullSceneAutomation:sceneStart,cancelFullSceneAutomation:vi.fn()} as unknown as VideoStudioBridge;
 render(<VideoStudio askAi={askAi} providerBridge={bridge}/>);
 fireEvent.click(await screen.findByRole('button',{name:'唯一节点'}));await screen.findByRole('dialog',{name:label});
 const delegate=await screen.findByRole('button',{name:capabilityId==='model.generate'?'生成视频':'交给 Agent 自动处理'});await waitFor(()=>expect(delegate.hasAttribute('disabled')).toBe(false));fireEvent.click(delegate);
 expect(await screen.findByRole('dialog',{name:'节点 Agent 任务'})).toBeTruthy();expect(screen.queryByRole('dialog',{name:label})).toBeNull();
 expect(screen.getByRole('heading',{name:'唯一节点'})).toBeTruthy();expect(start).not.toHaveBeenCalled();expect(sceneStart).not.toHaveBeenCalled();expect(askAi).not.toHaveBeenCalled();
});

it('opens the unified task dialog for local import, code video and editing nodes without starting the old loop', async () => {
  const project = createEmptyVideoProject({ id: 'generic', title: 'Generic tasks', prompt: 'test', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r1' });
  for (const capabilityId of ['asset.import', 'code.video', 'timeline.compose']) project.graph.nodes.push({ id: capabilityId, title: capabilityId, capabilityId, capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  const record = { project, version: 1, savedAt: 'now' };
  const start = vi.fn(), legacyStart = vi.fn(), oldGet = vi.fn();
  const bridge = { loadProjectLibrary: vi.fn(async () => ({ projects: [record], activeProjectId: 'generic', warnings: [] })), saveStoredProject: vi.fn(), getStoredProject: vi.fn().mockResolvedValue(record), removeStoredProject: vi.fn(), listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), listJobs: vi.fn().mockResolvedValue([]), getNodeAgentTask: vi.fn().mockResolvedValue(undefined), getFullSceneAutomation: oldGet, startNodeAgentTask: start, startAutonomousNode: legacyStart, cancelNodeAgentTask: vi.fn() } as unknown as VideoStudioBridge;
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
  fireEvent.click(await screen.findByRole('button', { name: 'asset.import' }));
  fireEvent.click(screen.getByRole('tab',{name:'Agent'}));
  const delegate=await screen.findByRole('button',{name:'交给 Agent 自动处理'});
  await waitFor(()=>expect(delegate.hasAttribute('disabled')).toBe(false));fireEvent.click(delegate);
  await screen.findByRole('dialog', { name: '节点 Agent 任务' });
  fireEvent.click(screen.getByText('查看其他节点与历史任务'));
  for (const nodeId of ['asset.import', 'code.video', 'timeline.compose']) {
    fireEvent.change(screen.getByLabelText('任务节点'), { target: { value: nodeId } });
    expect(screen.getByRole('heading',{name:nodeId})).toBeTruthy();
    expect(screen.getByText(/其余本地步骤按提示交接/)).toBeTruthy();
  }
  expect(start).not.toHaveBeenCalled(); expect(legacyStart).not.toHaveBeenCalled(); expect(oldGet).not.toHaveBeenCalled();
});
