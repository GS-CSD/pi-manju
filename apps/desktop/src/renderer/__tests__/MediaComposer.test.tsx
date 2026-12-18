import '@testing-library/jest-dom/vitest';
import {cleanup,render,fireEvent,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {createEmptyVideoProject,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {MediaComposer} from '../videoStudio/canvas/MediaComposer';

afterEach(cleanup);
function mount(manifest='volcengine-seedance',params:StudioNode['params']={}){
  const project=createEmptyVideoProject({id:'test',title:'test',initialRevisionId:'v1',createdAt:'2026-01-01T00:00:00Z',prompt:'test'});
  const node:StudioNode={id:'v',capabilityId:'video.generate',capabilityVersion:'1',position:{x:0,y:0},params,inputs:{},title:'视频',outputAssetIds:[],status:'draft',approval:'required'};
  const setMode=vi.fn(),tab=vi.fn(),submit=vi.fn(),clip=vi.fn();
  render(<MediaComposer options={{project,manifest,setMode,disabled:false,clip}} node={node} prompt={<textarea aria-label="输入"/>}
    references={<button>选择参考图</button>} controls={<button>测试参数</button>} tab={tab} settings={vi.fn()} close={vi.fn()}
    model={<button>选择模型</button>} execution={<button onClick={submit}>生成</button>} results={null}
    expand={vi.fn()} remove={vi.fn()} deleteDisabled={false}/>);
  return {setMode,submit,tab,clip};
}
it('opens references with @ and provides original controls without starting generation',()=>{
  const {submit,clip}=mount();
  expect(screen.queryByRole('button',{name:'选择参考图'})).toBeNull();
  const text=screen.getByLabelText('输入');
  text.focus();fireEvent.keyDown(text,{key:'@'});
  expect(screen.getByRole('button',{name:'选择参考图'})).toBeVisible();
  expect(screen.getByLabelText('上传参考视频')).toBeInTheDocument();
  fireEvent.keyDown(text,{key:'Escape'});
  expect(screen.queryByRole('button',{name:'选择参考图'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'生成参数'}));
  expect(screen.getByText('测试参数')).toBeVisible();
  expect(submit).not.toHaveBeenCalled();expect(clip).not.toHaveBeenCalled();
});
it('respects provider capabilities and sends a real mode choice',()=>{
  const {setMode,submit}=mount();
  fireEvent.click(screen.getByRole('button',{name:'首帧参考'}));
  fireEvent.click(screen.getByRole('button',{name:'图片参考'}));
  expect(setMode).toHaveBeenCalledWith('reference_image');
  expect(submit).not.toHaveBeenCalled();
});
it('does not advertise unsupported uploads or permit changing a locked shot source',()=>{
  const {setMode}=mount('dashscope-wan27-i2v');
  fireEvent.click(screen.getByRole('button',{name:'首帧参考'}));
  expect(screen.getByText(/万相使用一张首帧.*尾帧链接/)).toBeVisible();
  expect(screen.getByRole('button',{name:'图片参考'})).toBeDisabled();
  expect(screen.queryByLabelText('上传参考视频')).toBeNull();
  expect(setMode).not.toHaveBeenCalled();
  cleanup();
  const {tab}=mount('volcengine-seedance',{storyboardInput:'board'});
  fireEvent.click(screen.getByRole('button',{name:'查看分镜输入'}));
  expect(tab).toHaveBeenCalledWith('connections');
  expect(screen.queryByLabelText('上传参考视频')).toBeNull();
});
