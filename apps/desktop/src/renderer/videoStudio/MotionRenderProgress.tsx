import type {MotionRenderTask} from '../../canvas/motion/types';
import './motionRenderProgress.css';
const labels:Record<MotionRenderTask['status'],string>={running:'渲染中',succeeded:'导出完成',failed:'导出失败',cancelled:'已取消',interrupted:'任务已中断',stale:'源版本已变化'};
export function motionProgress(task?:MotionRenderTask){
  return task?.status==='succeeded'?100:Math.min(task?.status==='running'?99:100,Math.max(0,Math.floor((Number.isFinite(task?.progress)?task!.progress:0)*100)));
}
export function MotionRenderProgress({task,cancelling=false,onOpen,onCancel}:{task:MotionRenderTask;cancelling?:boolean;onOpen():void;onCancel():void}){
  const percent=motionProgress(task),running=task.status==='running';
  return <section className="motion-render-status" data-motion-state={task.status} aria-label="后台导出任务">
    <button type="button" className="motion-render-status-details" onClick={onOpen} title={task.message} aria-label="查看后台导出进度">
      <span className="motion-render-status-heading"><strong>后台导出</strong><span>{cancelling?'正在取消…':running?`${percent}%`:labels[task.status]}</span></span>
      <span className="motion-render-status-message" title={task.message}>{task.message}</span>
    </button>
    <progress aria-label="画布后台导出进度" max={100} value={percent}/>
    {running&&<button type="button" className="motion-render-cancel" disabled={cancelling} onClick={onCancel}>{cancelling?'正在取消…':'取消后台导出'}</button>}
  </section>;
}
