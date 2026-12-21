import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {StudioExecutionLogs,safeLogText} from '../videoStudio/StudioExecutionLogs';
import type {VideoStudioBridge} from '../../videoStudioBridge';
import type {VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';
afterEach(cleanup);
const project=createEmptyVideoProject({id:'p',title:'test',prompt:'test',initialRevisionId:'r',createdAt:'2026-09-15T00:00:00Z'});
it('queries persisted records without generating and supports all projects',async()=>{
 const listJobs=vi.fn().mockResolvedValue([]);const submitNode=vi.fn();
 render(<StudioExecutionLogs project={project} bridge={{listJobs,submitNode} as unknown as VideoStudioBridge} localError="" onClose={()=>{}}/>);
 await screen.findByText(/暂无任务记录/);expect(listJobs).toHaveBeenCalledWith('p');
 fireEvent.click(screen.getByRole('checkbox'));await screen.findByText(/暂无任务记录/);
 expect(listJobs).toHaveBeenLastCalledWith(undefined);expect(submitNode).not.toHaveBeenCalled();
});
it('shows read errors instead of empty success',async()=>{
 render(<StudioExecutionLogs project={project} bridge={{listJobs:vi.fn().mockRejectedValue(Error('读取失败'))} as unknown as VideoStudioBridge} localError="" onClose={()=>{}}/>);
 expect((await screen.findByRole('alert')).textContent).toContain('读取失败');
});
it('redacts keys and strips provider HTML',()=>{expect(safeLogText('<b>Error</b> sk-secret123 Bearer xyz token=abcd')).toBe(' Error  [密钥已隐藏] Bearer [已隐藏] token=[已隐藏]');});

const job = (index: number): VideoStudioJob => ({ id: `job-${index}`, projectId: 'p', nodeId: `node-${index}`, connectionId: 'relay', modelId: `model-${index}`, capabilityId: 'video.generate', operationId: 'video.generate', status: index === 0 ? 'failed' : 'succeeded', createdAt: '2026-09-15T00:00:00Z', updatedAt: new Date(Date.UTC(2026, 8, 15) + index * 1000).toISOString(), attempts: 1, retryCount: 0, outputs: [], requestSummary: { bodyFields: [] } } as unknown as VideoStudioJob);
it('sorts newest first, paginates, and filters records without another backend request', async () => {
 const listJobs = vi.fn().mockResolvedValue(Array.from({length:25},(_,index)=>job(index)));
 render(<StudioExecutionLogs project={project} bridge={{listJobs} as unknown as VideoStudioBridge} localError="" onClose={()=>{}}/>);
 await screen.findByText('node-24 · 成功'); expect(screen.queryByText('node-0 · 失败')).toBeNull();
 fireEvent.click(screen.getByText('下一页')); await screen.findByText('node-0 · 失败');
 fireEvent.change(screen.getByLabelText('筛选执行记录'),{target:{value:'failed'}}); await screen.findByText('node-0 · 失败');
 expect(screen.queryByText('node-24 · 成功')).toBeNull(); expect(listJobs).toHaveBeenCalledOnce();
 fireEvent.change(screen.getByLabelText('搜索执行记录'),{target:{value:'missing'}}); expect(screen.getByText(/没有匹配的执行记录/)).toBeTruthy();
});
it('keeps the previous successful snapshot visible when refreshing fails', async () => {
 const listJobs=vi.fn().mockResolvedValueOnce([job(1)]).mockRejectedValue(Error('刷新失败'));
 render(<StudioExecutionLogs project={project} bridge={{listJobs} as unknown as VideoStudioBridge} localError="" onClose={()=>{}}/>);
 await screen.findByText('node-1 · 成功'); fireEvent.click(screen.getByText('刷新日志'));
 await screen.findByText(/已保留上次读取结果/); expect(screen.getByText('node-1 · 成功')).toBeTruthy();
});
it('does not flash the old project snapshot while a different scope is loading', async () => {
 const listJobs=vi.fn().mockResolvedValueOnce([job(1)]).mockImplementation(()=>new Promise(()=>{}));
 render(<StudioExecutionLogs project={project} bridge={{listJobs} as unknown as VideoStudioBridge} localError="" onClose={()=>{}}/>);
 await screen.findByText('node-1 · 成功'); fireEvent.click(screen.getByRole('checkbox'));
 expect(screen.queryByText('node-1 · 成功')).toBeNull();
});

it('shows active video percentages and keeps missing progress indeterminate',async()=>{
 const listJobs=vi.fn().mockResolvedValue([job(0),{...job(1),status:'running',progress:.52},{...job(2),status:'queued'}]);
 render(<StudioExecutionLogs project={project} bridge={{listJobs} as unknown as VideoStudioBridge} localError="" onClose={()=>{}}/>);
 const bars=await screen.findAllByRole('progressbar');
 expect(bars).toHaveLength(2);
 expect(screen.getByRole('progressbar',{name:/node-1/}).getAttribute('aria-valuenow')).toBe('52');
 expect(screen.getByRole('progressbar',{name:/node-2/}).hasAttribute('aria-valuenow')).toBe(false);
});
