import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { VideoStudio } from '../videoStudio/VideoStudio';
import { StudioNodeConnections } from '../videoStudio/canvas/StudioNodeConnections';
const nativeFlow=vi.hoisted(()=>({props:null as any}));
vi.mock('@xyflow/react',()=>({
 useStore:()=>null,
 Background:()=>null,BackgroundVariant:{Dots:'dots'},Handle:()=>null,MarkerType:{ArrowClosed:'arrow'},MiniMap:()=>null,Position:{Left:'left',Right:'right'},
 ReactFlow:(props:any)=>{nativeFlow.props=props;const{nodes,nodeTypes,onNodeClick,children}=props;return <div>{nodes.map((node:any)=>{const Card=nodeTypes.studio;return <div key={node.id} onClick={event=>onNodeClick(event,node)}><Card id={node.id} data={node.data} selected={node.selected} isConnectable/></div>})}{children}</div>}
}));
afterEach(()=>{cleanup();localStorage.clear()});
function seed() {
 const project=createEmptyVideoProject({id:'chain',title:'节点链路',prompt:'短片',createdAt:'2026-11-13T00:00:00Z',initialRevisionId:'first'});
 const node:StudioNode={id:'brief',title:'创意起点',capabilityId:'brief.input',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{prompt:'雨后城市短片'},status:'draft',approval:'required',outputAssetIds:[]};
 project.graph.nodes.push(node);localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));return project;
}
function twoNodes(){const p=seed();p.graph.nodes.push({...p.graph.nodes[0],id:'script',title:'目标剧本',capabilityId:'script.write',inputs:{}});localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(p));return p;}
it('shares one authoritative validator between port hints and SDK connections',()=>{
 twoNodes();const askAi=vi.fn();render(<VideoStudio askAi={askAi}/>);
 const {nodes,isValidConnection}=nativeFlow.props;
 expect(nodes.every((node:any)=>node.data.isConnectionAllowed===isValidConnection)).toBe(true);
 expect(isValidConnection({source:'brief',sourceHandle:'brief',target:'script',targetHandle:'brief'})).toBe(true);
 expect(isValidConnection({source:'brief',sourceHandle:'brief',target:'brief',targetHandle:'brief'})).toBe(false);
 expect(askAi).not.toHaveBeenCalled();
});
it('rejects late SDK submission and empty-drop menus behind an expanded workbench',()=>{
 const p=twoNodes();render(<VideoStudio askAi={vi.fn()}/>);
 const c={source:'brief',sourceHandle:'brief',target:'script',targetHandle:'brief'};
 fireEvent.click(screen.getByRole('button',{name:'编辑文本'}));fireEvent.click(screen.getByRole('button',{name:'展开创作面板'}));
 expect(nativeFlow.props.isValidConnection(c)).toBe(false);
 const pane=document.createElement('div');pane.className='react-flow__pane';
 act(()=>{nativeFlow.props.onConnect(c);nativeFlow.props.onConnectEnd({target:pane,clientX:40,clientY:40},{isValid:false,fromNode:{id:'brief'},fromHandle:{id:'brief',type:'source'}});});
 expect(screen.queryByRole('dialog',{name:'添加节点'})).not.toBeInTheDocument();
 expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph).toEqual(p.graph);
});
it('continues a compatible output into a new node without invoking a model',async()=>{
 seed();const askAi=vi.fn();render(<VideoStudio askAi={askAi}/>);
 fireEvent.click(screen.getByRole('button',{name:'接续节点：创意起点'}));
 const menu=screen.getByRole('dialog',{name:'添加节点'});
 expect(within(menu).queryByRole('button',{name:/3D 场景/})).not.toBeInTheDocument();
 fireEvent.click(within(menu).getByRole('button',{name:'脚本 从创作需求编写脚本'}));
 await waitFor(()=>{
  const project=JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!);
  expect(project.graph.nodes).toHaveLength(2);
  expect(project.graph.edges).toEqual([expect.objectContaining({sourceNodeId:'brief',sourcePortId:'brief',targetPortId:'brief'})]);
 });
 expect(askAi).not.toHaveBeenCalled();
 expect(screen.getByRole('tab',{name:'内容',selected:true})).toBeInTheDocument();
});
it('continues from the IO output section through the original compatible-node menu without a model call',async()=>{
 seed();const askAi=vi.fn();render(<VideoStudio askAi={askAi}/>);
 fireEvent.click(screen.getByRole('button',{name:'编辑文本'}));fireEvent.click(screen.getByRole('tab',{name:'连线'}));
 fireEvent.click(screen.getByRole('button',{name:'接续输出：需求'}));
 const menu=screen.getByRole('dialog',{name:'添加节点'});
 expect(within(menu).queryByRole('button',{name:/3D 场景/})).not.toBeInTheDocument();
 fireEvent.click(within(menu).getByRole('button',{name:'脚本 从创作需求编写脚本'}));
 await waitFor(()=>expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph.edges).toEqual([expect.objectContaining({sourceNodeId:'brief',sourcePortId:'brief',targetPortId:'brief'})]));
 expect(askAi).not.toHaveBeenCalled();
});
it('opens existing outputs from IO without changing source content or executing a model',()=>{
 const p=seed();p.graph.nodes[0].outputAssetIds=['written'];p.assetIndex.written={id:'written',kind:'text',name:'已有文本',text:'先前的内容',uri:'jarvis-text:written',createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
 localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(p));const askAi=vi.fn();render(<VideoStudio askAi={askAi}/>);
 fireEvent.click(screen.getByRole('button',{name:'编辑文本'}));fireEvent.click(screen.getByRole('tab',{name:'连线'}));
 fireEvent.click(screen.getByRole('button',{name:'查看产物'}));
 expect(screen.getByRole('tab',{name:'结果',selected:true})).toBeInTheDocument();
 expect(screen.getByLabelText('文本生成结果')).toHaveTextContent('先前的内容');expect(askAi).not.toHaveBeenCalled();
 expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph.nodes).toEqual(p.graph.nodes);
});
it('opens input connections from the node-side plus without changing the graph', () => {
 const project=seed(); project.graph.nodes[0].capabilityId='script.write'; localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));
 const askAi=vi.fn(); render(<VideoStudio askAi={askAi}/>);
 fireEvent.click(screen.getByRole('button',{name:'查看输入：创意起点'}));
 expect(screen.getByRole('tab',{name:'连线',selected:true})).toBeInTheDocument();
 expect(screen.getByText('暂无上游连接，可从左侧端口接入内容或素材。')).toBeVisible();
 expect(askAi).not.toHaveBeenCalled();
});
it('saves content before changing tabs, navigates upstream and disconnects the selected edge',async()=>{
 const project=seed();project.graph.nodes.push({...project.graph.nodes[0],id:'script',title:'城市剧本',capabilityId:'script.write',position:{x:430,y:0},params:{prompt:'旧剧本'}});
 project.graph.edges.push({id:'brief-script',sourceNodeId:'brief',sourcePortId:'brief',targetNodeId:'script',targetPortId:'brief'});
 localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));const askAi=vi.fn();render(<VideoStudio askAi={askAi}/>);
 fireEvent.click(screen.getByRole('button',{name:'编辑剧本'}));
 fireEvent.change(screen.getByLabelText('节点内容'),{target:{value:'新的城市剧本'}});fireEvent.blur(screen.getByLabelText('节点内容'));
 fireEvent.click(screen.getByRole('tab',{name:'连线'}));
 expect(screen.queryByRole('button',{name:'批准并运行'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'打开节点：创意起点'}));
 expect(screen.getByRole('tab',{name:'内容',selected:true})).toBeInTheDocument();
 fireEvent.keyDown(screen.getByRole('tablist',{name:'节点编辑栏目'}),{key:'ArrowRight'});
 expect(screen.getByRole('tab',{name:'连线',selected:true})).toHaveFocus();
 expect(screen.getByRole('button',{name:'打开节点：城市剧本'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'断开连线 brief-script'}));
 await waitFor(()=>expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph.edges).toHaveLength(0));
 const saved=JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!);
 expect(saved.graph.nodes.find((node:any)=>node.id==='script').params.prompt).toBe('新的城市剧本');expect(askAi).not.toHaveBeenCalled();
});
it('connects the matching script port when continuing to a storyboard',async()=>{
 const project=seed();project.graph.nodes[0]={...project.graph.nodes[0],capabilityId:'script.write',title:'原剧本'};localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));render(<VideoStudio askAi={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'接续节点：原剧本'}));
 expect(screen.getByText('脚本输出 → 下一步')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'分镜表 逐镜编写画面、景别与镜头运动'}));
 await waitFor(()=>expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph.edges[0]).toEqual(expect.objectContaining({sourcePortId:'script',targetPortId:'script'})));
});

