import '@testing-library/jest-dom/vitest';
import React from 'react';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {VideoStudio} from '../videoStudio/VideoStudio';

const flow=vi.hoisted(()=>({props:undefined as any,fitView:vi.fn(),zoomTo:vi.fn(),setCenter:vi.fn()}));
// External UI SDK boundary: model the actual measurement/position events. A
// controlled owner must retain them; unrelated props must not erase dimensions.
vi.mock('@xyflow/react',async importOriginal=>{
 const actual=await importOriginal<typeof import('@xyflow/react')>();
 return {Background:()=>null,BackgroundVariant:{Dots:'dots'},Handle:()=>null,MarkerType:{ArrowClosed:'arrow'},MiniMap:()=>null,Position:{Left:'left',Right:'right'},applyNodeChanges:actual.applyNodeChanges,
 ReactFlow:(props:any)=>{
  flow.props=props;const ids=props.nodes.map((n:any)=>n.id).join(',');
  React.useLayoutEffect(()=>props.onInit?.({fitView:flow.fitView,zoomTo:flow.zoomTo,setCenter:flow.setCenter,setViewport:vi.fn(),getNodes:()=>flow.props.nodes,getNode:(id:string)=>flow.props.nodes.find((n:any)=>n.id===id),getViewport:()=>({x:0,y:0,zoom:1})}),[]);
  React.useLayoutEffect(()=>props.onNodesChange?.(props.nodes.map((n:any)=>({type:'dimensions',id:n.id,dimensions:{width:310,height:176}}))),[ids]);
  return <div className="react-flow" onKeyDownCapture={props.onKeyDownCapture} onKeyDown={event=>{
   if(event.key!=='ArrowRight'||props.nodesDraggable===false)return;event.preventDefault();
   props.onNodesChange?.(props.nodes.filter((n:any)=>n.selected).map((n:any)=>({type:'position',id:n.id,position:{x:n.position.x+5,y:n.position.y},dragging:false})));
  }}>{props.nodes.map((n:any)=><button key={n.id} data-x={n.position.x} data-y={n.position.y} data-selected={Boolean(n.selected)} style={{visibility:n.measured?.width&&n.measured?.height?'visible':'hidden'}} onClick={e=>props.onNodeClick?.(e,n)}>{n.data.title}</button>)}{props.children}</div>;
 }};
});
afterEach(()=>{cleanup();localStorage.clear();flow.props=undefined;vi.restoreAllMocks();vi.unstubAllGlobals();flow.fitView.mockReset();flow.zoomTo.mockReset();flow.setCenter.mockReset();});
function seed(two=false){
 const p=createEmptyVideoProject({id:'motion-test',title:'节点交互测试',prompt:'不调用模型',createdAt:'2026-12-09T00:00:00Z',initialRevisionId:'initial'});
 p.graph.nodes.push({id:'one',title:'动画测试节点',capabilityId:'brief.input',capabilityVersion:'1',position:{x:80,y:120},inputs:{},params:{prompt:'保留原内容'},status:'draft',approval:'required',outputAssetIds:[]});
 if(two)p.graph.nodes.push({...p.graph.nodes[0],id:'two',title:'另一个节点',position:{x:500,y:120}});
 localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(p));return p;
}
const saved=()=>JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!);

it('keeps measured nodes visible across viewport updates without saving dimensions into the project',async()=>{
 const before=seed(),ask=vi.fn();render(<VideoStudio askAi={ask}/>);
 expect(await screen.findByRole('button',{name:'动画测试节点'})).toBeVisible();
 act(()=>flow.props.onMoveEnd(null,{x:15,y:30,zoom:.8}));
 expect(screen.getByRole('button',{name:'动画测试节点'})).toBeVisible();
 expect(flow.props.nodes[0].measured).toEqual({width:310,height:176});
 expect(saved().graph.nodes).toEqual(before.graph.nodes);expect(saved().headRevision).toBe(before.headRevision);expect(ask).not.toHaveBeenCalled();
});

