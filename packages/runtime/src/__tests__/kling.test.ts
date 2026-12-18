import { describe,expect,it,vi } from 'vitest';
import { createEmptyVideoProject, type JsonObject, type StudioNode } from '../videoStudio/model';
import { createVideoStudioJobRunner, type ProviderExecutionContext } from '../videoStudio/jobs';
import { createKlingManifest,buildMediaProviderRequest,findMediaProviderTemplate,parseProviderManifest,KLING_BASE_URL } from '../videoStudio/providerHub';
import { videoSubmissionDurations } from '../videoStudio/videoDuration';
import { directVideoShots } from '../videoStudio/directVideoShots';

function fixture(modelId='kling-4.0',operationId='video.generate') {
  const manifest=parseProviderManifest(findMediaProviderTemplate('kling')!.createManifest());
  const cap=manifest.operations[operationId].capability;
  const now='2026-12-15T00:00:00.000Z';
  const provider:ProviderExecutionContext={manifest,connection:{
    schemaVersion:'jarvis.provider-connection.v1',id:'conn',name:'可灵',baseUrl:KLING_BASE_URL,
    manifestId:manifest.id,approvedOrigins:[KLING_BASE_URL],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},
    discoveryMode:'manual',secretRef:'secret:primary'
  },model:{connectionId:'conn',remoteId:modelId,displayName:modelId,rawMetadata:{},discoveredAt:now,
    capabilities:[{id:cap,verified:true,source:'manual',operationId}]}};
  const node:StudioNode={id:'node',title:'生成',capabilityId:cap,capabilityVersion:'1',params:{prompt:'林间穿行'},inputs:{},
    position:{x:0,y:0},status:'draft',approval:'approved',outputAssetIds:[],providerBinding:{connectionId:'conn',modelId,operationId}};
  const project=createEmptyVideoProject({id:'p',title:'test',prompt:'test',createdAt:now,initialRevisionId:'r'});
  project.graph.nodes.push(node);
  const fetchImpl=vi.fn<typeof fetch>();
  const runner=createVideoStudioJobRunner({fetchImpl,resolveSecret:async()=>'only-for-test',saveJob:async()=>{}});
  return {provider,node,project,runner,fetchImpl};
}
describe('Kling generation',()=>{
  it.each([
    ['kling-4.5-preview','video.preview','text-to-video/kling-4.5-preview','video'],
    ['kling-4.0','video.generate','omni-video/kling-4.0','video'],
    ['kling-4.0-flash','video.flash','omni-video/kling-4.0-flash','video'],
    ['kling-image-4.0','image.generate','image-generation/kling-4.0','image']
  ])('submits %s once, polls the original task and only accepts matching outputs',async(model,op,path,type)=>{
    const {runner,provider,node,project,fetchImpl}=fixture(model,op);
    const id='893605946402811985',url='https://cdn.example.com/out';
    fetchImpl.mockResolvedValueOnce(Response.json({code:0,data:{id,status:'submitted'}}))
      .mockResolvedValueOnce(Response.json({code:0,data:[{id:'other',status:'failed'},{id,status:'processing',outputs:[{type,url}]}]}))
      .mockResolvedValueOnce(Response.json({code:0,data:[{id,status:'succeeded',outputs:[{type:'audio',url:url+'-audio'},{type,url}]}]}));
    const submitted=await runner.submit(project,node,provider);
    expect(submitted).toMatchObject({remoteTaskId:id,status:'queued'});
    const running=await runner.poll(submitted,provider);
    expect(running.status).toBe('running');
    const completed=await runner.poll(running,provider);
    expect(completed).toMatchObject({status:'succeeded',outputs:[{uri:url}]});
    const poll=KLING_BASE_URL+'/tasks?task_ids='+id;
    expect(fetchImpl.mock.calls.map(([url,init])=>[String(url),init?.method])).toEqual([[KLING_BASE_URL+'/'+path,'POST'],[poll,'GET'],[poll,'GET']]);
    for(const [,init] of fetchImpl.mock.calls)expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer only-for-test');
    expect(JSON.stringify(completed)).not.toContain('only-for-test');
  });
  it('uses native duration and passes frame, video, HDR and ratio settings',()=>{
    const {node,project}=fixture();
    node.params.duration=30;
    const seconds=videoSubmissionDurations('kling','kling-4.0',true);
    expect(seconds.at(-1)).toBe(30);
    expect(videoSubmissionDurations('kling','kling-4.0-flash',false).at(-1)).toBe(20);
    expect(directVideoShots(project,node,seconds,()=> 'unused')).toBeUndefined();
    const url='https://cdn.example.com/clip.mp4',first={kind:'image',uri:'data:image/png;base64,YWJj'};
    const body=buildMediaProviderRequest('kling-video',{modelId:'kling-4.0',prompt:'跟拍',inputs:{image:[first],connectedImages:[first],video:[{kind:'video',uri:url}]},
      params:{duration:30,ratio:'9:16',resolution:'4K',dynamic_range:'hdr',last_frame_url:'https://cdn.example.com/b.png'}});
    expect(body).toEqual({settings:{duration:30,resolution:'4k',dynamic_range:'hdr',aspect_ratio:'9:16'},contents:[
      {type:'prompt',text:'跟拍'},{type:'first_frame',url:'YWJj',id:'image_1'},
      {type:'last_frame',url:'https://cdn.example.com/b.png',id:'image_2'},{type:'feature_video',url,id:'video_1'}]});
  });
  it('accepts previous images and sends a single still',()=>{
    const url='https://cdn.example.com/ref.jpg';
    expect(buildMediaProviderRequest('kling-image',{modelId:'kling-image-4.0',prompt:'林间',params:{size:'8K'},inputs:{reference:[{kind:'image',uri:url}]}}))
      .toEqual({settings:{n:1,result_type:'single',resolution:'8k',aspect_ratio:'auto'},contents:[{type:'prompt',text:'林间'},{type:'refer_image',url,id:'image_1'}]});
  });
  it('rejects invalid references and unsupported Flash parameters',()=>{
    const invalid:JsonObject[]=[{duration:21},{duration:2},{resolution:'1080p'},{dynamic_range:'hdr'},{last_frame_url:'https://cdn.example.com/a.jpg'},
      {first_frame_url:'https://localhost/test.jpg'},{reference_audio_url:'https://example.com/a.mp3'}];
    for(const params of invalid){
      expect(()=>buildMediaProviderRequest('kling-flash',{modelId:'kling-4.0-flash',params,prompt:'test'})).toThrow();
    }
  });
  it('does not retry ambiguous submission or attach a different task',async()=>{
    const {runner,project,node,provider,fetchImpl}=fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({code:0,data:{status:'submitted'}}));
    expect(await runner.submit(project,node,provider)).toMatchObject({status:'paused',pauseReason:'submission_outcome_unknown'});
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it('never interprets a business failure as a successful asset',async()=>{
    const {runner,project,node,provider,fetchImpl}=fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({code:1002,message:'only-for-test',data:{id:'id',status:'succeeded',outputs:[{type:'video',url:'https://example.com/x'}]}}));
    const job=await runner.submit(project,node,provider);
    expect(job.status).toBe('failed');
    expect(JSON.stringify(job)).not.toContain('only-for-test');
  });
});

