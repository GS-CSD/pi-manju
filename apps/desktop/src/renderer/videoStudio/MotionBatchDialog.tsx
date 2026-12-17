import {StudioNodeDialog} from './StudioNodeDialog';
import {motionProgress} from './MotionRenderProgress';
import type {MotionRenderTask} from '../../canvas/motion/types';
export function MotionBatchDialog({task,error,cancelling=false,onClose,onCancel,onView}:{task?:MotionRenderTask;error:string;cancelling?:boolean;onClose():void;onCancel():void;onView():void}){
  const percent=motionProgress(task),running=task?.status==='running';
  const title=cancelling?'正在取消后台任务':!task?error?'任务未启动':'正在提交任务':({running:'后台渲染中',succeeded:'成片已完成',cancelled:'后台任务已取消',failed:'后台渲染失败',interrupted:'任务已中断',stale:'源版本已变化'}[task.status]);
  return <StudioNodeDialog className="studio-motion-progress-dialog" label="后台多镜头渲染" closeLabel={running?'收起进度（后台继续）':'关闭进度'} onClose={onClose}>
    <header><span className="motion-render-eyebrow">后台导出</span><h2>{title}</h2><p>逐帧渲染 · 编码合成 · 自动保存</p></header>
    <section className="motion-render-progress-body" data-motion-state={task?.status} aria-label="渲染状态">
      <div className="motion-render-progress-number"><strong>{percent}<small>%</small></strong><span>{task?.status==='succeeded'?'已保存到项目':cancelling?'等待后台停止':running?'实际渲染进度':'任务进度'}</span></div>
      <progress aria-label="后台渲染进度" value={percent} max={100}/>
      <p role="status">{cancelling?'正在停止渲染并清理进程，请稍候…':task?.message??(error?'请关闭后重新启动。':'正在提交后台任务…')}</p>
      {error&&<p role="alert" className="motion-render-error">{error}</p>}
    </section>
    <p className="motion-render-footnote">{running ? "可以切换或关闭页面。只要本机服务运行，任务就会继续；关闭进度不会取消任务。" : task?.status === "succeeded" ? "成片已保存，可返回画布继续剪辑。" : task ? "任务已结束，可返回画布调整后重新导出。" : "任务提交后，可在画布中查看后台进度。"}</p>
    <footer>{running&&<button type="button" className="motion-render-cancel" disabled={cancelling} onClick={onCancel}>{cancelling?'正在取消…':'取消后台任务'}</button>}{task?.status==='succeeded'&&<button type="button" className="motion-render-primary" onClick={onView}>查看成片</button>}<button type="button" onClick={onClose}>返回画布</button></footer>
  </StudioNodeDialog>;
}
