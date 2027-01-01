import {webModelingPlanSchema,type WebModelingPlan}from'@jarvis/runtime/videoStudio/browser';
export function modelCameraReworkProblem(plan:WebModelingPlan):string|undefined{
 if(!plan.camera)return '缺少主相机，请先保存明确机位。';
 if((plan.cameras?.length??0)>1)return '当前有多个机位，请在场景编辑器明确调整；不能自动选择返工机位。';
 const named=plan.cameras?.[0];
 if(named?.motion)return '当前机位含动态镜头，请在场景编辑器调整镜头动作。';
 if(plan.activeCameraId&&(!named||named.id!==plan.activeCameraId))return '活动机位与唯一机位不一致，请先修正机位选择。';
 if(named&&JSON.stringify([named.position,named.target,named.fov])!==JSON.stringify([plan.camera.position,plan.camera.target,plan.camera.fov]))return '主相机与具名机位姿态不一致，请先明确同步的基础机位。';
}
/** Deliberately finite human camera instruction; never claim model interpretation. */
export function modelCameraRework(plan:WebModelingPlan,note:string):WebModelingPlan{
 const match=/^(?:镜头|相机)(拉近|拉远)\s*(\d+(?:\.\d+)?)\s*[%％][。.!！]?$/.exec(note.trim());
 if(!match)throw Error('MODEL_CAMERA_INSTRUCTION_UNSUPPORTED');
 const percent=Number(match[2]);if(!Number.isFinite(percent)||percent<5||percent>30)throw Error('MODEL_CAMERA_PERCENT_RANGE');
 if(modelCameraReworkProblem(plan))throw Error('MODEL_CAMERA_STATIC_REQUIRED');
 const next=structuredClone(plan),factor=1+(match[1]==='拉近'?-percent:percent)/100;
 next.camera!.position=plan.camera!.position.map((p,a)=>plan.camera!.target[a]+(p-plan.camera!.target[a])*factor)as[number,number,number];
 if(next.cameras?.length===1)next.cameras[0].position=[...next.camera!.position];
 return webModelingPlanSchema.parse(next);
}
