import {shotBranches} from './frameLinks';
import {collectDescendantNodeIds} from './graph';
import {cliVideoSeconds,libtvConnection} from './libtvCli';
import type {StudioNode,VideoProject} from './model';
import type {DiscoveredModel} from './providerModel';
import type {ProjectOperation} from './patch';
import {storyboardSource} from './timedShots';

function normalized(text:string) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g,'').replaceAll('可灵','kling').replaceAll('seeddream','seedream');
}

// Match named models in the live catalogue. Never substitute a different
// version, another account, or the first result when a name is ambiguous.
function namedRoute(models:DiscoveredModel[],text:string,kind:'image'|'video') {
  const operationId='libtv.'+kind;
  const matches=models.filter(model=>{
    if(!libtvConnection(model.connectionId) || !model.capabilities.some(c=>
      c.id===kind+'.generate' && c.verified && c.status!=='rejected' && c.operationId===operationId))return false;
    const name=normalized(model.displayName.replace(/^LibTV · /,''));
    const labels=[name,model.remoteId.toLowerCase()];
    if(name.endsWith('preview'))labels.push(name.slice(0,-7));
    return labels.some(label=>{
      const start=text.indexOf(label);
      return !!label && start>=0 && !/[a-z0-9.]/.test(text[start+label.length]??'');
    });
  });
  if(matches.length!==1)return;
  const model=matches[0];
  return {name:model.displayName,binding:{connectionId:model.connectionId,modelId:model.remoteId,operationId}};
}

/** Review-only shortcut for an existing, intact storyboard with an unbound
 * video and first frames. Leave unrelated nodes and all finished work alone. */
export function libtvBoardBindings(project:VideoProject,models:DiscoveredModel[],selection:string) {
  const text=normalized(selection);
  const image=namedRoute(models,text,'image'), video=namedRoute(models,text,'video');
  if(!image || !video || image.binding.connectionId!==video.binding.connectionId ||
     !cliVideoSeconds(video.binding.modelId).length)return;
  const boards=project.graph.nodes.filter(n=>n.capabilityId==='storyboard.plan');
  if(boards.length!==1)return;
  const board=boards[0];
  const videos=project.graph.nodes.filter(n=>n.capabilityId==='video.generate' && n.params.storyboardInput===board.id);
  if(videos.length!==1 || !project.graph.edges.some(e=>e.sourceNodeId===board.id && e.sourcePortId==='storyboard'
    && e.targetNodeId===videos[0].id && e.targetPortId==='prompt'))return;
  let branches;
  try {
    branches=shotBranches(project,board);
    if(!branches?.size)return;
    storyboardSource(project,board);
  } catch { return; }
  const images=[...branches.values()].map(row=>row.image);
  const targets=[...images,...videos];
  if(targets.some(node=>node.providerBinding))return;
  const affectedNodeIds=targets.map(node=>node.id);
  const downstream=collectDescendantNodeIds(project.graph,affectedNodeIds);
  const locked=(node:StudioNode)=>node.status!=='draft'||node.jobId||node.outputAssetIds.length;
  if(project.graph.nodes.some(n=>(downstream.has(n.id)||affectedNodeIds.includes(n.id))&&locked(n)))return;
  const operations:ProjectOperation[]=targets.map(node=>({type:'bindProvider',nodeId:node.id,
    binding:node.capabilityId==='image.generate'?image.binding:video.binding}));
  return {
    baseRevision:project.headRevision,operations,affectedNodeIds,missingInputs:[] as string[],estimatedCallCount:0,
    summary:'为「'+board.title+'」的 '+images.length+' 个首帧节点绑定 '+image.name+'，视频节点绑定 '+video.name+'。保留原分镜、时长和连线，仅修改模型配置，不启动生成。'
  };
}
