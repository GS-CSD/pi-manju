import {describe,expect,it} from 'vitest';
import {buildMediaProviderRequest} from '../videoStudio/mediaProviders';
const request=(modelId:string,params={},inputs={})=>buildMediaProviderRequest('seedream-image',{modelId,prompt:'角色参考',params,inputs});
describe('Seedream official version constraints',()=>{
  it('omits sequential generation for pro/flash and accepts supported single-image controls',()=>{
    for(const model of ['doubao-seedream-5-0-pro-260628','doubao-seedream-5-0-flash-260628','doubao-seedream-5-5-261015']) {
      const body=request(model,{size:'1.5K',watermark:false,output_format:'png'});expect(body).not.toHaveProperty('sequential_image_generation');expect(body).toMatchObject({size:'1.5K',watermark:false,output_format:'png'});
      expect(()=>request(model,{size:'4K'})).toThrow();
    }
  });
  it('supports fourteen references for lite/4.5/4.0 while pro remains capped at ten',()=>{
    const inputs={image:Array.from({length:14},(_,i)=>({kind:'image',uri:`https://cdn.example/${i}.png`}))};
    for(const model of ['doubao-seedream-5-0-lite-260128','doubao-seedream-4-5-251128','doubao-seedream-4-0-250828'])expect(request(model,{},inputs).image).toHaveLength(14);
    expect(()=>request('doubao-seedream-5-0-pro-260628',{},inputs)).toThrow('10');
  });
  it('validates model-specific sizes and custom pixel areas',()=>{
    expect(()=>request('doubao-seedream-4-5-251128',{size:'1K'})).toThrow();
    expect(request('doubao-seedream-5-0-lite-260128',{size:'3750x1250'}).size).toBe('3750x1250');
    expect(()=>request('doubao-seedream-4-5-251128',{size:'1500x1500'})).toThrow('像素面积');
    expect(()=>request('doubao-seedream-4-0-250828',{sequential_image_generation:'auto'})).toThrow('单图');
  });
});
