import {it,expect,vi} from 'vitest';
import {createHmac} from 'node:crypto';
import {createEmptyVideoProject,findMediaProviderTemplate,LIBLIB_IMAGES,LIBLIB_VIDEOS,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {createMemorySecretStore} from '../videoStudioSecrets';
import {createVideoStudioService,createMemoryVideoStudioProviderStore} from '../videoStudioService';
import {createVideoStudioExecutionService,createMemoryVideoStudioJobStore} from '../videoStudioExecutionService';

async function setup(){
  const providerStore=createMemoryVideoStudioProviderStore(),secrets=createMemorySecretStore(),fetchImpl=vi.fn<typeof fetch>();
  const deps={providerStore,secrets,fetchImpl,jobs:createMemoryVideoStudioJobStore(),outputDirectory:'unused'};
  const service=createVideoStudioService(deps),template=findMediaProviderTemplate('liblibai')!;
  const input={id:'lib',templateId:template.id,baseUrl:template.baseUrl,manifest:template.createManifest(),name:template.label,
    discoveryMode:template.defaultDiscoveryMode,accessKeyId:'test-access',secretAccessKey:'test-signing'};
  const saved=await service.saveProviderConnection(input);
  const makeNode=async(modelId:string)=>{
    const capabilityId=Object.hasOwn(LIBLIB_IMAGES,modelId)?'image.generate':'video.generate';
    await service.setModelCapabilityStatus(input.id,modelId,capabilityId,'confirmed');
    const node:StudioNode={id:'n',title:'test',capabilityId,capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{prompt:'A robot'},
      providerBinding:{modelId,connectionId:'lib',operationId:capabilityId},status:'draft',approval:'approved',outputAssetIds:[]};
    const project=createEmptyVideoProject({id:'p',createdAt:new Date().toISOString(),title:'test',prompt:'test',initialRevisionId:'r'});
    project.graph.nodes.push(node);
    return {node,project};
  };
  return {deps,input,saved,service,makeNode,execute:()=>createVideoStudioExecutionService(deps)};
}
it('keeps credentials private, restricts hosts, and never discovers with a bearer token',async()=>{
  const {service,input,saved,deps}=await setup();
  expect(saved.credentialType).toBe('access-key');
  await expect(service.discoverModels('lib')).rejects.toThrow(/手动/);
  const catalog=await service.listModels('lib');
  expect(catalog).toHaveLength(Object.keys(LIBLIB_IMAGES).length+Object.keys(LIBLIB_VIDEOS).length);
  expect(catalog.every(m=>m.capabilities.length===1&&!m.capabilities[0].verified)).toBe(true);
  expect(deps.fetchImpl).not.toHaveBeenCalled();
  expect(JSON.stringify([saved,await deps.providerStore.load()])).not.toMatch(/test-access|test-signing/);
  const {accessKeyId,secretAccessKey,...rest}=input;
  await service.saveProviderConnection(rest);
  await expect(service.saveProviderConnection({...rest,accessKeyId})).rejects.toThrow();
  await expect(service.saveProviderConnection({...rest,id:'other',baseUrl:'https://test.example'})).rejects.toThrow();
  await expect(service.saveProviderConnection({...rest,apiKey:'bad'})).rejects.toThrow();
  await expect(service.saveProviderConnection({...rest,manifest:{...input.manifest,operations:{}}})).rejects.toThrow();
});
it.each([['liblib-dream45','seedreamV4'],['liblib-star3','webui/text2img/ultra'],['liblib-kling-video-o1','video/kling/omni-video']])('signs %s, restores and polls only its original task',async(id,path)=>{
  const {deps,makeNode,execute,input}=await setup();
  const {project,node}=await makeNode(id);
  const video=node.capabilityId==='video.generate';
  const url='https://cdn.example/ok.'+(video?'mp4':'jpg');
  deps.fetchImpl.mockResolvedValueOnce(Response.json({code:0,data:{generateUuid:'task-a'}}))
    .mockResolvedValueOnce(Response.json({code:0,data:{generateUuid:'task-a',generateStatus:4,percentCompleted:video?"80%":.8}}))
    .mockResolvedValueOnce(Response.json({code:0,data:{generateUuid:'task-a',generateStatus:5,
      ...(video?{videos:[{auditStatus:3,videoUrl:url}]}:{images:[{auditStatus:3,imageUrl:url}]})}}));
  const job=await execute().submitNode(project,node.id);
  expect(job).toMatchObject({status:'queued',remoteTaskId:'task-a'});
  expect(await execute().pollJob(job.id)).toMatchObject({status:'running',progress:.8});
  expect(await execute().pollJob(job.id)).toMatchObject({status:'succeeded',outputs:[{uri:url}]});
  const nonces=new Set();
  for(const [i,[address,init]] of deps.fetchImpl.mock.calls.entries()){
    const u=new URL(String(address)),q=u.searchParams;
    expect(u.origin).toBe(input.baseUrl);
    expect(u.pathname).toBe('/api/generate/'+(i===0?path:id==='liblib-star3'?'webui/status':'status'));
    if(i>0)expect(JSON.parse(String(init?.body))).toEqual({generateUuid:'task-a'});
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    const nonce=q.get('SignatureNonce');nonces.add(nonce);
    expect(q.get('AccessKey')).toBe(input.accessKeyId);
    expect(q.get('Signature')).toBe(createHmac('sha1',input.secretAccessKey).update([u.pathname,q.get('Timestamp'),nonce].join('&')).digest('base64url'));
  }
  expect(nonces.size).toBe(3);
  expect(JSON.stringify(await deps.jobs.list!())).not.toMatch(/test-access|test-signing|SignatureNonce/);
});
it('redacts signed error details and pauses an ambiguous submit without replaying it',async()=>{
  for(const status of [403,504]){
    const {deps,execute,makeNode}=await setup();
    const {node,project}=await makeNode('liblib-img1');
    deps.fetchImpl.mockImplementation(async url=>Response.json({message:String(url)},{status}));
    const job=await execute().submitNode(project,node.id);
    expect(job.status).toBe(status===403?'failed':'paused');
    expect(JSON.stringify(job)).not.toMatch(/test-access|SignatureNonce/);
    expect(deps.fetchImpl).toHaveBeenCalledOnce();
  }
});

it('spaces simultaneous creates for the same key and does not queue individual status requests',async()=>{
  const {deps,makeNode,execute}=await setup();
  const {node,project}=await makeNode('liblib-dream45');
  project.graph.nodes.push({...node,id:'another'});
  const stamps:number[]=[];
  deps.fetchImpl.mockImplementation(async url=>{
    const u=new URL(String(url));
    stamps.push(Number(u.searchParams.get('Timestamp')));
    return Response.json({code:0,data:{generateUuid:'job-'+stamps.length}});
  });
  const host=execute();
  await Promise.all(project.graph.nodes.map(n=>host.submitNode(project,n.id)));
  expect(stamps).toHaveLength(2);
  expect(stamps[1]-stamps[0]).toBeGreaterThanOrEqual(1000);
});

it('blocks an entire tail-chained batch without public delivery before billing the first shot',async()=>{
  const {deps,execute,makeNode}=await setup();
  const {project,node}=await makeNode('liblib-kling-video-o1');
  const {storyboardVideo,applyProjectPatch,createVideoStudioCapabilityRegistry,planCanvasWorkflow}=await import('@jarvis/runtime/videoStudio/browser');
  project.graph.nodes=[{...node,id:'board',capabilityId:'storyboard.plan',providerBinding:undefined,params:{prompt:'第一镜\n第二镜'}}];
  let serial=0;
  const result=storyboardVideo(project,'board',{manifestId:'liblibai',binding:{connectionId:'lib',modelId:'liblib-kling-video-o1',operationId:'video.generate'}},prefix=>prefix+(++serial));
  const staged=applyProjectPatch(project,{baseRevision:'r',operations:result.operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'r2',now:project.createdAt}).project;
  const plan=planCanvasWorkflow(staged,'board');
  expect(plan.executeNodeIds).toHaveLength(2);
  await expect(execute().startWorkflow({project:staged,storyboardId:'board',approvedNodeIds:plan.executeNodeIds})).rejects.toThrow('公网签名地址');
  expect(deps.fetchImpl).not.toHaveBeenCalled();
});
