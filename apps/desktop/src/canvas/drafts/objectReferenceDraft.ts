import { createHash } from "node:crypto";
import { z } from "zod";
import { applyProjectPatch, createVideoStudioCapabilityRegistry, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { parseVideoStudioPatchProposal } from "@jarvis/runtime/videoStudio";
const inputSchema=z.object({title:z.string().trim().min(1).max(160),prompt:z.string().trim().min(1).max(4000)}).strict();
/** Generic first stage of text -> reference image -> mesh. No fabricated GLB/approval. */
export function buildObjectReferenceDraft(project:VideoProject,request:string,input:unknown){
 const {title,prompt}=inputSchema.parse(input),prefix='objectref_'+createHash('sha256').update(project.id+project.headRevision+request+JSON.stringify(input)).digest('hex').slice(0,16);
 if(project.graph.nodes.some(n=>n.id.startsWith(prefix+'_')))throw Error('Draft already exists');
 const base={capabilityVersion:'1',inputs:{},approval:'required' as const,status:'draft' as const,outputAssetIds:[]};
 const x=Math.max(0,...project.graph.nodes.map(n=>n.position.x+440));
 const proposal={baseRevision:project.headRevision,summary:`${title} · 3D参考图准备草案（不是GLB，不生成）`,operations:[
 {type:'setBrief' as const,sourceRequest:request,brief:{...structuredClone(project.brief),objective:project.brief.objective??request,constraints:project.brief.constraints??[],acceptanceCriteria:project.brief.acceptanceCriteria??[],characterCards:project.brief.characterCards??[],sceneCards:project.brief.sceneCards??[]}},
 {type:'addNode' as const,node:{...base,id:prefix+'_brief',title:title+' · 参考要求',capabilityId:'brief.input',position:{x,y:100},params:{prompt}}},
 {type:'addNode' as const,node:{...base,id:prefix+'_image',title:title+' · 建模参考图',capabilityId:'image.generate',position:{x:x+440,y:100},params:{prompt,creationGoal:'object-to-3d',deliveryFormat:'image',nextStep:'model.generate'}}},
 {type:'addNode' as const,node:{...base,id:prefix+'_mesh',title:title+' · 3D网格建模',capabilityId:'model.generate',position:{x:x+880,y:100},params:{prompt,creationGoal:'object-to-3d',deliveryFormat:'glb',providerRoute:'image-blaster'}}},
 {type:'connectPorts' as const,edge:{id:prefix+'_edge',sourceNodeId:prefix+'_brief',sourcePortId:'brief',targetNodeId:prefix+'_image',targetPortId:'prompt'}},
 {type:'connectPorts' as const,edge:{id:prefix+'_image_mesh',sourceNodeId:prefix+'_image',sourcePortId:'image',targetNodeId:prefix+'_mesh',targetPortId:'image'}}],affectedNodeIds:[prefix+'_brief',prefix+'_image',prefix+'_mesh'],missingInputs:['参考图节点需选择兼容图片模型并由用户批准生成','物体网格生成服务已移除，需接入替代后端；当前不是已生成GLB','GLB产物与可编辑性仍待真实校验']};
 const parsed=parseVideoStudioPatchProposal(JSON.stringify(proposal),{expectedBaseRevision:project.headRevision,expectedRequest:request});
 applyProjectPatch(project,parsed,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:project.headRevision+'_reference_check',now:project.updatedAt});return parsed;
}
