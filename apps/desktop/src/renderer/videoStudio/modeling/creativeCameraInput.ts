import {webModelingPlanSchema} from '@jarvis/runtime/videoStudio/browser';

const roles=new Set(['character','environment','props','lighting','motion']);
/** Explain only the shared schema's two camera-tuple errors. The host still validates the complete request. */
export function creativeCameraInputProblem(input:unknown):string|undefined {
 if(!input||typeof input!=='object'||!('branches' in input)||!Array.isArray(input.branches))return;
 for(const candidate of input.branches.slice(0,5)){
  if(!candidate||typeof candidate!=='object'||!roles.has(candidate.role))continue;
  const result=webModelingPlanSchema.safeParse(candidate.plan);
  if(result.success)continue;
  const prefix=`${candidate.role} 分支的 `;
  if(result.error.issues.some(issue=>issue.code==='custom'&&issue.path.length===1&&issue.path[0]==='activeCameraId'&&issue.message==='当前机位必须存在于机位列表'))
   return prefix+'plan.activeCameraId 不存在于该分支的 plan.cameras。请改为该列表中已有的机位 ID，或补上对应机位；不会自动选择或修改。';
  if(result.error.issues.some(issue=>issue.code==='custom'&&issue.path.length===1&&issue.path[0]==='camera'&&issue.message==='导出机位必须与当前选中机位一致'))
   return prefix+'plan.camera 与 plan.activeCameraId 指向的 plan.cameras 机位姿态不一致。请核对并统一 position、target、fov，或明确选择对应机位；不会自动修改。';
 }
}
