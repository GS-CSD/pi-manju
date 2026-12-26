import '@testing-library/jest-dom/vitest';
import {cloneElement} from 'react';
import {ReactFlowProvider} from '@xyflow/react';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {createEmptyVideoProject,createVideoStudioCapabilityRegistry,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {flowNodes,nodeTypes} from '../videoStudio/canvas/StudioFlow';
import {visibleStudioOutputPorts} from '../videoStudio/canvas/studioPortPresentation';

vi.mock('@xyflow/react',async importOriginal=>({
 ...await importOriginal<typeof import('@xyflow/react')>(),
 Handle:({id,type,children,style,className,isConnectable,...rest}:any)=><div role={rest.role} aria-label={rest['aria-label']} aria-disabled={rest['aria-disabled']} title={rest.title} data-testid={`port-${type}-${id}`} data-connectable={String(isConnectable)} style={style} className={className}>{children}</div>
}));
afterEach(cleanup);
const registry=createVideoStudioCapabilityRegistry();
function seed(){
 const p=createEmptyVideoProject({id:'port-test',title:'IO',prompt:'local',createdAt:'2026-12-09T00:00:00Z',initialRevisionId:'r'});
 const n:StudioNode={id:'script',title:'剧本',capabilityId:'script.write',capabilityVersion:'1',position:{x:80,y:100},params:{prompt:''},inputs:{},status:'draft',approval:'required',outputAssetIds:[]};
 p.graph.nodes=[n];return p;
}
function card(project:VideoProject,locked=false,connectable=true){
 const actions={selectedId:'',deleteLocked:locked,chainLocked:locked,onDelete:vi.fn(),onPromptChange:vi.fn(),onOpen:vi.fn(),onInput:vi.fn(),onContinue:vi.fn()};
 const node=flowNodes(project,registry,actions)[0],Card=nodeTypes.studio;
 const element=<Card id={node.id} data={node.data} type="studio" selected={false} dragging={false} draggable selectable deletable isConnectable={connectable} zIndex={0} positionAbsoluteX={80} positionAbsoluteY={100}/>;
 return {element,actions};
}
it('distinguishes a direct binding from a wire and describes required input/output types',()=>{
 const p=seed();p.graph.nodes[0].inputs.brief=[{kind:'literal',value:'private draft'}];render(card(p).element,{wrapper:ReactFlowProvider});
 expect(screen.getByTestId('port-target-brief')).toHaveAccessibleName('剧本：输入 需求，文本，必需，直接输入');
 expect(screen.getByTestId('port-target-brief')).toHaveClass('has-direct-input');
 expect(screen.getByTestId('port-target-brief')).not.toHaveClass('is-connected');
 expect(screen.getByTestId('port-source-script')).toHaveAccessibleName('剧本：输出 脚本，文本，未连线');
 expect(screen.queryByText('private draft')).not.toBeInTheDocument();
});
it('keeps the existing port positions and respects both global and per-node connection locks',()=>{
 const p=seed();p.graph.edges.push({id:'existing',sourceNodeId:'upstream',sourcePortId:'brief',targetNodeId:'script',targetPortId:'brief'});
 const initial=card(p),view=render(initial.element,{wrapper:ReactFlowProvider}),port=()=>screen.getByTestId('port-target-brief');
 expect(port()).toHaveClass('is-connected');expect(port()).toHaveStyle({top:'calc(50% + 0px)'});expect(port()).toHaveAttribute('data-connectable','true');
 view.rerender(cloneElement(initial.element,{isConnectable:false}));expect(port()).toHaveAttribute('aria-disabled','true');expect(port()).toHaveAttribute('data-connectable','false');
 view.rerender(card(p,true,true).element);expect(port()).toHaveAttribute('data-connectable','false');
});
it('keeps node input/continuation actions on their original callbacks without editing the project',()=>{
 const p=seed(),before=structuredClone(p),{element,actions}=card(p);render(element,{wrapper:ReactFlowProvider});
 fireEvent.click(screen.getByRole('button',{name:'查看输入：剧本'}));expect(actions.onInput).toHaveBeenCalledWith('script');
 fireEvent.click(screen.getByRole('button',{name:'接续节点：剧本'}));expect(actions.onContinue).toHaveBeenCalledWith('script','script',{x:0,y:0});
 expect(p).toEqual(before);expect(actions.onDelete).not.toHaveBeenCalled();
});
it('anchors keyboard continuation to its button and preserves pointer coordinates',()=>{
 const {element,actions}=card(seed());render(element,{wrapper:ReactFlowProvider});
 const next=screen.getByRole('button',{name:'接续节点：剧本'});
 vi.spyOn(next,'getBoundingClientRect').mockReturnValue(new DOMRect(210,320,72,34));
 fireEvent.click(next,{detail:0});
 expect(actions.onContinue).toHaveBeenLastCalledWith('script','script',{x:210,y:320});
 fireEvent.click(next,{detail:1,clientX:224,clientY:335});
 expect(actions.onContinue).toHaveBeenLastCalledWith('script','script',{x:224,y:335});
});
it('keeps the input and continuation actions together in the card footer, away from the port targets',()=>{
 render(card(seed()).element,{wrapper:ReactFlowProvider});
 const input=screen.getByRole('button',{name:'查看输入：剧本'}),next=screen.getByRole('button',{name:'接续节点：剧本'});
 expect(input).toHaveAttribute('title','查看输入与参考素材');expect(next).toHaveAttribute('title','添加并连接下一节点');expect(next).toHaveTextContent('接续');
 const footer=screen.getByLabelText('剧本节点').querySelector('footer');
 expect(footer).toContainElement(input);expect(footer).toContainElement(next);
 expect(footer?.querySelector('[data-testid^="port-"]')).toBeNull();
});
it('retains the legacy timeline output only when its existing connection requires it',()=>{
 const cap=registry.get('timeline.compose','1');
 expect(visibleStudioOutputPorts(cap,'timeline.compose',false).some(p=>p.id==='timeline')).toBe(false);
 expect(visibleStudioOutputPorts(cap,'timeline.compose',true).some(p=>p.id==='timeline')).toBe(true);
});
it('shows text and image handles for a new board and keeps connected legacy handles',()=>{
 const project=seed(), board=project.graph.nodes[0];
 board.capabilityId='storyboard.plan';board.title='分镜';
 const view=render(card(project).element,{wrapper:ReactFlowProvider});
 expect(screen.getAllByTestId(/^port-target-/)).toHaveLength(2);
 expect(screen.getByTestId('port-target-brief')).toHaveAccessibleName(/输入 文本/);
 expect(screen.getByTestId('port-target-reference')).toHaveAccessibleName(/输入 参考图，图片/);
 board.inputs.characterCards=[{kind:'literal',value:'旧角色卡'}];
 view.rerender(card(project).element);
 expect(screen.getByTestId('port-target-characterCards')).toHaveAccessibleName(/直接输入/);
});

it('displays the second generated frame in the correct canvas row when the first is pending',async()=>{
 const {formatShotTable,planShotImages}=await import('@jarvis/runtime/videoStudio/browser');
 const project=seed(),board=project.graph.nodes[0];
 const table={shared:'暮色',rows:['群山','小船'].map(description=>({description,motion:'缓推',duration:4,source:''}))};
 board.capabilityId='storyboard.plan';board.params.prompt=formatShotTable(table);
 const {prompt,shot}=planShotImages(board.id,table,2)[0];
 project.graph.nodes.push({...board,id:'frame',capabilityId:'image.generate',params:{prompt,timedShot:shot},
   status:'succeeded',outputAssetIds:['photo'],position:{x:1000,y:100}});
 project.graph.edges.push({id:'wire',sourceNodeId:board.id,sourcePortId:'storyboard',targetNodeId:'frame',targetPortId:'prompt'});
 project.assetIndex.photo={id:'photo',name:'首帧',kind:'image',uri:'https://example.invalid/boat.png',
   createdAt:'now',provenance:{source:'generated',nodeId:'frame',parentAssetIds:[]}};
 render(card(project).element,{wrapper:ReactFlowProvider});
 const rows=screen.getAllByRole('row');
 expect(rows[1]).toHaveTextContent('待生图');
 expect(rows[2].querySelector('img')).toHaveAttribute('src',project.assetIndex.photo.uri);
 expect(screen.getByRole('button',{name:'放大查看 画布第 2 镜首帧'})).toBeVisible();
});
