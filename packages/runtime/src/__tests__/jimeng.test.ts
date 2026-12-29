import { directVideoShots } from '../videoStudio/directVideoShots';
import { videoSubmissionDurations } from '../videoStudio/videoDuration';
import { describe, expect, it, vi } from 'vitest';
import { buildJimengRequest, buildJimengPollRequest, createJimengProviderManifest, JIMENG_BASE_URL, normalizeJimengResponse } from '../videoStudio/jimeng';
import { parseProviderManifest } from '../videoStudio/providerSchema';
import { createEmptyVideoProject, type JsonObject, type StudioNode } from '../videoStudio/model';
import { createVideoStudioJobRunner, type ProviderExecutionContext } from '../videoStudio/jobs';
const now='2026-11-16T00:00:00Z';
const variables={modelId:'jimeng_t2i_v40',prompt:'一只纸船',params:{size:'2K'}};
function fixture(kind:'image'|'video'='image') {
  const manifest=createJimengProviderManifest(kind),modelId=kind==='image'?'jimeng_t2i_v40':'jimeng_ti2v_v30_pro';
  const provider:ProviderExecutionContext={manifest,connection:{schemaVersion:'jarvis.provider-connection.v1',id:'jimeng',name:'即梦',baseUrl:JIMENG_BASE_URL,manifestId:manifest.id,approvedOrigins:[JIMENG_BASE_URL],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},discoveryMode:'manual',secretRef:'secret:test'},model:{connectionId:'jimeng',remoteId:modelId,displayName:modelId,rawMetadata:{},discoveredAt:now,capabilities:[{id:kind==='image'?'image.generate':'video.generate',verified:true,source:'manual',operationId:kind==='image'?'image.generate':'video.generate'}]}};
  const node:StudioNode={id:'node',title:'生成',capabilityId:kind==='image'?'image.generate':'video.generate',capabilityVersion:'1',params:{prompt:'纸船缓慢移动'},inputs:{},position:{x:0,y:0},status:'draft',approval:'approved',outputAssetIds:[],providerBinding:{connectionId:'jimeng',modelId,operationId:kind==='image'?'image.generate':'video.generate'}};
  const project=createEmptyVideoProject({id:'p',title:'test',prompt:'test',createdAt:now,initialRevisionId:'r'});project.graph.nodes.push(node);
  return {provider,node,project};
}
describe('Jimeng official async protocol',()=>{
  it.each(['image','video'] as const)('validates the %s manifest with POST-based polling',kind=>{
    const manifest=createJimengProviderManifest(kind);expect(parseProviderManifest(manifest)).toEqual(manifest);expect(manifest.operations[`${kind}.poll`].method).toBe('POST');
  });
  it('sends the proper req_key, numeric size and forced single-image output',()=>{
    expect(buildJimengRequest('image',variables)).toEqual({req_key:'jimeng_t2i_v40',prompt:'一只纸船',force_single:true,size:2048**2});
    expect(buildJimengRequest('image',{...variables,inputs:{image:[{kind:'image',uri:'data:image/jpeg;base64,/9j/2Q=='}]}})).toMatchObject({binary_data_base64:['/9j/2Q==']});
    expect(()=>buildJimengRequest('image',{...variables,inputs:{image:[{kind:'image',uri:'https://cdn.example/a.png'},{kind:'image',uri:'data:image/jpeg;base64,/9j/2Q=='}]}})).toThrow('混用');
    const images=Array.from({length:14},(_,index)=>({kind:'image',uri:`https://cdn.example/${index}.png`}));
    expect(()=>buildJimengRequest('image',{...variables,inputs:{image:images}})).toThrow('10');
    expect(buildJimengRequest('image',{...variables,modelId:'jimeng_seedream46_cvtob',inputs:{image:images}}).image_urls).toHaveLength(14);
  });
  it('maps video seconds to frames and rejects unsupported references before submission',()=>{
    expect(buildJimengRequest('video',{modelId:'jimeng_ti2v_v30_pro',prompt:'跟拍',params:{duration:10,ratio:'16:9'}})).toEqual({req_key:'jimeng_ti2v_v30_pro',prompt:'跟拍',frames:241,aspect_ratio:'16:9'});
    const invalidParams: JsonObject[] = [{duration:8},{last_frame_url:'https://cdn.example/tail.jpg'},{reference_video_url:'https://cdn.example/model.mp4'},{resolution:'1080p'}];
    for(const params of invalidParams)expect(()=>buildJimengRequest('video',{modelId:'jimeng_ti2v_v30_pro',prompt:'跟拍',params})).toThrow();
    expect(()=>buildJimengRequest('image',{...variables,modelId:'doubao-seedream-4-0'})).toThrow('req_key');
    expect(()=>buildJimengRequest('image',{...variables,params:{first_frame_url:'http://localhost/a.png'}})).toThrow();
  });
  it.each(['image','video'] as const)('signs submission and original-task polling for %s without replaying creation',async kind=>{
    const f=fixture(kind),fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({code:10000,data:{task_id:'task-123'}}))
      .mockResolvedValueOnce(Response.json({code:10000,data:{status:'generating'}}))
      .mockResolvedValueOnce(Response.json({code:10000,data:{status:'done',...(kind==='image'?{image_urls:['https://cdn.example/output.png']}:{video_url:'https://cdn.example/output.mp4'})}}));
    const signRequest=vi.fn(async({headers}:{headers:Headers})=>{expect(headers.has('Authorization')).toBe(false);headers.set('Authorization','HMAC-SHA256 signed-test');return headers;});
    const runner=createVideoStudioJobRunner({fetchImpl,resolveSecret:async()=>'{"accessKeyId":"ak","secretKey":"sk"}',saveJob:async()=>{},signRequest});
    let job=await runner.submit(f.project,f.node,f.provider);expect(job.remoteTaskId).toBe('task-123');expect(job.status).toBe('queued');
    job=await runner.poll(job,f.provider);expect(job.status).toBe('running');
    job=await runner.poll(job,f.provider);expect(job.status).toBe('succeeded');expect(job.outputs).toHaveLength(1);
    expect(fetchImpl.mock.calls.map(call=>new URL(String(call[0])).searchParams.get('Action'))).toEqual(['CVSync2AsyncSubmitTask','CVSync2AsyncGetResult','CVSync2AsyncGetResult']);
    expect(fetchImpl.mock.calls.map(call=>call[1]?.method)).toEqual(['POST','POST','POST']);
    expect(JSON.parse(String(fetchImpl.mock.calls[1][1]?.body))).toEqual(buildJimengPollRequest(f.node.providerBinding?.modelId,'task-123'));
    expect(signRequest).toHaveBeenCalledTimes(3);expect(JSON.stringify(job)).not.toContain('secretKey');
  });
  it('honors business failure codes even if a response contains a fake success URL',()=>{
    expect(normalizeJimengResponse({code:50500,data:{status:'done',image_urls:['https://cdn.example/never.png']}},true)).toEqual({status:'failed'});
    expect(normalizeJimengResponse({code:10000,data:{status:'generating',image_urls:['https://cdn.example/early.png']}},true)).not.toHaveProperty('image_urls');
  });
  it('never sends a Bearer JSON credential if the signing host is missing',async()=>{
    const f=fixture(),fetchImpl=vi.fn<typeof fetch>();const runner=createVideoStudioJobRunner({fetchImpl,resolveSecret:async()=>'secret',saveJob:async()=>{}});
    expect(await runner.submit(f.project,f.node,f.provider)).toMatchObject({status:'failed',error:{code:'signing_unavailable'}});expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('does not resubmit after an ambiguous submission response',async()=>{
    const f=fixture(),fetchImpl=vi.fn<typeof fetch>().mockResolvedValue(Response.json({}, {status:503}));
    const runner=createVideoStudioJobRunner({fetchImpl,resolveSecret:async()=>'secret',saveJob:async()=>{},signRequest:async input=>input.headers});
    const job=await runner.submit(f.project,f.node,f.provider);expect(job.pauseReason).toBe('submission_outcome_unknown');await runner.resume(job,f.project,f.node,f.provider);expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

it('keeps one supported ten-second Jimeng clip intact and accepts both old and unified video bindings',()=>{
  const {node,project}=fixture('video');
  node.params.duration=10;
  for(const manifest of ['volcengine-jimeng-video','volcengine-jimeng']){
    const durations=videoSubmissionDurations(manifest,node.providerBinding!.modelId!,true);
    expect(durations).toEqual([5,10]);
    expect(directVideoShots(project,node,durations,()=> 'unused')).toBeUndefined();
  }
  expect(videoSubmissionDurations('volcengine-jimeng','jimeng_t2i_v40',false)).toEqual([]);
});
it('ignores mismatched query results and preserves the original ID without replay',async()=>{
  const f=fixture('video'),fetchImpl=vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({code:10000,data:{task_id:'original'}}))
    .mockResolvedValueOnce(Response.json({code:10000,data:{status:'done',task_id:'other',video_url:'https://example.org/other.mp4'}}))
    .mockResolvedValueOnce(Response.json({code:10000,data:{status:'done',video_url:'https://example.org/ok.mp4'}}));
  let clock = '2026-09-08T00:00:00.000Z';
  const runner=createVideoStudioJobRunner({fetchImpl,now:()=>clock,resolveSecret:async()=>'private',saveJob:async()=>{},signRequest:async input=>input.headers});
  const created=await runner.submit(f.project,f.node,f.provider);
  const wrong=await runner.poll(created,f.provider);
  expect(wrong).toMatchObject({status:'retrying',remoteTaskId:'original',outputs:[]});
  expect(await runner.poll(wrong,f.provider)).toEqual(wrong);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  clock=wrong.nextPollAt!;
  expect(await runner.poll(wrong,f.provider)).toMatchObject({status:'succeeded',outputs:[{uri:'https://example.org/ok.mp4'}]});
  expect(fetchImpl.mock.calls.slice(1).every(([,opts])=>JSON.parse(String(opts?.body)).task_id==='original')).toBe(true);
});
it('treats missing submission receipts as ambiguous and rejects WebP before dispatch',()=>{
  expect(()=>normalizeJimengResponse({code:10000,data:{}},false)).toThrow('任务 ID');
  expect(()=>buildJimengRequest('image',{...variables,inputs:{reference:[{kind:'image',uri:'data:image/webp;base64,YWJj'}]}})).toThrow('JPEG');
});
it('keeps only the numeric business error for signed HTTP failures',async()=>{
  const f=fixture(),fetchImpl=vi.fn<typeof fetch>().mockResolvedValue(Response.json({code:50400,message:'unit-ak Credential=private'},{status:403}));
  const runner=createVideoStudioJobRunner({fetchImpl,resolveSecret:async()=>'private',saveJob:async()=>{},signRequest:async x=>x.headers});
  const result=await runner.submit(f.project,f.node,f.provider);
  expect(result.error?.message).toContain('50400');
  expect(JSON.stringify(result)).not.toContain('unit-ak');
});
