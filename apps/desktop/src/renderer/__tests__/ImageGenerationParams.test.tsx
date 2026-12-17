import '@testing-library/jest-dom/vitest';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {ImageGenerationParams} from '../videoStudio/ImageGenerationParams';
import type {StudioNode} from '@jarvis/runtime/videoStudio/browser';
afterEach(cleanup);
const node:StudioNode={id:'n',title:'n',capabilityId:'image.generate',capabilityVersion:'1',inputs:{},params:{},position:{x:0,y:0},approval:'required',status:'draft',outputAssetIds:[]};
describe('minimal provider-specific image parameters',()=>{
  it('limits the Seedream pro sizes and sends explicit image options',()=>{
    const onChange=vi.fn();render(<ImageGenerationParams node={{...node,providerBinding:{connectionId:'p',modelId:'doubao-seedream-5-0-pro-260628'}}} onChange={onChange}/>);
    expect(screen.queryByRole('option',{name:'4K'})).toBeNull();expect(screen.getByRole('option',{name:'1.5K'})).toBeVisible();
    fireEvent.click(screen.getByLabelText('Seedream 添加水印'));expect(onChange).toHaveBeenCalledWith({watermark:false});
    fireEvent.change(screen.getByLabelText('Seedream 图片输出格式'),{target:{value:'png'}});expect(onChange).toHaveBeenLastCalledWith({output_format:'png'});
  });
  it('shows Jimeng sizes without incorrectly exposing Seedream options',()=>{
    render(<ImageGenerationParams node={{...node,providerBinding:{connectionId:'p',modelId:'jimeng_seedream46_cvtob'}}} onChange={vi.fn()}/>);
    expect(screen.getByRole('option',{name:'4K'})).toBeVisible();expect(screen.queryByRole('option',{name:'1.5K'})).toBeNull();expect(screen.queryByLabelText('Seedream 添加水印')).toBeNull();
  });
});
