import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import {MotionRenderProgress} from '../videoStudio/MotionRenderProgress';
import {MotionBatchDialog} from '../videoStudio/MotionBatchDialog';
import type {MotionRenderTask} from '../../canvas/motion/types';
afterEach(cleanup);
const task:MotionRenderTask={id:'t',projectId:'p',nodeId:'n',sourceRevision:'r',sourceHash:'a',status:'running',progress:.426,message:'后台渲染镜头 2/3 · 24/48 帧',createdAt:'2026-12-11T00:00:00Z',updatedAt:'2026-12-11T00:00:00Z'};
it('shows real progress and provides separate detail and cancel actions on the canvas',()=>{
 const open=vi.fn(),cancel=vi.fn();render(<MotionRenderProgress task={task} onOpen={open} onCancel={cancel}/>);
 expect(screen.getByText('42%')).toBeTruthy();expect(screen.getByRole('progressbar').getAttribute('value')).toBe('42');expect(screen.getByText(task.message)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'查看后台导出进度'}));expect(open).toHaveBeenCalledOnce();expect(cancel).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'取消后台导出'}));expect(cancel).toHaveBeenCalledOnce();
});
it('keeps cancellation distinct from closing and disables duplicate cancellation',()=>{
 const close=vi.fn(),cancel=vi.fn();render(<MotionBatchDialog task={task} error="" cancelling onClose={close} onCancel={cancel} onView={vi.fn()}/>);
 const button=screen.getByRole('button',{name:'正在取消…'}) as HTMLButtonElement;expect(button.disabled).toBe(true);fireEvent.click(button);expect(cancel).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'收起进度（后台继续）'}));expect(close).toHaveBeenCalledOnce();expect(cancel).not.toHaveBeenCalled();
});
it('only shows 100 percent for completed tasks and preserves partial cancellation progress',()=>{
 const props={error:'',onClose:vi.fn(),onCancel:vi.fn(),onView:vi.fn()};const view=render(<MotionBatchDialog {...props} task={{...task,progress:.999}}/>);
 expect(screen.getByRole('progressbar').getAttribute('value')).toBe('99');
 view.rerender(<MotionBatchDialog {...props} task={{...task,status:'cancelled'}}/>);expect(screen.getByRole('heading',{name:'后台任务已取消'})).toBeTruthy();expect(screen.queryByRole('button',{name:'取消后台任务'})).toBeNull();
 view.rerender(<MotionBatchDialog {...props} task={{...task,status:'succeeded'}}/>);expect(screen.getByRole('progressbar').getAttribute('value')).toBe('100');fireEvent.click(screen.getByRole('button',{name:'查看成片'}));expect(props.onView).toHaveBeenCalledOnce();
});