describe('Kling 4.5 Preview',()=>{
  const modelId='kling-4.5-preview';
  const first='https://cdn.example.com/start.png',last='https://cdn.example.com/end.jpg';
  const build=(params:JsonObject)=>buildMediaProviderRequest('kling-preview',{modelId,prompt:'升空',params});
  it('keeps the displayed default and does not split a native 45 second clip',()=>{
    const {project,node}=fixture(modelId,'video.preview');
    const durations=videoSubmissionDurations('kling',modelId,true);
    expect(durations).toHaveLength(43);
    expect(durations[0]).toBe(3);expect(durations.at(-1)).toBe(45);
    node.params.duration=45;
    expect(directVideoShots(project,node,durations,()=> 'unused')).toBeUndefined();
    expect(build({})).toEqual({prompt:'升空',settings:{duration:5,resolution:'1080p',aspect_ratio:'adaptive',prompt_mode:'director'}});
    expect(build({duration:45,resolution:'480p',ratio:'21:9',prompt_mode:'precision'})).toEqual({
      prompt:'升空',settings:{duration:45,resolution:'480p',aspect_ratio:'21:9',prompt_mode:'precision'}});
  });
  it('sends ordered frame roles and follows the start frame aspect ratio on the dedicated endpoint',async()=>{
    const {project,node,runner,fetchImpl,provider}=fixture(modelId,'video.preview');
    node.params={...node.params,duration:3,first_frame_url:first,last_frame_url:last,ratio:'9:16'};
    fetchImpl.mockResolvedValueOnce(Response.json({code:0,data:{id:'k45',status:'submitted'}}));
    const job=await runner.submit(project,node,provider);
    expect(job.remoteTaskId).toBe('k45');
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [endpoint,init]=fetchImpl.mock.calls[0];
    expect(String(endpoint)).toBe(KLING_BASE_URL+'/image-to-video/kling-4.5-preview');
    expect(JSON.parse(String(init?.body))).toEqual({contents:[
      {type:'prompt',text:expect.stringContaining('林间穿行')},{type:'first_frame',url:first,id:'image_1'},
      {type:'last_frame',url:last,id:'image_2'}],settings:{duration:3,resolution:'1080p',prompt_mode:'director'}});
  });
  it('blocks unsupported input instead of ignoring it or switching to a different model',()=>{
    const bad:JsonObject[]=[{duration:2},{duration:46},{duration:5.5},{dynamic_range:'hdr'},{resolution:'720p'},
      {resolution:'4k'},{last_frame_url:last},{image_mode:'reference_image'},{reference_video_url:'https://cdn.example.com/test.mp4'},
      {prompt_mode:'unverified'}];
    for(const params of bad)expect(()=>build(params)).toThrow();
    expect(()=>buildMediaProviderRequest('kling-preview',{modelId,prompt:'升空',inputs:{image:[
      {kind:'image',uri:first},{kind:'image',uri:last}]}})).toThrow(/单张/);
    expect(()=>buildMediaProviderRequest('kling-preview',{modelId,prompt:'图'.repeat(22001)})).toThrow(/过长/);
  });
  it('only resumes an old task with the exact official catalog extension',async()=>{
    const {project,node,runner,fetchImpl,provider}=fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({code:0,data:{id:'original',status:'submitted'}}))
      .mockResolvedValueOnce(Response.json({code:0,data:[{id:'original',status:'processing'}]}));
    const job=await runner.submit(project,node,{...provider,manifest:createKlingManifest(false)});
    expect((await runner.poll(job,provider)).status).toBe('running');
    provider.manifest.operations['video.poll'].path='unexpected';
    await expect(runner.poll(job,provider)).rejects.toThrow(/manifest content changed/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
