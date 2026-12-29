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
  expect(screen.getByRole('heading',{name:'视频提示词'})).toBeVisible();
  expect(screen.getByRole('group',{name:'模型与生成参数'})).toContainElement(screen.getByRole('button',{name:'选择模型'}));
  expect(screen.getByRole('button',{name:'添加参考素材'})).toHaveTextContent('参考图');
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

it('keeps the selected video reference legible and shows raw tokens only on request',async()=>{
  const {ReferencePictures}=await import('../videoStudio/canvas/ReferencePictures');
  const prompt='{{图1}} 夜色\n{{图2}} 推近';
  const props={limit:30,prompt,length:prompt.length,issues:[],pictures:[
    {number:1,uses:[{kind:'场景' as const,description:'雨夜码头'}]},
    {number:2,uses:[{kind:'分镜' as const,sequence:1,start:0,end:3,description:'飞船离开码头'}]}
  ]};
  render(<ReferencePictures {...props} compact/>);
  expect(screen.getByText('雨夜码头')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'查看参考图 2'}));
  expect(screen.getByText('飞船离开码头')).toBeVisible();
  expect(screen.getByText('0–3 秒')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'完整提示词'}));
  expect(screen.getByText('图 02')).toBeVisible();
  expect(screen.queryByText(/\{\{图2\}\}/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'查看原文'}));
  expect(screen.getByText(/\{\{图2\}\}/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'返回图片'}));
  expect(screen.getByRole('button',{name:'查看参考图 2'})).toHaveAttribute('aria-pressed','true');
});

it('distinguishes pending roles, scenes and timed frames from a failed image',async()=>{
  const {PictureList}=await import('../videoStudio/canvas/ReferencePictures');
  const asset={id:'a',name:'pilot',kind:'image' as const,uri:'pilot.png',createdAt:'2026-01-01T00:00:00Z',
    provenance:{source:'upload' as const,parentAssetIds:[]}};
  const {rerender}=render(<PictureList pictures={[
    {number:1,uses:[{kind:'角色',description:'驾驶员：蓝色战甲'}]},
    {number:2,uses:[{kind:'场景',description:'海面'}]},
    {number:3,uses:[{kind:'分镜',sequence:1,start:0,end:2.5,description:'起飞'}]},
    {number:4,asset,uses:[]}
  ]}/>);
  for(const name of ['角色 · 待生成','场景 · 待生成','镜头 01 · 0–2.5 秒 · 待生成'])
    expect(screen.getByRole('img',{name})).toBeVisible();
  fireEvent.error(screen.getByAltText('图4'));
  expect(screen.getByRole('img',{name:'图片加载失败'})).toBeVisible();
  rerender(<PictureList pictures={[{number:4,asset:{...asset,uri:'updated.png'},uses:[]}]}/>);
  expect(screen.getByAltText('图4')).toHaveAttribute('src','updated.png');
  expect(screen.queryByText('待生成')).toBeNull();
});
