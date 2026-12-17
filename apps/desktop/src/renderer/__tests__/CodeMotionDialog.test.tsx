import React from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { CodeVideoDialog } from '../videoStudio/CodeVideoDialog';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
afterEach(cleanup);
const code='<canvas></canvas><script>window.renderFrame=t=>{};</script>';
const node:StudioNode={id:'motion',title:'Motion',capabilityId:'code.video',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{durationSeconds:3},outputAssetIds:[],approval:'required',status:'draft'};
it('saves validated source and duration before enabling export again',()=>{
  const save=vi.fn();render(<CodeVideoDialog node={node} code={code} onClose={()=>{}} onEdit={()=>{}} onVideo={vi.fn()} onSaveCode={save}/>);
  fireEvent.click(screen.getByText('查看与修改动画代码'));
  fireEvent.change(screen.getByLabelText('动画 HTML 源码'),{target:{value:code+'<!-- revision -->'}});
  expect((screen.getByRole('button',{name:'渲染并保存 MP4'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('保存代码与时长'));expect(save).toHaveBeenCalledWith(code+'<!-- revision -->',3);
  fireEvent.change(screen.getByLabelText('动画 HTML 源码'),{target:{value:'<canvas></canvas><script>fetch("/x")</script>'}});
  fireEvent.click(screen.getByText('保存代码与时长'));expect(save).toHaveBeenCalledTimes(1);expect(screen.getByRole('alert')).toBeTruthy();
});
it('accepts transport state only from its own preview iframe',()=>{
  render(<CodeVideoDialog node={node} code={code} onClose={()=>{}} onEdit={()=>{}} onVideo={vi.fn()}/>);
  const data={type:'jarvis-code-video-time',seconds:1.5,playing:false,deterministic:true};
  act(()=>window.dispatchEvent(new MessageEvent('message',{source:window,data})));
  expect(screen.queryByLabelText('动画进度')).toBeNull();
  const frame=screen.getByTitle('代码视频沙箱预览') as HTMLIFrameElement;
  act(()=>window.dispatchEvent(new MessageEvent('message',{source:frame.contentWindow,data})));
  expect((screen.getByLabelText('动画进度') as HTMLInputElement).value).toBe('1.5');
  expect(screen.getByText('1.50 / 3.00 秒')).toBeTruthy();
});
