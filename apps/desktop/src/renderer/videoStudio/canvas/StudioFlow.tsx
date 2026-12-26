import {portraitFor} from './ScriptCast';
import {sceneMovie} from '../modeling/sceneMovie';
import {indexStoryboardFrames,type StoryboardFrames} from './storyboardFrames';
import { Handle, MarkerType, Position, useStore, type Connection, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { memo, type CSSProperties, type MouseEvent } from 'react';
import { ChevronDown, Link2, Plus, Trash2, Tag } from "lucide-react";
import { linkedStoryboardText } from "@jarvis/runtime/videoStudio/browser";
import type { CapabilityDefinition, CapabilityPort, StudioAsset, StudioNode, VideoProject, createVideoStudioCapabilityRegistry } from "@jarvis/runtime/videoStudio/browser";
import { firstFramePreview, indexFirstFrames } from "../firstFrameSources";
import { editingInputs } from "../editing/editingNode";
import { visibleStudioInputs,studioAcceptedInputKinds,studioPortTypeLabel,visibleStudioOutputPorts } from './studioPortPresentation';
import {selectStudioConnectionOrigin,sameStudioConnectionOrigin,studioPortFeedback,studioPortFeedbackText,type StudioPortFeedback} from './studioConnectionFeedback';
import { StudioNodeContent, StudioNodeIcon, studioNodeKind } from "./StudioNodePresentation";
import { studioNodeAction, studioNodeCategory, studioPortLabel as portLabel, studioStatusLabel as statusLabel } from "./studioNodeUi";

type StudioFlowData = {
  capability?: CapabilityDefinition;
  node: StudioNode;
  sceneVideo?: string;
  preview?: StudioAsset;
  firstFrame?: StudioAsset;
  title: string;
  boardWidth?: number;
  shotFrames?: StoryboardFrames;
  linkedText?: string;
  onPromptChange(value: string): void;
  timeline: VideoProject["timeline"];
  incomingCount: number; outgoingCount: number; connectedInputs: string[]; connectedOutputs: string[]; boundInputs:string[]; legacyTimelineOutput?: boolean;
  onDelete(): void; deleteLocked:boolean;
  onOpen(): void; onInput(): void; onContinue(portId: string, point: { x: number; y: number }): void; chainLocked: boolean;
  nextPorts: string[];
  isConnectionAllowed?(connection:Connection):boolean;
  editingSummary?: { sources: number; ready: number };
};

export type StudioFlowNode = Node<StudioFlowData, "studio">;

function feedbackClass(feedback:StudioPortFeedback|undefined):string {
  return feedback==='origin'?'is-connection-origin':feedback==='valid'?'can-connect':feedback==='invalid'?'cannot-connect':'';
}
function StudioPortLabel({port,feedback,label}:{port:CapabilityPort;label?:string;feedback?:StudioPortFeedback}):JSX.Element {
  return <span className="studio-port-label" aria-hidden="true"><b>{label ?? portLabel(port.id)}{port.required&&<i>*</i>}</b>{label!==studioPortTypeLabel(port)&&<small>{studioPortTypeLabel(port)}</small>}{feedback&&<em className="studio-port-hint">{feedback==='origin'?'起点':feedback==='valid'?'可连':'不可连'}</em>}</span>;
}
const StudioFlowNodeCard = memo(function StudioFlowNodeCard({ data, selected, isConnectable }: NodeProps<StudioFlowNode>): JSX.Element {
  const connectionOrigin=useStore(selectStudioConnectionOrigin,sameStudioConnectionOrigin);
  const capability = data.capability;
  const inputs = visibleStudioInputs(capability,[...data.connectedInputs,...(data.boundInputs ?? [])]);
  const inputLabel = (id:string) => data.node.capabilityId==='storyboard.plan' && id==='brief' ? '文本' : portLabel(id);
  const outputPorts = visibleStudioOutputPorts(capability,data.node.capabilityId,Boolean(data.legacyTimelineOutput));
  const media=['image.generate','image.edit','video.generate'].includes(data.node.capabilityId);
  const connectable=isConnectable && !data.chainLocked;
  function continueFrom(event: MouseEvent<HTMLButtonElement>, port: string) {
    event.stopPropagation();
    const button = event.currentTarget;
    // Keyboard activation has no pointer position. Measure before closing the port list.
    const rect = event.detail === 0 ? button.getBoundingClientRect() : undefined;
    button.closest('details')?.removeAttribute('open');
    data.onContinue(port, rect ? { x: rect.left, y: rect.top } : { x: event.clientX, y: event.clientY });
  }
  return (
    <article data-media={media||undefined} data-linking={!!connectionOrigin||undefined} style={data.boardWidth ? {'--board-width':data.boardWidth+'px'} as CSSProperties : undefined} aria-label={`${data.title}节点`} className={`studio-flow-node node-kind-${studioNodeKind(data.node.capabilityId)} ${selected ? "selected" : ""} status-${data.node.status}`}>
      {inputs.map((port, index) => {
        const feedback=studioPortFeedback(connectionOrigin,data.node.id,port.id,'target',connectable,data.isConnectionAllowed);
        return <Handle
          id={port.id}
          key={port.id}
          position={Position.Left}
          style={{ top: `calc(50% + ${(media?15.5:0)+(index - (inputs.length - 1) / 2) * 25}px)` }}
          title={`输入 · ${inputLabel(port.id)} · ${studioPortTypeLabel(port)} · ${port.required?'必需':'可选'} · ${data.connectedInputs.includes(port.id)?'已连线':data.boundInputs?.includes(port.id)?'直接输入':'未连线'}`}
          aria-label={`${data.title}：输入 ${inputLabel(port.id)}，${studioPortTypeLabel(port)}，${port.required?'必需':'可选'}，${data.connectedInputs.includes(port.id)?'已连线':data.boundInputs?.includes(port.id)?'直接输入':'未连线'}`}
          role="group" aria-disabled={!connectable} isConnectable={connectable}
          aria-description={studioPortFeedbackText(feedback)} data-connection-hint={feedback}
          className={`${data.connectedInputs.includes(port.id)?'is-connected':''} ${data.boundInputs?.includes(port.id)?'has-direct-input':''} ${feedbackClass(feedback)}`}
          type="target"
        ><StudioPortLabel label={data.node.capabilityId==='storyboard.plan' ? inputLabel(port.id) : undefined} port={port} feedback={feedback}/></Handle>;
      })}
      <header>
        <span className="studio-node-icon"><StudioNodeIcon node={data.node} /></span>
        <div>
          <strong title={data.title}>{data.title}</strong>
          <small>{studioNodeCategory(data.node)}</small>
        </div>
        <i className={`studio-node-status status-${data.node.status}`}>{statusLabel(data.node.status)}</i>
        {media?<button type="button" className="mc-card-tag nodrag nopan" aria-label={'打开'+data.title+'设置'} title="打开生成设置"
          onClick={event=>{event.stopPropagation();data.onOpen();}}><Tag size={16}/></button>:<button type="button" className="studio-card-delete nodrag nopan"
 disabled={data.deleteLocked}
          aria-label={`删除节点：${data.title}`} title="删除节点，可撤销"
          onClick={event=>{event.stopPropagation();data.onDelete();}}><Trash2 size={15} aria-hidden="true"/></button>}
      </header>
      <StudioNodeContent sceneVideo={data.sceneVideo} node={data.node} shotFrames={data.shotFrames} linkedText={data.linkedText} preview={data.preview} firstFrame={data.firstFrame} selected={selected} onPromptChange={data.chainLocked ? undefined : data.onPromptChange} timeline={data.timeline} editingSummary={data.editingSummary} />
      {media?<div className="mc-card-links nodrag nopan">
        <button type="button" aria-label={'查看输入：'+data.title} title="查看输入连线" onClick={event=>{event.stopPropagation();data.onInput();}}><Plus size={16}/></button>
        <button type="button" aria-label={'接续节点：'+data.title} title="添加下游节点" disabled={data.chainLocked||!data.nextPorts.length}
          onClick={event=>continueFrom(event, data.nextPorts[0])}><Plus size={16}/></button>
      </div>:<footer className="studio-node-actions nodrag nopan">
        <button type="button" className="studio-node-open" onClick={event=>{event.stopPropagation();data.onOpen()}}>{studioNodeAction(data.node)}<ChevronDown size={13}/></button>
      {Boolean(capability?.inputPorts.length) && <button type="button" className="studio-node-input-action nodrag nopan" aria-label={`查看输入：${data.title}`} title="查看输入与参考素材" onClick={event => { event.stopPropagation(); data.onInput(); }}><Link2 size={14} aria-hidden="true"/><span>输入{data.incomingCount ? ` ${data.incomingCount}` : ""}</span></button>}
        {data.nextPorts.length===1?<button type="button" disabled={data.chainLocked} aria-label={`接续节点：${data.title}`} title="添加并连接下一节点" onClick={event=>continueFrom(event, data.nextPorts[0])}><Plus size={13}/>接续</button>:data.nextPorts.length>1?<details onClick={event=>event.stopPropagation()} onKeyDown={event=>{
          if (event.key !== 'Escape' || !event.currentTarget.open) return;
          event.stopPropagation();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }}><summary aria-label={`接续节点：${data.title}`}>接续 <Plus size={13}/></summary><div>{data.nextPorts.map(port=><button type="button" disabled={data.chainLocked} key={port} onClick={event=>continueFrom(event, port)}>{portLabel(port)}输出</button>)}</div></details>:null}
      </footer>}
      {connectable && connectionOrigin?.nodeId===data.node.id && <span className="studio-connection-help" role="status">选择高亮端口连接；再点起点可取消点选。</span>}
      {outputPorts.map((port, index) => {
        const feedback=studioPortFeedback(connectionOrigin,data.node.id,port.id,'source',connectable,data.isConnectionAllowed);
        return <Handle
          id={port.id}
          key={port.id}
          position={Position.Right}
          style={{ top: `calc(50% + ${(media?15.5:0)+(index - (outputPorts.length - 1) / 2) * 25}px)` }}
          title={`输出 · ${portLabel(port.id)} · ${studioPortTypeLabel(port)} · ${data.connectedOutputs.includes(port.id)?'已连线':'未连线'}`}
          aria-label={`${data.title}：输出 ${portLabel(port.id)}，${studioPortTypeLabel(port)}，${data.connectedOutputs.includes(port.id)?'已连线':'未连线'}`}
          role="group" aria-disabled={!connectable} isConnectable={connectable}
          aria-description={studioPortFeedbackText(feedback)} data-connection-hint={feedback}
          className={`${data.connectedOutputs.includes(port.id)?'is-connected':''} ${feedbackClass(feedback)}`}
          type="source"
        ><StudioPortLabel port={port} feedback={feedback}/></Handle>;
      })}
    </article>
  );
}, (before,after)=>before.id===after.id && before.data===after.data && before.selected===after.selected && before.isConnectable===after.isConnectable);

export const nodeTypes = { studio: StudioFlowNodeCard };

type CanvasInteraction = {
  selectedId: string; selectedIds?:string[];
  deleteLocked:boolean; onDelete(nodeId:string):void;
  chainLocked: boolean;
  isConnectionAllowed?(connection:Connection):boolean;
  onPromptChange(nodeId: string, value: string): void;
  onOpen(nodeId: string): void;
  onInput(nodeId: string): void;
  onContinue(nodeId: string, portId: string, point: { x: number; y: number }): void;
};

export function flowNodes(project: VideoProject, registry: ReturnType<typeof createVideoStudioCapabilityRegistry>, actions: CanvasInteraction): StudioFlowNode[] {
  const acceptedKinds = studioAcceptedInputKinds(registry);
  const firstFrames = indexFirstFrames(project);
  const storyboardFrames = indexStoryboardFrames(project,true);
  const selected = new Set(actions.selectedIds);
  const ports = new Map<string, {inputs:string[];outputs:string[]}>();
  for (const edge of project.graph.edges) {
    const incoming=ports.get(edge.targetNodeId)??{inputs:[],outputs:[]};
    incoming.inputs.push(edge.targetPortId); ports.set(edge.targetNodeId,incoming);
    const outgoing=ports.get(edge.sourceNodeId)??{inputs:[],outputs:[]};
    outgoing.outputs.push(edge.sourcePortId); ports.set(edge.sourceNodeId,outgoing);
  }
  return project.graph.nodes.map(node => {
    const capability = registry.get(node.capabilityId, node.capabilityVersion);
    const child=node.capabilityId==='storyboard.shot';
    const textInput=child&&project.graph.edges.find(e=>e.targetNodeId===node.id&&e.targetPortId==='text');
    const childText=textInput&&project.graph.nodes.find(n=>n.id===textInput.sourceNodeId)?.params.prompt;
    const connectedInputs = ports.get(node.id)?.inputs ?? [];
    const connectedOutputs = ports.get(node.id)?.outputs ?? [];
    // Old projects often have a following node only 430 px away. Keep its position
    // and make the sheet horizontally scrollable instead of covering the next node.
    const boardWidth = node.capabilityId === 'storyboard.plan' ? project.graph.nodes.reduce((width,other)=>{
      const dx=other.position.x-node.position.x;
      return dx > 0 && Math.abs(other.position.y-node.position.y)<420 ? Math.min(width,Math.max(380,dx-60)) : width;
    },740) : undefined;
    const ref=node.inputs.reference?.find(item=>item.kind==='asset');
    const inputPreview=ref?.kind==='asset'?project.assetIndex[ref.assetId]:firstFramePreview(project,node,firstFrames);
    const outputs = node.outputAssetIds.map(id => project.assetIndex[id]).filter(Boolean);
    const sources = node.capabilityId === "timeline.compose" ? editingInputs(project, node.id) : undefined;
    const legacyTimelineOutput = connectedOutputs.includes("timeline");
    const nextPorts = capability?.outputPorts.filter(port =>
      (node.capabilityId !== "timeline.compose" || port.id !== "timeline" || legacyTimelineOutput)
      && port.assetKinds.some(kind => acceptedKinds.has(kind))
    ).map(port => port.id) ?? [];
    return {
      id: node.id,
      type: "studio",
      ariaLabel: `${node.title}，${studioNodeCategory(node)}，${statusLabel(node.status)}`,
      position: node.position,
      selected: node.id === actions.selectedId || selected.has(node.id),
      data: {
        capability, node, sceneVideo:sceneMovie(project,node), boardWidth, shotFrames:storyboardFrames.get(child?String(node.params.boardId):node.id), linkedText:child?String(childText||''):linkedStoryboardText(project,node), title: node.title, timeline: project.timeline,
        isConnectionAllowed:actions.isConnectionAllowed,
        preview: outputs.find(asset => ["image", "video", "audio"].includes(asset.kind)) ?? outputs[0],
        firstFrame: node.capabilityId==='character.design'?portraitFor(project,node).asset:['video.generate','image.edit','image.generate'].includes(node.capabilityId)?inputPreview:undefined,
        editingSummary: sources && { sources: sources.length, ready: new Set(sources.flatMap(input => input.assets.map(asset => asset.id))).size },
        legacyTimelineOutput, nextPorts, connectedInputs, connectedOutputs, boundInputs:Object.entries(node.inputs).filter(([,bindings])=>bindings.length>0).map(([id])=>id),
        incomingCount: connectedInputs.length, outgoingCount: connectedOutputs.length,
        deleteLocked:actions.deleteLocked, onDelete:()=>actions.onDelete(node.id),
        chainLocked: actions.chainLocked,
        onOpen: () => actions.onOpen(node.id),
        onInput: () => actions.onInput(node.id),
        onContinue: (portId, point) => actions.onContinue(node.id, portId, point),
        onPromptChange: value => actions.onPromptChange(node.id, value)
      }
    };
  });
}

export function flowEdges(project: VideoProject, selectedIds: string[] = [], cyclic?: ReadonlySet<string>): Edge[] {
  const selected = new Set(selectedIds);
  const nodeById=new Map(project.graph.nodes.map(node=>[node.id,node]));
  return project.graph.edges.map(edge => ({
    id: edge.id,
    source: edge.sourceNodeId,
    sourceHandle: edge.sourcePortId,
    target: edge.targetNodeId,
    targetHandle: edge.targetPortId,
    type: (nodeById.get(edge.targetNodeId)?.position.x ?? 0) <= (nodeById.get(edge.sourceNodeId)?.position.x ?? 0)
      ? "smoothstep" : "default",
    label: portLabel(edge.sourcePortId)===portLabel(edge.targetPortId) ? portLabel(edge.sourcePortId) : `${portLabel(edge.sourcePortId)} → ${portLabel(edge.targetPortId)}`,
    ariaLabel:`${nodeById.get(edge.sourceNodeId)?.title??'来源节点不存在'}的${portLabel(edge.sourcePortId)} → ${nodeById.get(edge.targetNodeId)?.title??'目标节点不存在'}的${portLabel(edge.targetPortId)}`,
    interactionWidth:28,
    labelBgPadding:[7,4],labelBgBorderRadius:5,
    animated: nodeById.get(edge.targetNodeId)?.status === 'running',
    markerEnd: { type: MarkerType.ArrowClosed },
    className: `studio-flow-edge ${cyclic?.has(edge.id)?'is-cyclic':''} ${selected.has(edge.sourceNodeId) || selected.has(edge.targetNodeId) ? 'is-adjacent' : ''} ${nodeById.get(edge.targetNodeId)?.status==='failed'?'is-failed':''}`
  }));
}
