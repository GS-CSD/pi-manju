import React from 'react';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {ExecutionProgress,type ProgressSources} from '../videoStudio/agents/ExecutionProgress';

afterEach(cleanup);
const project={id:'a',headRevision:'r',graph:{nodes:[{id:'n',title:'原镜头'}]}} as VideoProject;
function sources(projectId:string):ProgressSources{
 const job={id:'j',projectId,nodeId:'n',status:'running',revisionId:'r'};
 return {job,motion:{projectId,nodeId:'n',status:'interrupted',progress:.63,message:'private'},
  run:{projectId,project:{id:projectId},status:'paused',completedNodeIds:['x'],plan:{executeNodeIds:['x','n']},jobs:{n:job}}} as unknown as ProgressSources;
}
it('scopes all sources and shows a linked job only once without exposing host details',()=>{
 const focus=vi.fn(),props={project,focus};
 const view=render(<ExecutionProgress {...props} sources={sources('b')}/>);
 expect(view.container.textContent).toBe('');
 view.rerender(<ExecutionProgress {...props} sources={sources('a')}/>);
 expect(view.container.textContent).toContain('已完成 1 / 2');
 expect(view.container.textContent).not.toMatch(/private|节点生成/);
 expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(.63);
 fireEvent.click(screen.getByText('定位节点'));
 expect(focus).toHaveBeenCalledWith('n');
 view.rerender(<ExecutionProgress {...props} sources={{job:sources('a').job}}/>);
 expect(screen.getByText('节点生成 · 执行中')).toBeTruthy();
});