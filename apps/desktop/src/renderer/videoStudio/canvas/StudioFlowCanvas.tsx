import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import {applyNodeChanges,ReactFlow,type NodeChange,type ReactFlowProps} from '@xyflow/react';
import type {StudioFlowNode} from './StudioFlow';

type VisualNodeChange=Extract<NodeChange<StudioFlowNode>,{type:'dimensions'|'position'|'select'}>;
type Props=Omit<ReactFlowProps<StudioFlowNode>,'nodes'|'defaultNodes'|'onNodesChange'> & {
 nodes:StudioFlowNode[];
 onPositionsCommit?(nodes:StudioFlowNode[]):void;
 onSelectionIdsChange?(ids:string[]):void;
};

/** React Flow owns transient geometry; the project still owns content and saved positions. */
export function StudioFlowCanvas({nodes:sourceNodes,onPositionsCommit,onSelectionIdsChange,...props}:Props):JSX.Element {
 const [nodes,setNodes]=useState(sourceNodes);
 const visualNodes=useRef(nodes),previousSource=useRef(sourceNodes),pointerDrag=useRef(false);
 const alive=useRef(true),dragInvalidated=useRef(false),dragIds=useRef(new Set<string>());
 const gestureEpoch=useRef(0),keyboardEvent=useRef<KeyboardEvent>();
 useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const updateNodes=useCallback((next:StudioFlowNode[])=>{visualNodes.current=next;setNodes(next);},[]);
 useLayoutEffect(()=>{
  const previous=new Map(previousSource.current.map(node=>[node.id,node]));
  const nextSource=new Map(sourceNodes.map(node=>[node.id,node]));
  if(pointerDrag.current && (props.nodesDraggable===false || [...dragIds.current].some(id=>{
   const old=previous.get(id),next=nextSource.get(id);
   return !old||!next||old.position.x!==next.position.x||old.position.y!==next.position.y;
  }))){dragInvalidated.current=true;pointerDrag.current=false;dragIds.current.clear();}
  if(previousSource.current===sourceNodes && !dragInvalidated.current)return;
  previousSource.current=sourceNodes;
  const visual=new Map(visualNodes.current.map(node=>[node.id,node]));
  updateNodes(sourceNodes.map(source=>{
   const old=visual.get(source.id),prior=previous.get(source.id);
   if(!old||!prior)return source;
   const dragging=!dragInvalidated.current && old.dragging===true && prior.position.x===source.position.x && prior.position.y===source.position.y;
   return {...source,measured:old.measured??source.measured,
    position:dragging?old.position:source.position,dragging,
    // Native selection IDs are committed to the parent immediately; its final
    // choice also covers modifier clicks that follow the SDK's native event.
    selected:source.selected};
  }));
 },[sourceNodes,props.nodesDraggable,updateNodes]);
 const settlePositions=useCallback(()=>{
  const source=new Map(previousSource.current.map(node=>[node.id,node]));
  updateNodes(visualNodes.current.map(node=>({...node,position:source.get(node.id)?.position??node.position,dragging:false})));
 },[updateNodes]);
 useLayoutEffect(()=>{
  const cancel=()=>{
   if(!alive.current||!pointerDrag.current)return;
   pointerDrag.current=false;dragInvalidated.current=true;dragIds.current.clear();settlePositions();
  };
  // Run after the complete native event, not a microtask between capture/bubble
  // listeners: the SDK must get its normal end event before the abort fallback.
  const timers=new Set<number>();
  const release=()=>{
   if(!pointerDrag.current)return;
   const epoch=gestureEpoch.current;
   const timer=window.setTimeout(()=>{timers.delete(timer);if(epoch===gestureEpoch.current)cancel();},0);
   timers.add(timer);
  };
  const blur=(event:Event)=>{if(!(event.target instanceof Element))cancel();};
  const releases=['mouseup','touchend'];
  const cancels=['pointercancel','touchcancel'];
  releases.forEach(name=>window.addEventListener(name,release,true));
  cancels.forEach(name=>window.addEventListener(name,cancel,true));window.addEventListener('blur',blur);
  return()=>{timers.forEach(timer=>window.clearTimeout(timer));releases.forEach(name=>window.removeEventListener(name,release,true));cancels.forEach(name=>window.removeEventListener(name,cancel,true));window.removeEventListener('blur',blur);};
 },[settlePositions]);
 const onNodesChange=useCallback((changes:NodeChange<StudioFlowNode>[])=>{
  if(!alive.current)return;
  // eventPhase, rather than a timed flag, identifies the actual synchronous key
  // dispatch without letting a late pointer event borrow keyboard authorization.
  const fromKeyboard=Boolean(keyboardEvent.current && keyboardEvent.current.eventPhase!==0);
  // Add/delete/replace remain original project commands, never another graph-writing path.
  const visual=changes.filter((change):change is VisualNodeChange=>change.type==='dimensions'||change.type==='select'||(change.type==='position'&&(!dragInvalidated.current||fromKeyboard)));
  if(!visual.length)return;
  const next=applyNodeChanges(visual,visualNodes.current);updateNodes(next);
  if(visual.some(change=>change.type==='select'))onSelectionIdsChange?.(next.filter(node=>node.selected).map(node=>node.id));
  // Arrow-key moves finish without onNodeDragStop. They use the same original patch.
  if((!pointerDrag.current||fromKeyboard) && onPositionsCommit){
   const finished=new Set(visual.filter(change=>change.type==='position' && change.position && change.dragging!==true).map(change=>change.id));
   const moved=next.filter(node=>finished.has(node.id));
   if(moved.length){onPositionsCommit(moved);settlePositions();}
  }
 },[onPositionsCommit,onSelectionIdsChange,settlePositions,updateNodes]);
 return <ReactFlow<StudioFlowNode> {...props} nodes={nodes} onNodesChange={onNodesChange}
  onKeyDownCapture={event=>{
   if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){
    keyboardEvent.current=event.nativeEvent;
   }
   props.onKeyDownCapture?.(event);
  }}
  onNodeDragStart={(event,node,dragged)=>{
   if(!alive.current)return;
   gestureEpoch.current++;pointerDrag.current=true;dragInvalidated.current=false;
   dragIds.current=new Set((dragged.length?dragged:[node]).map(item=>item.id));
   props.onNodeDragStart?.(event,node,dragged);
  }}
  onNodeDragStop={(event,node,dragged)=>{
   if(!alive.current)return;
   try{if(!dragInvalidated.current)props.onNodeDragStop?.(event,node,dragged);}
   finally{pointerDrag.current=false;dragInvalidated.current=false;dragIds.current.clear();settlePositions();}
  }}/>;
}
