import {createHash} from 'node:crypto';
import {applyProjectPatch,createVideoStudioCapabilityRegistry,type VideoProject,type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {parseVideoStudioPatchProposal} from '@jarvis/runtime/videoStudio';
import {assertRenderableScenePlan,parseStudioScenePlan} from '../scene/studioSceneValidation';

/** Source is proposed on the current canvas. This function never executes it. */
export function buildWebSceneDraft(project:VideoProject,request:string,value:unknown,selectedNodeId?:string){
  if(!request.trim())throw Error('Missing current request');
  const plan=assertRenderableScenePlan(parseStudioScenePlan(value));
  const existing=plan.version===3 ? project.graph.nodes.find(node=>node.id===selectedNodeId && node.capabilityId==='model.generate') : undefined;
  if(plan.version===3 && selectedNodeId && !existing)throw Error('指定的建模节点不存在');
  const id=existing?.id ?? 'webscene_'+createHash('sha256').update(project.id+project.headRevision+request+JSON.stringify(plan)).digest('hex').slice(0,16);
  if(!existing && project.graph.nodes.some(node=>node.id===id))throw Error('Scene draft already exists');
  const change:ProjectOperation=existing
    ? {type:'setNodeParams',nodeId:id,params:{...existing.params,modelingPlan:plan}}
    : {type:'addNode',node:{id,title:plan.title??'网页动态场景',capabilityId:'model.generate',capabilityVersion:'1',position:{x:Math.max(0,...project.graph.nodes.map(node=>node.position.x+440)),y:100},inputs:{},params:{modelingPlan:plan},status:'draft',approval:'required',outputAssetIds:[]}};
  const summary=plan.version===3?'Three.js 场景代码（待运行预览）':plan.version===2?'完整 Blender 程序草案（待审阅 · 尚未执行 · 尚未渲染）':'3D 场景设计草案（待审阅 · 尚未执行 · 尚未渲染）';
  const missingInputs=plan.version===3
    ? ['Three.js 源码尚未运行；应用后在原建模节点运行沙箱预览，再导出 MP4。']
    : plan.version===2
      ? ['尚未执行、尚未渲染：模型提供的是待审阅的完整 Blender Python 源码，不是安全代码','执行必须显式确认并绑定本次节点、版本与脚本哈希；必须经过 OS 隔离，无法隔离时禁止执行','对象数与外观、动画效果未知，须以宿主实际运行统计及渲染帧复核为准；渲染帧不等于全片验收']
      : ['尚未渲染：应用后在建模页面保存场景与机位、播放预演，再显式点击「导出场景MP4到画布」；成功回填后才有渲染视频','外观参数仅颜色、粗糙度与背景；灯光由渲染器预设，物体提示词不执行贴图或自发光','基础几何/近似刚体碰撞，不等于精细角色或动作质量验收'];
  const proposal={baseRevision:project.headRevision,summary,operations:[
    {type:'setBrief',sourceRequest:request,brief:{...structuredClone(project.brief),objective:project.brief.objective??request,constraints:project.brief.constraints??[],acceptanceCriteria:project.brief.acceptanceCriteria??[],characterCards:project.brief.characterCards??[],sceneCards:project.brief.sceneCards??[]}},
    change
  ],affectedNodeIds:[id],missingInputs};
  const parsed=parseVideoStudioPatchProposal(JSON.stringify(proposal),{expectedBaseRevision:project.headRevision,expectedRequest:request});
  applyProjectPatch(project,parsed,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:project.headRevision+'_check',now:project.updatedAt});
  return {proposal:parsed,reviewOnly:true,applied:false,executed:false};
}