it('disables disconnect controls while the chain is locked',()=>{
 const project=seed(),onDisconnect=vi.fn();project.graph.nodes.push({...project.graph.nodes[0],id:'second'});project.graph.edges.push({id:'locked',sourceNodeId:'brief',sourcePortId:'brief',targetNodeId:'second',targetPortId:'brief'});
 render(<StudioNodeConnections project={project} node={project.graph.nodes[0]} disabled onSelect={vi.fn()} onDisconnect={onDisconnect}/>);
 expect(screen.getByRole('button',{name:'断开连线 locked'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'断开连线 locked'}));expect(onDisconnect).not.toHaveBeenCalled();
});

it('exposes a rejected writing edit even when no generation model is available', () => {
 const project=seed(); project.graph.nodes[0]={...project.graph.nodes[0],capabilityId:'script.write',status:'succeeded'};
 localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));const askAi=vi.fn();render(<VideoStudio askAi={askAi}/>);
 fireEvent.click(screen.getByRole('button',{name:'编辑剧本'}));
 fireEvent.click(screen.getByRole('button',{name:'追加场次结构'}));
 expect(screen.getByRole('alert')).toHaveTextContent('missing required input brief');
 expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph.nodes[0].params.prompt).toBe('雨后城市短片');
 expect((screen.getByLabelText('节点内容') as HTMLTextAreaElement).value).toContain('场次');
 expect(askAi).not.toHaveBeenCalled();
});

