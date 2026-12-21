import {assertTimedShotCurrent,applyProjectPatch,createVideoStudioCapabilityRegistry,migrateStoryboardInputs,parseShotTable,readTimedShot,
  shotBasis,shotHierarchyOperations,type VideoProject} from '@jarvis/runtime/videoStudio/browser';

/** Only upgrade intact, automatic boards. Custom wiring and in-flight projects
 * are left for the user's explicit "展开分镜子节点" action. */
export function upgradeShotHierarchy(input:VideoProject){
  let project=migrateStoryboardInputs(input);
  if(project.graph.nodes.some(n=>['queued','running','paused','retrying'].includes(n.status)))return project;
  for(const board of project.graph.nodes){
    if(board.capabilityId!=='storyboard.plan'||board.params.shotScriptId||!board.params.timedPromptHash||
      board.providerBinding||board.status!=='draft')continue;
    try{
      const {nodes,edges}=project.graph;
      const table=parseShotTable(String(board.params.prompt));
      const link=edges.find(e=>e.targetNodeId===board.id&&e.targetPortId==='brief');
      const source=nodes.find(n=>n.id===link?.sourceNodeId);
      if(!table||!source||source.capabilityId!=='brief.input'||source.providerBinding||source.outputAssetIds.length||
         source.status!=='draft'||edges.some(e=>e.targetNodeId===source.id||e.sourceNodeId===source.id&&e.id!==link?.id))continue;
      const frames=nodes.filter(n=>n.capabilityId==='image.generate'&&readTimedShot(n)?.boardId===board.id);
      if(frames.length!==table.rows.length||frames.some(n=>!edges.some(e=>e.sourceNodeId===n.id&&e.targetNodeId===board.id&&e.targetPortId==='reference')))continue;
      const script={...source,capabilityId:'script.write',title:source.title.replace('原始提示词','剧本'),
        position:{x:board.position.x-1440,y:board.position.y}};
      const staged={...project,graph:{...project.graph,nodes:nodes.map(n=>n===source?script:n)}};
      const prefix=shotBasis(board.id).slice(0,16);
      let counter=0;
      const ops=shotHierarchyOperations(staged,board,table,k=>k+'_'+prefix+'_'+(++counter),script);
      const next=applyProjectPatch(staged,{baseRevision:project.headRevision,operations:ops},
        createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'upgrade_'+prefix,now:project.updatedAt}).project;
      // Opening changes presentation and routing only. Retain all output identities.
      const old=new Map(nodes.map(n=>[n.id,n]));
      next.graph.nodes=next.graph.nodes.map(n=>{
        const before=old.get(n.id);
        return before?{...before,capabilityId:n.capabilityId,title:n.title,position:n.position,params:n.params}:n;
      });
      const zoom=Math.min(.36,project.graph.viewport.zoom);
      next.graph.viewport={zoom,x:40-script.position.x*zoom,y:66-script.position.y*zoom};
      project={...project,graph:next.graph};
    }catch{/* Keep the previously readable snapshot on invalid or custom data. */}
  }
  // Only replace the exact prompts we generated in older versions. Preserve
  // custom overrides, completed outputs, and any node with a job identity.
  let upgraded=false;
  const nodes=project.graph.nodes.map(node=>{
    if(!node.params.timedShot || node.status!=='draft' || node.jobId || node.outputAssetIds.length)return node;
    try {
      const tag=readTimedShot(node)!;
      if(tag.role!=='image' && !tag.direct)return node;
      const current=assertTimedShotCurrent(project,node);
      if(!current || current.basis===tag.basis)return node;
      upgraded=true;
      return {...node,params:{...node.params,prompt:current.prompt,timedShot:{...tag,basis:current.basis}}};
    } catch {return node;} // Stale or incomplete sheets still require explicit sync.
  });
  return upgraded ? {...project,graph:{...project.graph,nodes}} : project;
}