it('updates both dragged nodes visually and commits their final positions only on drag stop',async()=>{
 const before=seed(true),ask=vi.fn();render(<VideoStudio askAi={ask}/>);
 await screen.findByRole('button',{name:'动画测试节点'});
 await waitFor(()=>expect(flow.props.nodesDraggable).toBe(true));
 act(()=>flow.props.onNodesChange([{type:'select',id:'one',selected:true},{type:'select',id:'two',selected:true}]));
 act(()=>flow.props.onSelectionEnd());
 act(()=>flow.props.onNodeDragStart?.({},flow.props.nodes[0],flow.props.nodes));
 for(const delta of [10,25,50])act(()=>flow.props.onNodesChange(before.graph.nodes.map(n=>({type:'position',id:n.id,position:{x:n.position.x+delta,y:n.position.y+delta},dragging:true}))));
 // A viewport/status refresh supplies new source nodes while the drag is live.
 act(()=>flow.props.onMoveEnd(null,{x:15,y:30,zoom:.8}));
 expect(screen.getByRole('button',{name:'动画测试节点'})).toHaveAttribute('data-x','130');
 expect(screen.getByRole('button',{name:'另一个节点'})).toHaveAttribute('data-x','550');
 expect(saved().graph.nodes).toEqual(before.graph.nodes);expect(saved().headRevision).toBe('initial');
 const moved=flow.props.nodes.map((n:any)=>({...n,dragging:false}));
 act(()=>{flow.props.onNodesChange(moved.map((n:any)=>({type:'position',id:n.id,position:n.position,dragging:false})));flow.props.onNodeDragStop({},moved[0],moved);});
 await waitFor(()=>expect(saved().graph.nodes.map((n:any)=>n.position)).toEqual([{x:130,y:170},{x:550,y:170}]));
 expect(saved().graph.nodes.map((n:any)=>n.params)).toEqual(before.graph.nodes.map(n=>n.params));expect(saved().graph.edges).toEqual(before.graph.edges);expect(ask).not.toHaveBeenCalled();
});

it('uses the native visual selection for deletion, including drag/keyboard selection without a click',async()=>{
 seed(true);const ask=vi.fn();render(<VideoStudio askAi={ask}/>);await screen.findByRole('button',{name:'动画测试节点'});
 fireEvent.click(screen.getByRole('button',{name:'动画测试节点'}));
 act(()=>flow.props.onNodesChange([{type:'select',id:'one',selected:false},{type:'select',id:'two',selected:true}]));
 const selected=screen.getByRole('button',{name:'另一个节点'});selected.focus();fireEvent.keyDown(selected,{key:'Delete'});
 await waitFor(()=>expect(saved().graph.nodes.map((n:any)=>n.id)).toEqual(['one']));
 expect(screen.getByRole('button',{name:'动画测试节点'})).toBeVisible();expect(ask).not.toHaveBeenCalled();
});

it('commits completed arrow-key positions through the original patch without a pointer drag',async()=>{
 seed();const ask=vi.fn();render(<VideoStudio askAi={ask}/>);await screen.findByRole('button',{name:'动画测试节点'});
 await waitFor(()=>expect(flow.props.nodesDraggable).toBe(true));
 act(()=>flow.props.onNodesChange([{type:'select',id:'one',selected:true}]));
 act(()=>flow.props.onNodesChange([{type:'position',id:'one',position:{x:85,y:120},dragging:false}]));
 await waitFor(()=>expect(saved().graph.nodes[0].position).toEqual({x:85,y:120}));
 expect(screen.getByRole('button',{name:'动画测试节点'})).toHaveAttribute('data-x','85');expect(saved().headRevision).not.toBe('initial');expect(ask).not.toHaveBeenCalled();
});

it('does not overwrite an authoritative arrangement with cached coordinates from an older drag',async()=>{
 seed(true);render(<VideoStudio askAi={vi.fn()}/>);await screen.findByRole('button',{name:'动画测试节点'});
 await waitFor(()=>expect(flow.props.nodesDraggable).toBe(true));
 act(()=>flow.props.onNodeDragStart({},flow.props.nodes[0],[flow.props.nodes[0]]));
 act(()=>flow.props.onNodesChange([{type:'position',id:'one',position:{x:230,y:170},dragging:true}]));
 const oldDrag={...flow.props.nodes[0],position:{x:230,y:170},dragging:false};
 fireEvent.click(screen.getByRole('button',{name:'自动整理节点'}));
 await waitFor(()=>expect(saved().graph.nodes[0].position).not.toEqual({x:80,y:120}));
 const arranged=saved();
 act(()=>{flow.props.onNodesChange([{type:'position',id:'one',position:oldDrag.position,dragging:false}]);flow.props.onNodeDragStop({},oldDrag,[oldDrag]);});
 expect(saved().headRevision).toBe(arranged.headRevision);expect(saved().graph.nodes).toEqual(arranged.graph.nodes);
 expect(screen.getByRole('button',{name:'动画测试节点'})).toHaveAttribute('data-x',String(arranged.graph.nodes[0].position.x));
});

it('honors the final Shift selection when native selection and business click arrive together',async()=>{
 seed(true);render(<VideoStudio askAi={vi.fn()}/>);await screen.findByRole('button',{name:'动画测试节点'});
 fireEvent.click(screen.getByRole('button',{name:'动画测试节点'}));
 const clicked=flow.props.nodes[1];
 act(()=>{flow.props.onNodesChange([{type:'select',id:'one',selected:false},{type:'select',id:'two',selected:true}]);flow.props.onNodeClick({shiftKey:true},clicked);});
 expect(screen.getByRole('button',{name:'动画测试节点'})).toHaveAttribute('data-selected','true');
 expect(screen.getByRole('button',{name:'另一个节点'})).toHaveAttribute('data-selected','true');
 expect(flow.props.multiSelectionKeyCode).toEqual(['Shift','Meta','Control']);
});

