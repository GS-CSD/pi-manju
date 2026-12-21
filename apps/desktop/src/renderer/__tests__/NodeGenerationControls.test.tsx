import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { NodeGenerationControls } from '../videoStudio/NodeGenerationControls';
const node = (capabilityId: string): StudioNode => ({ id: 'node', title: 'node', capabilityId, capabilityVersion: '1', inputs: {}, params: { prompt: 'keep' }, position: { x: 0, y: 0 }, status: 'draft', approval: 'required', outputAssetIds: [] });
afterEach(cleanup);
describe('node composer quick controls', () => {
  it('edits actual voice and speed parameters while preserving the prompt', () => {
    const onChange = vi.fn(); render(<NodeGenerationControls node={node('audio.tts')} providers={[]} disabled={false} onChange={onChange}/>);
    fireEvent.change(screen.getByLabelText('音色 ID'), { target: { value: 'voice-123' } }); fireEvent.blur(screen.getByLabelText('音色 ID'));
    expect(onChange).toHaveBeenLastCalledWith({ prompt: 'keep', voice_id: 'voice-123' });
    fireEvent.change(screen.getByLabelText('配音语速'), { target: { value: '1.2' } }); expect(onChange).toHaveBeenLastCalledWith({ prompt: 'keep', speed: 1.2 });
    expect(screen.queryByLabelText('表现力')).toBeNull(); expect(screen.getByText('跟随接口')).toBeVisible();
  });
  it('keeps Jimeng duration and resolution restrictions in the compact UI', () => {
    const video = { ...node('video.generate'), providerBinding: { connectionId: 'jimeng', modelId: 'jimeng_ti2v_v30_pro', operationId: 'video.generate' } };
    render(<NodeGenerationControls node={video} providers={[]} disabled={false} onChange={vi.fn()}/>);
    expect(screen.getByLabelText('视频时长')).toHaveAttribute('step', '5'); expect(screen.getByLabelText('视频时长')).toHaveAttribute('max', '10');
    expect(screen.getByLabelText('视频分辨率').querySelectorAll('option')).toHaveLength(1);
    expect(screen.queryByRole('option', { name: 'adaptive' })).toBeNull();
  });
  it('uses the chosen Seedream version dimensions and locks controls during tasks', () => {
    const image = { ...node('image.generate'), providerBinding: { connectionId: 'ark', modelId: 'doubao-seedream-4-5', operationId: 'image.generate' } };
    render(<NodeGenerationControls node={image} providers={[]} disabled onChange={vi.fn()}/>);
    expect(screen.getByRole('group', { name: '图片尺寸' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: '4K' })).toBeDisabled();
    expect(screen.queryByRole('radio', { name: '1K' })).toBeNull();
  });
});

it('sets an image size and restores the model default without losing the prompt', () => {
  const image = node('image.generate'), onChange = vi.fn();
  const view = render(<NodeGenerationControls node={image} providers={[]} disabled={false} onChange={onChange}/>);
  fireEvent.click(screen.getByRole('radio', {name:'2K'}));
  expect(onChange).toHaveBeenCalledWith({prompt:'keep',size:'2K'});
  view.rerender(<NodeGenerationControls node={{...image,params:{...image.params,size:'2K'}}} providers={[]} disabled={false} onChange={onChange}/>);
  fireEvent.click(screen.getByRole('radio', {name:'默认'}));
  expect(onChange).toHaveBeenLastCalledWith({prompt:'keep'});
});

it('shows only Preview settings and keeps the frame ratio locked with an image',()=>{
  const video={...node('video.generate'),providerBinding:{connectionId:'k',modelId:'kling-4.5-preview',operationId:'video.preview'}};
  const onChange=vi.fn();
  const props={providers:[{id:'k',manifestId:'kling'}] as Parameters<typeof NodeGenerationControls>[0]['providers'],disabled:false,onChange};
  const {rerender}=render(<NodeGenerationControls node={video} {...props}/>);
  expect(screen.getByLabelText('视频时长')).toHaveAttribute('min','3');
  expect(screen.getByLabelText('视频时长')).toHaveAttribute('max','45');
  expect(screen.getByLabelText('视频时长')).toHaveAttribute('step','1');
  expect(screen.getByLabelText('视频分辨率').querySelectorAll('option')).toHaveLength(3);
  expect(screen.getByRole('option',{name:'480p 样片'})).toHaveValue('480p');
  expect(screen.getByRole('option',{name:'1080p'})).toBeEnabled();
  expect(screen.queryByLabelText('可灵动态范围')).toBeNull();
  fireEvent.change(screen.getByLabelText('可灵提示词模式'),{target:{value:'precision'}});
  expect(onChange).toHaveBeenCalledWith({prompt:'keep',prompt_mode:'precision'});
  rerender(<NodeGenerationControls node={{...video,params:{first_frame_url:'https://cdn.example.org/first.png'}}} {...props}/>);
  expect(screen.queryByLabelText('视频画幅')).toBeNull();
  expect(screen.getByText('画面比例跟随首帧')).toBeVisible();
});

it('uses LiblibAI model-specific modes, ratios and durations',()=>{
  const providers=[{id:'lib',manifestId:'liblibai'}] as Parameters<typeof NodeGenerationControls>[0]['providers'];
  const onChange=vi.fn();
  const props={providers,disabled:false,onChange};
  const image={...node('image.generate'),providerBinding:{connectionId:'lib',modelId:'liblib-dream45',operationId:'image.generate'}};
  const {rerender}=render(<NodeGenerationControls {...props} node={image}/>);
  fireEvent.change(screen.getByLabelText('LiblibAI 图片比例'),{target:{value:'9:16'}});
  expect(onChange).toHaveBeenCalledWith({prompt:'keep',aspect_ratio:'9:16'});
  const video={...node('video.generate'),providerBinding:{connectionId:'lib',modelId:'liblib-kling-v2-5-turbo',operationId:'video.generate'}};
  rerender(<NodeGenerationControls {...props} node={video}/>);
  expect(screen.getByLabelText('LiblibAI 视频模式')).toHaveValue('pro');
  expect(screen.getByRole('option',{name:'标准'})).toBeDisabled();
  expect(screen.getByLabelText('视频时长')).toHaveAttribute('step','5');
  expect(screen.getByLabelText('视频时长')).toHaveAttribute('max','10');
  expect(screen.queryByLabelText('视频分辨率')).toBeNull();
  expect(screen.queryByLabelText('可灵动态范围')).toBeNull();
});
