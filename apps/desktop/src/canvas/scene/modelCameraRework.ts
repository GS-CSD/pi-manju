import {webModelingPlanSchema,type WebModelingPlan}from'@jarvis/runtime/videoStudio/browser';
/** Deliberately finite human camera instruction; never claim model interpretation. */
export function modelCameraRework(plan:WebModelingPlan,note:string):WebModelingPlan{
 const match=/^(?:镜头|相机)(拉近|拉远)\s*(\d+(?:\.\d+)?)\s*[%％][。.!！]?$/.exec(note.trim());
 if(!match)throw Error('MODEL_CAMERA_INSTRUCTION_UNSUPPORTED');
 const percent=Number(match[2]);if(!Number.isFinite(percent)||percent<5||percent>30)throw Error('MODEL_CAMERA_PERCENT_RANGE');
 if(!plan.camera||plan.cameras?.length||plan.activeCameraId)throw Error('MODEL_CAMERA_STATIC_REQUIRED');
 const next=structuredClone(plan),factor=1+(match[1]==='拉近'?-percent:percent)/100;
 next.camera!.position=plan.camera.position.map((p,a)=>plan.camera!.target[a]+(p-plan.camera!.target[a])*factor)as[number,number,number];
 return webModelingPlanSchema.parse(next);
}
