import React from 'react';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {ChatTaskProgress,type ChatScope} from '../videoStudio/agents/ChatTaskProgress';
import type {VideoStudioBridge} from '../../videoStudioBridge';

afterEach(cleanup);
const scope:ChatScope={projectId:'p',conversationId:'',messages:[
  {role:'user',id:'iteration_a'}, {role:'user',id:'pi_request_b'},
  {role:'assistant',id:'pi_request_other'}, {role:'user',id:'pi_request_local',localCommand:true},
  {role:'user',id:'unscoped'}
],activeRequest:'pi_request_b'};
const row={id:'1',requestId:'pi_request_b',status:'completed',outputSummary:'secret'};
const view=(bridge:unknown,projectId='p',chat=scope)=>
  <ChatTaskProgress projectId={projectId} bridge={bridge as VideoStudioBridge} scope={chat}/>;

it('reads only the scoped conversation and counts unique calls without displaying private results',async()=>{
  const loadToolHistory=vi.fn().mockResolvedValue([row,row,{...row,id:'2',status:'failed'},
    {...row,id:'3',requestId:'unscoped'},{...row,id:'4',execution:{projectId:'elsewhere'}}]);
  const {rerender}=render(view({loadToolHistory},'other'));
  expect(loadToolHistory).not.toHaveBeenCalled();
  rerender(view({loadToolHistory}));
  expect(await screen.findByText('工具调用 2 次 · 已完成 1 · 失败 1')).toBeTruthy();
  expect(loadToolHistory).toHaveBeenCalledWith({projectId:'p',requestId:'pi_request_b'});
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.getByText(/请求中/)).toBeTruthy();
  expect(screen.queryByText(/secret/)).toBeNull();
  rerender(view({loadToolHistory},'other'));
  expect(screen.queryByText(/已完成/)).toBeNull();
});

it('discards late results on selection and close and never polls or triggers actions',async()=>{
  let resolve!:(value:unknown)=>void;
  const loadToolHistory=vi.fn().mockImplementationOnce(()=>new Promise(r=>{resolve=r})).mockResolvedValueOnce([])
    .mockImplementationOnce(()=>new Promise(r=>{resolve=r}));
  const {unmount}=render(view({loadToolHistory}));
  fireEvent.change(screen.getByLabelText('对话任务轮次'),{target:{value:'iteration_a'}});
  expect(await screen.findByText(/暂无已归档/)).toBeTruthy();
  await act(async()=>resolve([row]));
  expect(screen.queryByText(/已完成/)).toBeNull();
  fireEvent.click(screen.getByText('刷新记录'));
  unmount();
  await act(async()=>resolve([row]));
  expect(loadToolHistory.mock.calls.map(([x])=>x.requestId)).toEqual(['pi_request_b','iteration_a','iteration_a']);
});

it('distinguishes missing sources from read errors',async()=>{
  const loadToolHistory=vi.fn().mockRejectedValue(new Error('private'));
  const {rerender}=render(view({loadToolHistory},'p',{...scope,messages:[]}));
  expect(loadToolHistory).not.toHaveBeenCalled();
  rerender(view({loadToolHistory}));
  expect(await screen.findByText(/工具状态未知/)).toBeTruthy();
  expect(screen.queryByText(/private/)).toBeNull();
});
