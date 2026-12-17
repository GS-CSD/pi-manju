import{scriptSource}from'./scriptAnalysis';import type{VideoProject}from'@jarvis/runtime/videoStudio/browser';import type{createProjectDatabase}from'./projectDatabase';
/** Read-only, source identity is derived by host; model cannot claim progress. */
export async function getScriptPlanningProgress(project:VideoProject,nodeId:string,projects:Pick<ReturnType<typeof createProjectDatabase>,'getScriptPlanning'>){
 const source=scriptSource(project,nodeId,nodeId),identity={projectId:project.id,sourceNodeId:nodeId,sourceHash:source.hash,totalLines:source.lines.length};const ledger=await projects.getScriptPlanning(identity);
 return{...identity,version:ledger?.version??null,appliedBatchCount:ledger?.batches.length??0,shotCount:ledger?.shotCount??0,nextLine:ledger?ledger.nextLine:1,complete:ledger?.complete??false,executed:false,progressMeaning:'已登记应用的原文范围；不代表素材生成或语义质量验收'};
}
