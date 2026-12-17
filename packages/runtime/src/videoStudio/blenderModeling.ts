import { z } from "zod";
import { cloneVideoProject, type VideoProject, type StudioAsset } from "./model";
import { invalidateNodePath } from "./graph";
import { webModelingPlanSchema as blenderModelingPlanSchema, type WebModelingPlan } from "./webModeling";
export { blenderModelingPlanSchema };
export type BlenderModelingPlan = WebModelingPlan;
export type BlenderModelingJob={id:string;projectId:string;nodeId:string;sourceRevision:string;plan:BlenderModelingPlan;status:"queued"|"running"|"succeeded"|"failed"|"cancelled";createdAt:string;updatedAt:string;output?:StudioAsset;error?:string};
export function applyBlenderModelingResult(project:VideoProject,job:BlenderModelingJob):VideoProject{
 if(job.projectId!==project.id||job.status!=="succeeded"||job.output?.kind!=="model"||job.output.mimeType!=="model/gltf-binary"||!job.output.checksum)throw Error("模型结果不可应用");
 const node=project.graph.nodes.find(n=>n.id===job.nodeId);
 if(!node||node.capabilityId!=="model.generate"||JSON.stringify(blenderModelingPlanSchema.parse(node.params.modelingPlan))!==JSON.stringify(job.plan))throw Error("建模计划已变化，不能覆盖当前节点");
 const affected=new Set([node.id]);for(let changed=true;changed;){changed=false;for(const e of project.graph.edges)if(affected.has(e.sourceNodeId)&&!affected.has(e.targetNodeId)){affected.add(e.targetNodeId);changed=true}}
 if(project.graph.nodes.some(n=>affected.has(n.id)&&["queued","running","retrying","paused"].includes(n.status)))throw Error("建模分支有活动任务");
 if(node.outputAssetIds.length===1&&node.outputAssetIds[0]===job.output.id&&node.status==="succeeded"&&project.assetIndex[job.output.id]?.checksum===job.output.checksum)return project;
 const next=invalidateNodePath(cloneVideoProject(project),[node.id]);next.assetIndex[job.output.id]=structuredClone(job.output);
 const target=next.graph.nodes.find(n=>n.id===node.id)!;target.status="succeeded";target.outputAssetIds=[job.output.id];target.params={...target.params,localModelJobId:job.id};return next;
}
