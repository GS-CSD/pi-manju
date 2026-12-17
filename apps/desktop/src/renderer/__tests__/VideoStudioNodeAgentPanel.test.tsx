import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { VideoStudio } from '../videoStudio/VideoStudio';
import type { VideoStudioBridge } from '../../videoStudioBridge';

vi.mock('@xyflow/react', () => ({
  useStore:()=>null,
  Background: () => null, BackgroundVariant: { Dots: 'dots' }, Handle: () => null,
  MarkerType: { ArrowClosed: 'arrow' }, MiniMap: () => null, Position: { Left: 'left', Right: 'right' },
  ReactFlow: ({ nodes, nodeTypes, onNodeClick, children }: any) => <div>{nodes.map((node: any) => {
    const Card = nodeTypes.studio;
    return <div key={node.id} onClick={event => onNodeClick(event, node)}><Card id={node.id} data={node.data} selected={node.selected} isConnectable /></div>;
  })}{children as ReactNode}</div>
}));
afterEach(() => { cleanup(); localStorage.clear(); });

it('prepares node assistant requests from the Agent tab without invoking a model or changing the canvas', () => {
  localStorage.clear();
  const project = createEmptyVideoProject({ id: 'assistant-ui', title: '助手测试', prompt: '短片', createdAt: '2026-11-13T00:00:00Z', initialRevisionId: 'first' });
  project.graph.nodes.push({ id: 'fixture-script', title: '城市剧本', capabilityId: 'script.write', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { prompt: '雨后城市短片' }, status: 'draft', approval: 'required', outputAssetIds: [] });
  localStorage.setItem('jarvis.videoStudio.project.v1', JSON.stringify(project));
  const askAi = vi.fn();
  render(<VideoStudio askAi={askAi} />);
  expect(screen.queryByRole('button',{name:'节点 Agent 任务'})).toBeNull();
  expect(screen.queryByRole('button',{name:'查看 Agent 执行进度'})).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '编辑剧本' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Agent' }));
  const panel = screen.getByRole('region', { name: '节点助手' });
  expect(within(panel).queryByRole('button',{name:'交给 Agent 自动处理'})).toBeNull();
  const primary = within(panel).getByRole('button', { name: '分析剧本并规划工作流' });
  expect(primary).toHaveTextContent('分析剧本与流程');
  expect(within(panel).getByRole('button', { name: '检查输入与原任务' })).toHaveTextContent('检查输入');
  expect(within(panel).getByRole('button', { name: '交给 Agent 完善' })).toHaveTextContent('完善内容');
  expect(within(panel).getByText('fixture-script')).not.toBeVisible();
  expect(askAi).not.toHaveBeenCalled();
  fireEvent.click(primary);
  expect(screen.getByLabelText('Studio prompt')).toHaveValue('请分析当前选中剧本节点「城市剧本」（nodeId=fixture-script），先用studio_script_read分页读取原文，再按场次、人物、对白、动作、连续性疑问与镜头建议组织带原文行号的分析，调用studio_script_validate校验引用。未读完标partial，不虚构剧情。然后基于分析提出一套原画布可审阅工作流方案，保留现有节点和原任务，不应用、不执行生成；缺失模型/预算/素材先列出。');
  fireEvent.click(within(panel).getByRole('button', { name: '检查输入与原任务' }));
  expect(screen.getByLabelText('Studio prompt')).toHaveValue('请调用工具检查选中节点「城市剧本」（nodeId=fixture-script）的输入、模型兼容性和原任务状态。只诊断，不修改或生成；素材元数据不代表文件可用或画面质量。');
  fireEvent.click(within(panel).getByRole('button', { name: '交给 Agent 完善' }));
  expect(screen.getByLabelText('Studio prompt')).toHaveValue('请完善节点「城市剧本」（fixture-script）的剧本正文，保留其他节点。当前内容：\n雨后城市短片');
  fireEvent.click(within(panel).getByText('更多操作与记录'));
  fireEvent.click(within(panel).getByRole('button', { name: '让总控 Agent 调整此节点' }));
  expect(screen.getByLabelText('Studio prompt')).toHaveValue('请检查并完善节点 Agent「城市剧本」（agentId=fixture-script）的配置和输入连线，保留无关节点；只提交可审阅的画布修改方案，不执行模型。');
  expect(askAi).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph).toEqual(project.graph);
});

it('opens authorization for the selected node from its assistant, never the first node or an automatic start',async()=>{
 const project=createEmptyVideoProject({id:'delegation',title:'委托',prompt:'短片',createdAt:'2026-12-09T00:00:00Z',initialRevisionId:'r'});
 const node=(id:string,title:string,capabilityId:string)=>({id,title,capabilityId,capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{prompt:'当前目标'},status:'draft' as const,approval:'required' as const,outputAssetIds:[]});
 project.graph.nodes=[node('first','第一个节点','brief.input'),node('chosen','已选剧本','script.write')];localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));
 const start=vi.fn(),oldStart=vi.fn(),askAi=vi.fn();
 const record={project,version:1,savedAt:'now'};
 const bridge={loadProjectLibrary:vi.fn().mockResolvedValue({projects:[record],activeProjectId:project.id,warnings:[]}),saveStoredProject:vi.fn(),getStoredProject:vi.fn().mockResolvedValue(record),removeStoredProject:vi.fn(),getNodeAgentTask:vi.fn().mockResolvedValue(undefined),startNodeAgentTask:start,cancelNodeAgentTask:vi.fn(),startAutonomousNode:oldStart,listProviders:vi.fn().mockResolvedValue([]),listModels:vi.fn().mockResolvedValue([]),listJobs:vi.fn().mockResolvedValue([])} as unknown as VideoStudioBridge;
 render(<VideoStudio askAi={askAi} providerBridge={bridge}/>);
 expect(screen.queryByRole('button',{name:'节点 Agent 任务'})).toBeNull();
 fireEvent.click(await screen.findByRole('button',{name:'编辑剧本'}));fireEvent.click(screen.getByRole('tab',{name:'Agent'}));
 const delegate=await screen.findByRole('button',{name:'交给 Agent 自动处理'});await waitFor(()=>expect(delegate).toBeEnabled());
 expect(start).not.toHaveBeenCalled();fireEvent.click(delegate);
 const dialog=await screen.findByRole('dialog',{name:'节点 Agent 任务'});expect(screen.getByRole('heading', {name:'已选剧本'})).toBeVisible();expect(dialog).not.toHaveTextContent('Agent 自动处理 · 第一个节点');
 expect(screen.getByLabelText('任务节点')).not.toBeVisible();expect(screen.queryByRole('checkbox')).toBeNull();expect(screen.getByRole('button',{name:'开始处理'})).toBeDisabled();
 expect(start).not.toHaveBeenCalled();expect(oldStart).not.toHaveBeenCalled();expect(askAi).not.toHaveBeenCalled();expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph).toEqual(project.graph);
});
