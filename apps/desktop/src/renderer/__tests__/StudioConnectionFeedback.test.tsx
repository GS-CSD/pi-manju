import '@testing-library/jest-dom/vitest';
import {useLayoutEffect} from 'react';
import {act,cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {ReactFlowProvider,useStoreApi} from '@xyflow/react';
import {createEmptyVideoProject,createVideoStudioCapabilityRegistry,canConnectCanvasAgents,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {flowNodes,flowEdges,nodeTypes} from '../videoStudio/canvas/StudioFlow';
import {selectStudioConnectionOrigin,sameStudioConnectionOrigin,studioPortFeedback,type StudioConnectionOrigin} from '../videoStudio/canvas/studioConnectionFeedback';

// The store/subscription is the real SDK; only Handle DOM is isolated from node measurement.
vi.mock('@xyflow/react',async importOriginal=>({
 ...await importOriginal<typeof import('@xyflow/react')>(),
 Handle:({children,position,isConnectable,...rest}:any)=><div {...rest} data-connectable={String(isConnectable)}>{children}</div>
}));
afterEach(cleanup);
const registry=createVideoStudioCapabilityRegistry();
function seed(){
 const p=createEmptyVideoProject({id:'connection-test',title:'本地测试',prompt:'',createdAt:'2026-12-09T00:00:00Z',initialRevisionId:'r'});
 const node=(id:string):StudioNode=>({id,title:id,capabilityId:'script.write',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{prompt:''},status:'draft',approval:'required',outputAssetIds:[]});
 p.graph.nodes=[node('A'),node('B')];return p;
}
const origin:StudioConnectionOrigin={nodeId:'A',id:'script',type:'source'};
function allowed(p:VideoProject){return vi.fn((c:{source:string;sourceHandle:string|null;target:string;targetHandle:string|null})=>Boolean(c.sourceHandle&&c.targetHandle)&&canConnectCanvasAgents(p,{id:'candidate_connection',sourceNodeId:c.source,sourcePortId:c.sourceHandle!,targetNodeId:c.target,targetPortId:c.targetHandle!}));}
it('selects the native drag or click origin without subscribing to cursor coordinates',()=>{
 const click={connection:{fromHandle:null},connectionClickStartHandle:origin};expect(selectStudioConnectionOrigin(click)).toBe(origin);
 const dragging={connection:{fromHandle:origin,cursor:{x:10,y:20}},connectionClickStartHandle:null};
 const moved={...dragging,connection:{...dragging.connection,cursor:{x:800,y:500}}};
 expect(selectStudioConnectionOrigin(dragging)).toBe(selectStudioConnectionOrigin(moved));
 expect(sameStudioConnectionOrigin(origin,{...origin})).toBe(true);
 expect(sameStudioConnectionOrigin(origin,{...origin,id:'other'})).toBe(false);
 expect(selectStudioConnectionOrigin({connection:{fromHandle:null},connectionClickStartHandle:null})).toBeNull();
});
it('normalizes connections started from an input before using the original validator',()=>{
 const p=seed(),check=allowed(p);
 expect(studioPortFeedback({nodeId:'B',id:'brief',type:'target'},'A','script','source',true,check)).toBe('valid');
 expect(check).toHaveBeenCalledWith({source:'A',sourceHandle:'script',target:'B',targetHandle:'brief'});
 expect(studioPortFeedback(origin,'A','script','source',true,check)).toBe('origin');
 const calls=check.mock.calls.length;expect(studioPortFeedback(origin,'B','script','source',true,check)).toBe('invalid');expect(check).toHaveBeenCalledTimes(calls);
});
it.each(['duplicate','cycle','bound-input','wrong-kind'] as const)('shares the original %s rejection without inventing another business rule',kind=>{
 const p=seed();
 if(kind==='duplicate')p.graph.edges.push({id:'existing',sourceNodeId:'A',sourcePortId:'script',targetNodeId:'B',targetPortId:'brief'});
 if(kind==='cycle')p.graph.edges.push({id:'back',sourceNodeId:'B',sourcePortId:'script',targetNodeId:'A',targetPortId:'brief'});
 if(kind==='bound-input'){
  p.assetIndex.text={id:'text',kind:'text',name:'直接输入',uri:'jarvis-text:text',text:'本地',createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
  p.graph.nodes[1].inputs.brief=[{kind:'asset',assetId:'text'}];
 }
 if(kind==='wrong-kind')p.graph.nodes[0].capabilityId='image.generate';
 const from=kind==='wrong-kind'?{...origin,id:'image'}:origin,check=allowed(p),before=structuredClone(p);
 expect(studioPortFeedback(from,'B','brief','target',true,check)).toBe('invalid');expect(check).toHaveBeenCalledOnce();expect(p).toEqual(before);
});
it('never calls business validation or advertises a candidate while the port is locked',()=>{
 const check=allowed(seed());expect(studioPortFeedback(origin,'B','brief','target',false,check)).toBeUndefined();expect(check).not.toHaveBeenCalled();
});
it('follows real SDK store start/end and ignores unrelated store updates without mutating the graph',()=>{
 const p=seed(),before=structuredClone(p),check=allowed(p);let api:ReturnType<typeof useStoreApi>;
 function Bridge(){const store=useStoreApi();useLayoutEffect(()=>{api=store;},[store]);return null;}
 const nodes=flowNodes(p,registry,{selectedId:'',deleteLocked:false,chainLocked:false,isConnectionAllowed:check,onDelete:vi.fn(),onPromptChange:vi.fn(),onOpen:vi.fn(),onInput:vi.fn(),onContinue:vi.fn()});
 const Card=nodeTypes.studio;
 render(<ReactFlowProvider><Bridge/>{nodes.map(n=><Card key={n.id} id={n.id} data={n.data} type="studio" selected={false} dragging={false} draggable selectable deletable isConnectable zIndex={0} positionAbsoluteX={0} positionAbsoluteY={0}/>)}</ReactFlowProvider>);
 const input=()=>screen.getByRole('group',{name:'B：输入 需求，文本，必需，未连线'});
 expect(check).not.toHaveBeenCalled();
 act(()=>api.setState({connectionClickStartHandle:{nodeId:'A',id:'script',type:'source'}}));
 expect(input()).toHaveClass('can-connect');expect(input()).toHaveAttribute('aria-description','可连接；不代表素材或执行已就绪');expect(input()).toHaveAttribute('data-connectable','true');
 expect(screen.getByRole('group',{name:'A：输出 脚本，文本，未连线'})).toHaveClass('is-connection-origin');expect(screen.getByRole('status')).toHaveTextContent('再点起点可取消点选');
 const calls=check.mock.calls.length;act(()=>api.setState({ariaLiveMessage:'unrelated update'}));expect(check).toHaveBeenCalledTimes(calls);
 act(()=>api.setState({connectionClickStartHandle:null}));expect(input()).not.toHaveClass('can-connect');expect(screen.queryByRole('status')).toBeNull();expect(p).toEqual(before);
});
it('collapses equal port names to one label while keeping endpoint IDs and accessible directions intact',()=>{
 const p=seed();p.graph.nodes[0].capabilityId='brief.input';p.graph.edges.push({id:'same-name',sourceNodeId:'A',sourcePortId:'brief',targetNodeId:'B',targetPortId:'brief'});
 const edge=flowEdges(p)[0];expect(edge.label).toBe('需求');expect(edge.sourceHandle).toBe('brief');expect(edge.targetHandle).toBe('brief');expect(edge.ariaLabel).toBe('A的需求 → B的需求');
});
it('enlarges only the transparent edge hit band and describes both ends without changing execution state',()=>{
 const p=seed();p.graph.nodes[1].status='failed';p.graph.edges.push({id:'edge',sourceNodeId:'A',sourcePortId:'script',targetNodeId:'B',targetPortId:'brief'});
 const before=structuredClone(p),edge=flowEdges(p)[0];expect(edge.interactionWidth).toBe(28);expect(edge.ariaLabel).toBe('A的脚本 → B的需求');expect(edge.className).toContain('is-failed');expect(edge.animated).toBe(false);expect(p).toEqual(before);
});

it('highlights only the selected branch and routes a returning wire around the cards',()=>{
 const p=seed();
 p.graph.nodes[0].position.x=400;
 p.graph.nodes.push({...p.graph.nodes[1],id:'C',position:{x:800,y:0}});
 p.graph.edges.push({id:'ab',sourceNodeId:'A',sourcePortId:'script',targetNodeId:'B',targetPortId:'brief'},
   {id:'bc',sourceNodeId:'B',sourcePortId:'script',targetNodeId:'C',targetPortId:'brief'});
 const [back,forward]=flowEdges(p,['A']);
 expect(back.className).toContain('is-adjacent');
 expect(forward.className).not.toContain('is-adjacent');
 expect(back.type).toBe('smoothstep');
 expect(forward.type).toBe('default');
 expect(flowEdges(p)[0].className).not.toContain('is-adjacent');
});