it('recovers keyboard movement when deleting a dragged node without an SDK drag-stop callback',async()=>{
 seed(true);render(<VideoStudio askAi={vi.fn()}/>);await screen.findByRole('button',{name:'动画测试节点'});
 await waitFor(()=>expect(flow.props.nodesDraggable).toBe(true));
 act(()=>flow.props.onNodesChange([{type:'select',id:'one',selected:true}]));
 act(()=>flow.props.onNodeDragStart({},flow.props.nodes[0],[flow.props.nodes[0]]));
 act(()=>flow.props.onNodesChange([{type:'position',id:'one',position:{x:230,y:170},dragging:true}]));
 const selected=screen.getByRole('button',{name:'动画测试节点'});selected.focus();fireEvent.keyDown(selected,{key:'Delete'});
 await waitFor(()=>expect(saved().graph.nodes.map((n:any)=>n.id)).toEqual(['two']));
 act(()=>flow.props.onNodesChange([{type:'position',id:'one',position:{x:300,y:170},dragging:false}]));
 act(()=>flow.props.onNodesChange([{type:'select',id:'two',selected:true}]));
 fireEvent.keyDown(screen.getByRole('button',{name:'另一个节点'}),{key:'ArrowRight'});
 await waitFor(()=>expect(saved().graph.nodes[0].position).toEqual({x:505,y:120}));
});

it.each(['mouseup','pointercancel','blur'])('settles an interrupted %s gesture even if the SDK omits drag stop',async name=>{
 seed();render(<VideoStudio askAi={vi.fn()}/>);await screen.findByRole('button',{name:'动画测试节点'});
 await waitFor(()=>expect(flow.props.nodesDraggable).toBe(true));
 act(()=>flow.props.onNodesChange([{type:'select',id:'one',selected:true}]));
 act(()=>flow.props.onNodeDragStart({},flow.props.nodes[0],[flow.props.nodes[0]]));
 act(()=>flow.props.onNodesChange([{type:'position',id:'one',position:{x:230,y:170},dragging:true}]));
 await act(async()=>{window.dispatchEvent(new Event(name));await new Promise(resolve=>setTimeout(resolve,1));});
 expect(screen.getByRole('button',{name:'动画测试节点'})).toHaveAttribute('data-x','80');expect(saved().headRevision).toBe('initial');
 fireEvent.keyDown(screen.getByRole('button',{name:'动画测试节点'}),{key:'ArrowRight'});
 await waitFor(()=>expect(saved().graph.nodes[0].position).toEqual({x:85,y:120}));
});

it('keeps covered canvas nodes inert while the workbench is expanded without editing the project',async()=>{
 const before=seed();render(<VideoStudio askAi={vi.fn()}/>);await screen.findByRole('button',{name:'动画测试节点'});
 fireEvent.click(screen.getByRole('button',{name:'动画测试节点'}));
 fireEvent.click(screen.getByRole('button',{name:'展开创作面板'}));
 expect(flow.props.inert).toBe('');expect(flow.props['aria-hidden']).toBe(true);expect(flow.props.nodesDraggable).toBe(false);
 fireEvent.click(screen.getByRole('button',{name:'收起创作面板'}));
 expect(flow.props.inert).toBeUndefined();expect(flow.props['aria-hidden']).toBeUndefined();expect(flow.props.nodesDraggable).toBe(true);
 expect(saved().graph.nodes).toEqual(before.graph.nodes);expect(saved().headRevision).toBe(before.headRevision);
});

it.each([false,true])('uses consistent explicit viewport motion and respects reduced motion=%s',async reduced=>{
 vi.stubGlobal('matchMedia',vi.fn((query:string)=>({matches:query.includes('prefers-reduced-motion')&&reduced,media:query,addListener:vi.fn(),removeListener:vi.fn(),addEventListener:vi.fn(),removeEventListener:vi.fn(),dispatchEvent:vi.fn()})));
 seed();render(<VideoStudio askAi={vi.fn()}/>);await screen.findByRole('button',{name:'动画测试节点'});
 fireEvent.click(screen.getByRole('button',{name:'适应画布'}));expect(flow.fitView).toHaveBeenLastCalledWith(expect.objectContaining({duration:reduced?0:240}));
 fireEvent.change(screen.getByRole('combobox',{name:'画布缩放'}),{target:{value:'75'}});expect(flow.zoomTo).toHaveBeenLastCalledWith(.75,{duration:reduced?0:240});
});
