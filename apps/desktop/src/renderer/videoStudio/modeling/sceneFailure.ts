import {sceneReviewContextKey, type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {FullSceneAutomationTask} from '../../../canvas/scene/fullSceneAutomationTypes';
import {automationError} from './fullSceneAutomationLabels';

const renderMessages:Record<string,string>={
  FULL_SCENE_SETTINGS_MISMATCH:'原工程的画幅、有效帧率或帧区间与计划不一致，未改写原始设置。',
  FULL_SCENE_DEVICE_UNAVAILABLE:'原工程要求的渲染设备不可用，未切换到 CPU 或其他引擎。',
  FULL_SCENE_TIMEOUT:'渲染超过时间预算，已停止；未自动降低采样。',
  FULL_SCENE_BUDGET:'渲染超出资源预算，已停止；未自动降低画质。',
  FULL_SCENE_SANDBOX_UNAVAILABLE:'无法建立执行隔离，未改用无限制执行。',
  FULL_SCENE_PROCESS_FAILED:'Blender 执行场景程序失败，请核对标注的阶段和代码行。',
  FULL_SCENE_INVALID_MOVIE:'视频文件没有通过尺寸、帧数或时长校验。',
  FULL_SCENE_INVALID_RENDER_SETTINGS:'无法读取工程的有效渲染参数，请检查帧率和画幅。'
};

export function sceneFailureMessage(code?:string){
  return code && Object.hasOwn(renderMessages,code) ? renderMessages[code] : '请检查程序与隔离环境。';
}

export function taskFailureMessage(task:FullSceneAutomationTask){
  if(task.error==='FULL_SCENE_AUTOMATION_EXECUTION_STOPPED' && task.lastRun?.error)
    return sceneFailureMessage(task.lastRun.error);
  return automationError[task.error??'']??task.message??'请查看任务记录。';
}

/** Compare the scene and its inputs, ignoring revision churn from reopening the workspace. */
export function previousSceneFailure(project:VideoProject, task?:FullSceneAutomationTask) {
  const run=task?.lastRun;
  if(!task || task.kind!=='blender' || task.status!=='needs_attention' || task.settling ||
    !run?.contextKey || run.nodeId!==task.nodeId || run.projectId!==project.id) return false;
  try{
    return sceneReviewContextKey({...project,headRevision:run.baseRevision},task.nodeId)!==run.contextKey;
  }catch{return true;}
}
