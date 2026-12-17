import { isReviewTool } from '../../agent/tools/toolContracts';
import { parseVideoStudioPatchProposal } from '@jarvis/runtime/videoStudio';
import { applyProjectPatch, createVideoStudioCapabilityRegistry, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { piToolErrorMessage } from '../../agent/tools/errors';
/** Only this request's successful trusted host compilers may supply review payloads. */
export function createWebSceneReview(project:VideoProject,request:string){
 const candidates=new Set<string>();let failedBeforeFirst=false;let failureMessage:string|undefined;
 return {
  capture(name:string,output:unknown){
   if(!isReviewTool(name))return;
   try{
    const envelope=output as any;
    // A model may make a failed correction attempt after a valid draft. Keep
    // the unique valid draft; only a run with no valid candidate is failed.
    if(envelope?.status!=='completed'){if(!candidates.size){failedBeforeFirst=true;failureMessage=piToolErrorMessage(envelope?.code);}return}
    const value=envelope.result;
    if(value?.reviewOnly!==true||value.applied!==false||value.executed!==false)throw Error('Invalid review boundary');
    const proposal=parseVideoStudioPatchProposal(JSON.stringify(value.proposal),{expectedBaseRevision:project.headRevision,expectedRequest:request});
    applyProjectPatch(project,proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:project.headRevision+'_review_check',now:project.updatedAt});
    candidates.add(JSON.stringify(proposal));
    failedBeforeFirst=false;
   }catch{if(!candidates.size)failedBeforeFirst=true}
  },
  text():string|undefined{if(failedBeforeFirst||candidates.size>1)throw Error(candidates.size>1?'Ambiguous or failed scene proposal':failureMessage??'Ambiguous or failed scene proposal');return [...candidates][0]}
 };
}
