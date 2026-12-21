import {describe,it,expect} from 'vitest';
import {buildLiblibRequest,createLiblibManifest,normalizeLiblib,liblibPoll,LIBLIB_IMAGES,LIBLIB_VIDEOS,
  videoSubmissionDurations,parseProviderManifest,type JsonObject} from '../videoStudio/browser';

const start='https://cdn.example/start.png',end='https://cdn.example/end.jpg';
const input=(modelId:string,params:JsonObject={},images:string[]=[])=>{
  const assets=images.map(uri=>({kind:'image',uri}));
  return {modelId,params,prompt:'A silver robot',inputs:{image:assets,connectedImages:assets}};
};
describe('LiblibAI documented media protocol',()=>{
  it('uses reviewed templates for every image route and never forwards arbitrary node parameters',()=>{
    expect(parseProviderManifest(createLiblibManifest())).toEqual(createLiblibManifest());
    for(const id of Object.keys(LIBLIB_IMAGES)){
      const {body}=buildLiblibRequest('liblib-image',input(id,{fakeSecret:'discard'}));
      expect(body.templateUuid).toMatch(/^[a-f0-9]{32}$/);
      expect(body.generateParams).toMatchObject({imgCount:1,prompt:'A silver robot'});
      expect(JSON.stringify(body)).not.toContain('discard');
      if(id!=='liblib-qwen'){
        const request=buildLiblibRequest('liblib-image',input(id,{},[start]));
        expect(JSON.stringify(request.body).split(start)).toHaveLength(2);
      }
    }
    expect(liblibPoll('liblib-star3','a').path).toBe('api/generate/webui/status');
    expect(liblibPoll('liblib-dream45','b')).toEqual({path:'api/generate/status',body:{generateUuid:'b'}});
  });
  it('routes both text and frames and preserves duration as a string',()=>{
    for(const model of Object.keys(LIBLIB_VIDEOS)){
      expect(videoSubmissionDurations('liblibai',model,false)).toEqual([5,10]);
      const text=buildLiblibRequest('liblib-video',input(model,{duration:10}));
      const image=buildLiblibRequest('liblib-video',input(model,{duration:5},[start]));
      expect(text.body.generateParams).toMatchObject({duration:'10',model:model.slice(7)});
      expect(image.body.generateParams).toMatchObject({duration:'5'});
      expect(JSON.stringify(image.body).split(start)).toHaveLength(2);
      if(model!=='liblib-kling-video-o1'){
        expect(text.path).toBe('api/generate/video/kling/text2video');
        expect(image.path).toBe('api/generate/video/kling/img2video');
      }
    }
    const dual=buildLiblibRequest('liblib-video',input('liblib-kling-video-o1',{last_frame_url:end},[start]));
    expect(dual.body.generateParams).toMatchObject({images:[{image_url:start,type:'start_frame'},{image_url:end,type:'end_frame'}]});
    const v16=buildLiblibRequest('liblib-video',input('liblib-kling-v1-6',{last_frame_url:end,mode:'pro'},[start]));
    expect(v16.body.generateParams).toMatchObject({startFrame:start,endFrame:end,mode:'pro'});
    const multi=buildLiblibRequest('liblib-video',input('liblib-kling-v1-6',{image_mode:'reference_image'},[start,end]));
    expect(multi.path).toBe('api/generate/video/kling/multiImg2video');
    expect(multi.body.generateParams).toMatchObject({referenceImages:[start,end]});
  });
  it('rejects bad references, incompatible modes, and excess images before submission',()=>{
    for(const bad of ['file:///movie','http://localhost/test','https://127.0.0.1/a','https://abc:xyz@example.org/a','data:image/png;base64,abc']){
      expect(()=>buildLiblibRequest('liblib-image',input('liblib-dream45',{},[bad]))).toThrow();
    }
    expect(()=>buildLiblibRequest('liblib-image',input('liblib-kontext-pro',{},[start,end]))).toThrow();
    expect(()=>buildLiblibRequest('liblib-video',input('liblib-kling-v2-6',{last_frame_url:end},[start]))).toThrow();
    expect(()=>buildLiblibRequest('liblib-video',input('liblib-kling-v2-5-turbo',{mode:'std'}))).toThrow();
    expect(()=>buildLiblibRequest('liblib-video',input('liblib-kling-v1-6',{duration:8}))).toThrow();
  });
  it('never promotes unfinished, unreviewed or mismatched results',()=>{
    const op=createLiblibManifest().operations['image.poll'];
    const response=(generateStatus:number,auditStatus=3)=>({code:0,data:{generateUuid:'id',generateStatus,images:[{auditStatus,imageUrl:start}]}});
    for(const state of [1,2,3,4,6,7])expect(normalizeLiblib(response(state),op,'id').url).toBeUndefined();
    expect(normalizeLiblib(response(5,4),op,'id')).toMatchObject({state:6});
    expect(normalizeLiblib(response(5),op,'id').url).toBe(start);
    expect(()=>normalizeLiblib(response(5),op,'other')).toThrow('不一致');
  });
});
