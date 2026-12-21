import type {StudioEdge, StudioGraph, StudioNode} from './model';

type Dependency = Pick<StudioEdge,'sourceNodeId'|'targetNodeId'> & {id?:string};

// The scheduler serializes stills on a board, and chained videos wait for the
// preceding segment even before its first result exists. Never persist these arcs.
export function shotDependencies(nodes: StudioNode[]): Dependency[] {
  const boards = new Map<string, {stills: Map<number,string>; clips: Map<number,StudioNode>}>();
  for (const node of nodes) {
    const tag=node.params.timedShot;
    if (!tag || typeof tag!=='object' || Array.isArray(tag) || typeof tag.boardId!=='string') continue;
    const board=boards.get(tag.boardId) ?? {stills:new Map<number,string>(),clips:new Map<number,StudioNode>()};
    boards.set(tag.boardId,board);
    if (node.capabilityId==='image.generate' && typeof tag.sequence==='number') board.stills.set(tag.sequence,node.id);
    if (node.capabilityId==='video.generate' && typeof tag.order==='number') board.clips.set(tag.order,node);
  }
  const links: Dependency[]=[];
  for (const {stills,clips} of boards.values()) {
    let prior: string|undefined;
    for (const [,id] of [...stills].sort(([a],[b])=>a-b)) {
      if (prior) links.push({sourceNodeId:prior,targetNodeId:id});
      prior=id;
    }
    for (const [order,node] of clips) {
      const previous=clips.get(order-1);
      if (previous && node.params.chainFromTail===true) links.push({sourceNodeId:previous.id,targetNodeId:node.id});
    }
  }
  for(const node of nodes){
    if(node.capabilityId!=='video.generate'||typeof node.params.continuousBoardId!=='string')continue;
    for(const sourceNodeId of boards.get(node.params.continuousBoardId)?.stills.values()??[]){
      links.push({sourceNodeId,targetNodeId:node.id});
    }
  }
  return links;
}

export type CanvasCycle = {path:string[]; edgeIds:string[]; latest?:StudioEdge; message:string};

// Iterative DFS. Only the active path belongs to the cycle, not its descendants.
export function findCanvasCycle(graph:StudioGraph, implicit=shotDependencies(graph.nodes)): CanvasCycle|undefined {
  const outgoing=new Map<string,Dependency[]>();
  for (const edge of [...implicit,...graph.edges]) {
    const list=outgoing.get(edge.sourceNodeId) ?? [];
    list.push(edge);
    outgoing.set(edge.sourceNodeId,list);
  }
  const visited=new Set<string>(), active=new Map<string,number>();
  type Frame={id:string; index:number; incoming?:Dependency};
  for (const root of graph.nodes) {
    if (visited.has(root.id)) continue;
    const stack:Frame[]=[{id:root.id,index:0}];
    active.set(root.id,0);
    while (stack.length) {
      const frame=stack[stack.length-1];
      const edge=outgoing.get(frame.id)?.[frame.index++];
      if (!edge) {
        stack.pop(); active.delete(frame.id); visited.add(frame.id);
        continue;
      }
      const next=edge.targetNodeId;
      if (visited.has(next)) continue;
      const from=active.get(next);
      if (from===undefined) {
        active.set(next,stack.length);
        stack.push({id:next,index:0,incoming:edge});
        continue;
      }
      const path=stack.slice(from).map(f=>f.id).concat(next);
      const edges=stack.slice(from+1).map(f=>f.incoming!).concat(edge);
      const edgeIds=edges.flatMap(e=>e.id?[e.id]:[]);
      const titles=new Map(graph.nodes.map(n=>[n.id,n.title]));
      const labels=path.map(id=>titles.get(id)||id);
      const route=labels.length>9?[...labels.slice(0,4),'…',...labels.slice(-4)]:labels;
      const note=edges.length>edgeIds.length?'（含分镜顺序依赖）':'';
      const ids=new Set(edgeIds);
      const latest=[...graph.edges].reverse().find(e=>ids.has(e.id));
      return {path,edgeIds,latest,message:'循环依赖'+note+'：'+route.join(' → ')+'。'};
    }
  }
}

// Prefer the most recently appended physical wire on each concrete cycle.
// Re-check after each cut so shared wires do not cause unnecessary extra cuts.
export function planCycleRepair(graph:StudioGraph) {
  const implicit=shotDependencies(graph.nodes);
  const cuts:StudioEdge[]=[];
  let edges=graph.edges;
  while (true) {
    const cycle=findCanvasCycle({...graph,edges},implicit);
    if (!cycle) return cuts;
    const cut=cycle.latest;
    if (!cut || edges.filter(e=>e.id===cut.id).length!==1)
      throw Error('无法唯一定位成环连线，请核对分镜顺序和连线编号。');
    cuts.push(cut);
    edges=edges.filter(e=>e!==cut);
  }
}
