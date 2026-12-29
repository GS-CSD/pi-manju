import { describe,expect,it,vi } from 'vitest';
import { createEmptyVideoProject, type JsonObject, type StudioNode } from '../videoStudio/model';
import { createVideoStudioJobRunner, type ProviderExecutionContext } from '../videoStudio/jobs';
import { buildMediaProviderRequest,findMediaProviderTemplate,parseProviderManifest,VIDU_BASE_URL } from '../videoStudio/providerHub';
import { videoSubmissionDurations } from '../videoStudio/videoDuration';
import { directVideoShots } from '../videoStudio/directVideoShots';

function fixture(modelId='viduq4-preview',operationId='video.generate') {
  const manifest=parseProviderManifest(findMediaProviderTemplate('vidu')!.createManifest());
  const cap=manifest.operations[operationId].capability;
  const now='2026-12-16T00:00:00.000Z';
  const provider:ProviderExecutionContext={manifest,connection:{
    schemaVersion:'jarvis.provider-connection.v1',id:'conn',name:'Vidu',baseUrl:VIDU_BASE_URL,
    manifestId:manifest.id,approvedOrigins:[VIDU_BASE_URL],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},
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

const first='https://cdn.example.com/first.png',last='https://cdn.example.com/last.jpg';
const clip='https://cdn.example.com/result.mp4';
const routes:[string,string,JsonObject,string,string[]][]=[
  ['viduq4-preview','video.generate',{duration:16,resolution:'4K',ratio:'9:16'},'text2video',[]],
  ['viduq3-pro','video.generate',{duration:1,first_frame_url:first},'img2video',[first]],
  ['viduq3-turbo','video.generate',{first_frame_url:first,last_frame_url:last},'start-end2video',[first,last]],
  ['viduq4-preview','video.generate',{first_frame_url:first,image_mode:'reference_image'},'reference2video',[first]],
  ['viduq2','image.generate',{size:'4K'},'reference2image',[]],
  ['viduq2','image.generate',{first_frame_url:first,size:'2K'},'reference2image',[first]]
];
describe('Vidu official API',()=>{
  it.each(routes)('dispatches %s %s with %j to %s and polls the same task',async(model,operation,params,path,images)=>{
    const {runner,project,node,provider,fetchImpl}=fixture(model,operation);
    Object.assign(node.params,params);
    const id='12345678909876543210',url=operation==='video.generate'?clip:last;
    fetchImpl.mockResolvedValueOnce(Response.json({task_id:id,state:'created'}))
      .mockResolvedValueOnce(Response.json({id,state:'queueing',creations:[{url:'https://example.com/pending'}]}))
      .mockResolvedValueOnce(Response.json({id,state:'processing'}))
      .mockResolvedValueOnce(Response.json({id,state:'success',creations:[{url,cover_url:first}]}));
    let job=await runner.submit(project,node,provider);
    expect(job).toMatchObject({status:'queued',remoteTaskId:id,requestSummary:{path:'/ent/v2/'+path}});
    const body=JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(body.model).toBe(model);
    expect(body.images??[]).toEqual(images);
    if(path==='img2video')expect(body.is_rec).toBe(false);
    if(path==='text2video')expect(body).toMatchObject({resolution:'4K',aspect_ratio:'9:16',audio:true,duration:16});
    if(path==='start-end2video')expect(body).not.toHaveProperty('aspect_ratio');
    job=await runner.poll(job,provider);
    expect(job).toMatchObject({status:'queued',outputs:[]});
    job=await runner.resume(job,project,node,provider);
    expect(job.status).toBe('running');
    job=await runner.poll(job,provider);
    expect(job).toMatchObject({status:'succeeded',outputs:[{uri:url}]});
    expect(JSON.stringify(job)).not.toContain('only-for-test');
    for(const [i,[address,init]] of fetchImpl.mock.calls.entries()){
      expect(new Headers(init?.headers).get('Authorization')).toBe('Token only-for-test');
      expect(init?.redirect).toBe('error');
      expect(init?.method).toBe(i===0?'POST':'GET');
      expect(address).toBe(VIDU_BASE_URL+'/ent/v2/'+(i===0?path:'tasks/'+id+'/creations'));
    }
  });
  it('deduplicates local frames also present in connectedImages and passes Q4 reference audio',()=>{
    const uri='data:image/png;base64,YWJj',frame={kind:'image',uri},sound='https://example.com/track.mp3';
    const inputs={image:[frame,{kind:'image',uri:first}],connectedImages:[frame]};
    const params={reference_audio_url:sound,image_mode:'reference_image'};
    expect(buildMediaProviderRequest('vidu-video',{modelId:'viduq4-preview',inputs,params,prompt:'春天'}))
      .toMatchObject({images:[uri,first],sounds:[sound]});
    expect(buildMediaProviderRequest('vidu-image',{modelId:'viduq2',inputs,params:{size:'2K'},prompt:'春天'}))
      .toMatchObject({images:[uri,first],resolution:'2K'});
  });
  it('uses native durations and preserves the storyboard path',()=>{
    const {node,project}=fixture();
    const options=videoSubmissionDurations('vidu','viduq4-preview',true);
    expect(options).toHaveLength(14);
    expect(videoSubmissionDurations('vidu','viduq3-pro',false)).toHaveLength(16);
    node.params.duration=12;
    expect(directVideoShots(project,node,options,()=> 'unused')).toBeUndefined();
    node.params.duration=17;
    expect(directVideoShots(project,node,options,()=> 'unused')).toBeUndefined();
    node.params.duration=12;
    node.params.prompt='0-3秒：机械手臂抬起。\n3-6秒：灯光亮起。';
    let seq=0;
    expect(directVideoShots(project,node,options,()=> 'n'+(++seq))?.operations.length).toBeGreaterThan(1);
  });
  it('fails before sending unsupported modes and private links',async()=>{
    const cases:JsonObject[]=[{duration:2},{duration:17},{resolution:'8K'},{last_frame_url:last},{image_mode:'reference_image'},
      {reference_video_url:clip},{first_frame_url:'https://127.0.0.1/secret.jpg'},{first_frame_url:'file:///private/path'}];
    const {node,project,runner,fetchImpl,provider}=fixture();
    for (const params of cases){
      node.params={prompt:'海边',...params};
      await expect(runner.submit(project,node,provider)).rejects.toThrow('Vidu');
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('rejects mismatched results and never repeats submission',async()=>{
    const {node,project,fetchImpl,provider}=fixture();
    let clock = project.createdAt;
    const runner=createVideoStudioJobRunner({fetchImpl,now:()=>clock,resolveSecret:async()=>'only-for-test',saveJob:async()=>{}});
    fetchImpl.mockResolvedValueOnce(Response.json({task_id:'one',state:'created'}))
      .mockResolvedValueOnce(Response.json({id:'other',state:'success',creations:[{url:clip}]}))
      .mockResolvedValueOnce(Response.json({id:'one',state:'failed',creations:[{url:clip}]}));
    const job=await runner.submit(project,node,provider);
    const retry=await runner.poll(job,provider);
    expect(retry).toMatchObject({status:'retrying',remoteTaskId:'one',outputs:[]});
    expect(await runner.resume(retry,project,node,provider)).toEqual(retry);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clock=retry.nextPollAt!;
    expect(await runner.resume(retry,project,node,provider)).toMatchObject({status:'failed',outputs:[]});
    expect(fetchImpl.mock.calls.map(([,init])=>init?.method)).toEqual(['POST','GET','GET']);
  });
  it.each(['json','empty','rejected'])('cancels by original task id with %s response',async mode=>{
    const {node,project,runner,fetchImpl,provider}=fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({task_id:'one',state:'created'})).mockResolvedValueOnce(
      mode==='empty'?new Response(''):mode==='rejected'?Response.json({error:'denied'}):Response.json({}));
    const result=await runner.cancel(await runner.submit(project,node,provider),provider);
    expect(result.status).toBe(mode==='rejected'?'paused':'cancelled');
    expect(fetchImpl.mock.calls[1][0]).toBe(VIDU_BASE_URL+'/ent/v2/tasks/one/cancel');
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))).toEqual({id:'one'});
  });
  it('pauses on an ambiguous receipt and hides private response details',async()=>{
    const {node,project,runner,fetchImpl,provider}=fixture();
    fetchImpl.mockResolvedValueOnce(Response.json({state:'created'})).mockResolvedValueOnce(Response.json({message:'only-for-test'},{status:401}));
    const pending=await runner.submit(project,node,provider);
    expect(pending.pauseReason).toBe('submission_outcome_unknown');
    await runner.resume(pending,project,node,provider);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const failed=await runner.submit(project,node,provider);
    expect(failed.status).toBe('failed');
    expect(JSON.stringify(failed)).not.toContain('only-for-test');
  });
});

it.each([true,false])('keeps a successful video result even if local caching fails (cache %s)',async success=>{
  const {node,project,fetchImpl,provider}=fixture();
  const local='/api/jarvis/studio-media/p/playback/'+'a'.repeat(64)+'.mp4';
  const cacheVideo=vi.fn(async()=>{if(!success)throw Error('disk full');return local;});
  const runner=createVideoStudioJobRunner({fetchImpl,cacheVideo,resolveSecret:async()=>'test',saveJob:async()=>{}});
  fetchImpl.mockResolvedValueOnce(Response.json({task_id:'test',state:'created'}))
    .mockResolvedValueOnce(Response.json({id:'test',state:'success',creations:[{url:clip}]}));
  const job=await runner.poll(await runner.submit(project,node,provider),provider);
  expect(job.status).toBe('succeeded');
  expect(job.outputs[0].uri).toBe(clip);
  expect(job.outputs[0].localVideoUri).toBe(success?local:undefined);
  expect(cacheVideo).toHaveBeenCalledWith(project.id,clip);
  const {applyCanvasJobResult}=await import('../videoStudio/workflow');
  const updated=applyCanvasJobResult(project,node.id,job);
  expect(updated.assetIndex[updated.graph.nodes[0].outputAssetIds[0]].localVideoUri).toBe(success?local:undefined);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
