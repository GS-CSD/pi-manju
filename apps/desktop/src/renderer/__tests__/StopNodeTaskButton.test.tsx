import {afterEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {StopNodeTaskButton} from '../videoStudio/agents/StopNodeTaskButton';
afterEach(cleanup);
it('shows a pending stop, prevents duplicate requests and permits retry after failure',async()=>{
  let reject!:(error:Error)=>void;
  const stop=vi.fn(()=>new Promise<void>((_,fail)=>{reject=fail;}));
  render(<StopNodeTaskButton stop={stop}/>);
  const button=screen.getByRole('button',{name:'停止自动任务'});
  fireEvent.click(button);fireEvent.click(button);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button',{name:'正在发送停止请求…'}).hasAttribute('disabled')).toBe(true);
  await act(async()=>{reject(Error('offline'));});
  expect(screen.getByRole('alert').textContent).toContain('请重试');
  stop.mockResolvedValueOnce();
  fireEvent.click(screen.getByRole('button',{name:'停止自动任务'}));
  await act(async()=>{});
  expect(stop).toHaveBeenCalledTimes(2);expect(screen.queryByRole('alert')).toBeNull();
});