it('continues an image node into the storyboard reference input without generating',async()=>{
 const project=seed();
 project.graph.nodes[0]={...project.graph.nodes[0],capabilityId:'image.generate',title:'雪地车'};
 localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));
 const askAi=vi.fn();
 render(<VideoStudio askAi={askAi}/>);
 fireEvent.click(screen.getByRole('button',{name:'接续节点：雪地车'}));
 fireEvent.click(screen.getByRole('button',{name:/^分镜表 /}));
 await waitFor(()=>expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!).graph.edges[0]).toMatchObject({sourcePortId:'image',targetPortId:'reference'}));
 expect(askAi).not.toHaveBeenCalled();
});

it('opens a stored cycle without crashing and only disconnects the proposed edge on confirmation',async()=>{
  const p=twoNodes();
  for(const n of p.graph.nodes)n.capabilityId='image.generate';
  const wire={id:'forward',sourceNodeId:'brief',sourcePortId:'image',targetNodeId:'script',targetPortId:'reference'};
  p.graph.edges=[wire,{...wire,id:'back',sourceNodeId:'script',targetNodeId:'brief'}];
  localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(p));
  const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try{
    render(<VideoStudio askAi={vi.fn()}/>);
    const button=screen.getByRole('button',{name:'检查并修复环路'});
    expect(screen.getByText(/创意起点 → 目标剧本 → 创意起点/)).toBeInTheDocument();
    expect(nativeFlow.props.edges.every((edge:any)=>edge.className.includes('is-cyclic'))).toBe(true);
    fireEvent.click(button);expect(nativeFlow.props.edges).toHaveLength(2);
    fireEvent.click(button);
    await waitFor(()=>expect(screen.queryByRole('button',{name:'检查并修复环路'})).toBeNull());
    expect(nativeFlow.props.edges.map((e:any)=>e.id)).toEqual(['forward']);
    expect(nativeFlow.props.nodes).toHaveLength(2);
  }finally{confirm.mockRestore();}
});
