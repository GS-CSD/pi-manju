import {sceneReviewPlanKey,shotBasis,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {previewMediaUri} from '../previewMediaUri';

// Never use the project's last MP4 as a fallback: the project can contain
// several scenes, older revisions, imported videos and timeline exports.
export function sceneMovie(project:VideoProject,node:StudioNode){
  if(node.capabilityId!=='model.generate'||!node.params.modelingPlan)return;
  const candidates=Object.values(project.assetIndex).filter(asset=>{
    const p=asset.provenance.params;
    return asset.kind==='video' && asset.provenance.source==='generated' && p &&
      (p.sourceNodeId??asset.provenance.nodeId)===node.id;
  }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  if(!candidates.length)return;
  let key:string;
  try{key=sceneReviewPlanKey(node.params.modelingPlan);}catch{return;}
  for(const asset of candidates){
    const p=asset.provenance.params!;
    const uri=previewMediaUri(asset.uri);
    if(!uri.startsWith('blob:') && !uri.startsWith('/api/jarvis/studio-media/'+project.id+'/'))continue;
    if(p.renderEngine==='blender' && p.planHash===shotBasis(key))return uri;
    if(p.renderEngine==='headless-threejs-ffmpeg'||p.renderEngine==='threejs-program'){
      try{if(sceneReviewPlanKey(p.modelingPlan)===key)return uri;}catch{/* Invalid historical metadata. */}
    }
  }
}
