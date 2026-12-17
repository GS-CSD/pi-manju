import {afterEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createEmptyVideoProject,createJimengProviderManifest,findMediaProviderTemplate,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {createMemoryVideoStudioProviderStore,createVideoStudioService} from '../videoStudioService';
import {createMemorySecretStore} from '../videoStudioSecrets';
import {createVideoStudioExecutionService,createMemoryVideoStudioJobStore} from '../videoStudioExecutionService';
import {createJimengSigner} from '../jimengSigning';
const directories:string[]=[];
afterEach(async()=>{await Promise.all(directories.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
async function fixture(){
  const directory=await mkdtemp(path.join(os.tmpdir(),'jarvis-jimeng-'));directories.push(directory);
  const providerStore=createMemoryVideoStudioProviderStore(),secrets=createMemorySecretStore(),fetchImpl=vi.fn<typeof fetch>();
  const service=createVideoStudioService({providerStore,secrets,fetchImpl});
  const input={id:'jimeng',name:'即梦图片',baseUrl:'https://visual.volcengineapi.com',manifest:createJimengProviderManifest('image'),discoveryMode:'manual' as const,manualModelIds:['jimeng_t2i_v40'],accessKeyId:'unit-ak',secretAccessKey:'unit-secret'};
  return{directory,providerStore,secrets,fetchImpl,service,input};
}
describe('official Jimeng host integration',()=>{
  it('stores an AK/SK pair privately, preserves blank updates and rolls back rejected changes',async()=>{
    const f=await fixture(),saved=await f.service.saveProviderConnection(f.input);
    expect(saved.credentialType).toBe('access-key');expect(JSON.stringify(saved)).not.toContain('unit-ak');expect(JSON.stringify(saved)).not.toContain('unit-secret');expect(f.fetchImpl).not.toHaveBeenCalled();
    const reference=(await f.providerStore.load()).connections[0].credentials[0].secretRef;
    expect(JSON.parse((await f.secrets.get(reference))!)).toEqual({accessKeyId:'unit-ak',secretKey:'unit-secret'});
    const {accessKeyId:_,secretAccessKey:__,...same}=f.input;await f.service.saveProviderConnection(same);
    expect(JSON.parse((await f.secrets.get(reference))!)).toMatchObject({secretKey:'unit-secret'});
    await expect(f.service.saveProviderConnection({...same,accessKeyId:'partial'})).rejects.toThrow('同时填写');
    await expect(f.service.saveProviderConnection({...same,apiKey:'incorrect-bearer-key'})).rejects.toThrow('AK/SK');
    await expect(f.service.saveProviderConnection({...f.input,baseUrl:'https://other.example'})).rejects.toThrow('独立连接');
    expect((await f.service.listProviderConnections())[0].credentialType).toBe('access-key');
  });
  it('signs actual image creation and polling while persisting no credentials or signed headers',async()=>{
    const f=await fixture();await f.service.saveProviderConnection(f.input);await f.service.setModelCapabilityStatus('jimeng','jimeng_t2i_v40','image.generate','confirmed');
    f.fetchImpl.mockResolvedValueOnce(Response.json({code:10000,data:{task_id:'task-host'}})).mockResolvedValueOnce(Response.json({code:10000,data:{status:'done',image_urls:['https://cdn.example/result.png']}}));
    const project=createEmptyVideoProject({id:'p',title:'p',prompt:'p',createdAt:'2026-11-16T00:00:00Z',initialRevisionId:'r'});
    const node:StudioNode={id:'image',title:'image',capabilityId:'image.generate',capabilityVersion:'1',params:{prompt:'纸船'},inputs:{},position:{x:0,y:0},approval:'approved',status:'draft',outputAssetIds:[],providerBinding:{connectionId:'jimeng',modelId:'jimeng_t2i_v40',operationId:'image.generate'}};project.graph.nodes.push(node);
    const execution=createVideoStudioExecutionService({providerStore:f.providerStore,secrets:f.secrets,fetchImpl:f.fetchImpl,jobs:createMemoryVideoStudioJobStore(),outputDirectory:f.directory,nodeAgentExecutor:(_p,_n,execute)=>execute()});
    let job=await execution.submitNode(project,node.id);job=await execution.pollJob(job.id);expect(job.status).toBe('succeeded');
    for(const [,init] of f.fetchImpl.mock.calls){const headers=new Headers(init?.headers);expect(headers.get('Authorization')).toMatch(/^HMAC-SHA256 Credential=unit-ak\/\d{8}\/cn-north-1\/cv\/request/);expect(headers.get('X-Date')).toBeTruthy();expect(headers.get('X-Content-Sha256')).toMatch(/^[a-f0-9]{64}$/);expect(headers.get('Authorization')).not.toContain('unit-secret');}
    expect(JSON.stringify(job)).not.toContain('unit-secret');expect(JSON.stringify(job)).not.toContain('Credential=');expect(f.fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('does not sign a request to another hostname or an invalid credential',async()=>{
    const f=await fixture(),manifest=createJimengProviderManifest('image'),secretRef=await f.secrets.set('broken-key');
    const signer=createJimengSigner(f.secrets),operation=manifest.operations['image.generate'];
    const connection={schemaVersion:'jarvis.provider-connection.v1' as const,id:'p',name:'p',baseUrl:'https://visual.volcengineapi.com',manifestId:manifest.id,approvedOrigins:['https://visual.volcengineapi.com'],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},discoveryMode:'manual' as const,secretRef};
    const input={connection,operation,headers:new Headers(),body:'{}',signal:new AbortController().signal,url:new URL('https://other.example/?Action=CVSync2AsyncSubmitTask&Version=2022-08-31')};
    await expect(signer(input)).rejects.toThrow('官方视觉');
    input.url=new URL('https://visual.volcengineapi.com/?Action=CVSync2AsyncSubmitTask&Version=2022-08-31');await expect(signer(input)).rejects.toThrow('AK/SK');expect(f.fetchImpl).not.toHaveBeenCalled();
  });
});

it('uses one Jimeng account for image and video jobs with independent permissions and signed recovery',async()=>{
  const f=await fixture(), preset=findMediaProviderTemplate('jimeng')!;
  const saved=await f.service.saveProviderConnection({
    id:'shared',name:preset.label,templateId:preset.id,baseUrl:preset.baseUrl,manifest:preset.createManifest(),
    discoveryMode:preset.defaultDiscoveryMode,accessKeyId:'unit-ak',secretAccessKey:'unit-secret'
  });
  expect(saved.credentials).toHaveLength(1);
  expect(saved.credentialType).toBe('access-key');
  const models=await f.service.listModels(saved.id);
  expect(models.map(m=>m.capabilities.map(c=>c.operationId))).toEqual([['image.generate'],['image.generate'],['video.generate']]);
  expect(models.every(m=>!m.capabilities[0].verified)).toBe(true);
  const deps={providerStore:f.providerStore,secrets:f.secrets,fetchImpl:f.fetchImpl,jobs:createMemoryVideoStudioJobStore(),outputDirectory:f.directory};
  const execute=()=>createVideoStudioExecutionService({...deps,nodeAgentExecutor:(_p,_id,run)=>run()});
  for(const model of models){
    const capabilityId=model.capabilities[0].id as 'image.generate'|'video.generate';
    const video=capabilityId==='video.generate',modelId=model.remoteId,task_id='task-'+modelId;
    await f.service.setModelCapabilityStatus(saved.id,modelId,capabilityId,'confirmed');
    const project=createEmptyVideoProject({id:'p',title:'p',prompt:'p',createdAt:'2026-12-15T00:00:00Z',initialRevisionId:'r'});
    const node:StudioNode={id:modelId,title:'test',capabilityId,capabilityVersion:'1',params:{prompt:'一只纸船',...(video?{duration:10}:{size:'2K'})},inputs:{},
      position:{x:0,y:0},approval:'approved',status:'draft',outputAssetIds:[],providerBinding:{connectionId:saved.id,modelId,operationId:capabilityId}};
    project.graph.nodes.push(node);
    const uri='https://cdn.example.com/output.'+(video?'mp4':'png');
    f.fetchImpl.mockResolvedValueOnce(Response.json({code:10000,data:{task_id}}))
      .mockResolvedValueOnce(Response.json({code:10000,data:{task_id,status:'done',...(video?{video_url:uri}:{image_urls:[uri]})}}));
    const receipt=await execute().submitNode(project,node.id);
    expect(receipt.remoteTaskId).toEqual(task_id);
    const job=await execute().pollJob(receipt.id);
    expect(job.status).toBe('succeeded');
    expect(job.outputs[0].uri).toEqual(uri);
    expect(f.fetchImpl).toHaveBeenCalledTimes(2);
    const requests=f.fetchImpl.mock.calls.map(([url,init])=>{
      expect(new Headers(init?.headers).get('Authorization')).toMatch(/^HMAC-SHA256 Credential=unit-ak\//);
      return {action:new URL(String(url)).searchParams.get('Action'),body:JSON.parse(String(init?.body))};
    });
    expect(requests[0]).toMatchObject({action:'CVSync2AsyncSubmitTask',body:{req_key:modelId,...(video?{frames:241}:{force_single:true})}});
    expect(requests[1]).toMatchObject({action:'CVSync2AsyncGetResult',body:{req_key:modelId,task_id}});
    expect(JSON.stringify([saved,job,await f.providerStore.load()])).not.toMatch(/unit-ak|unit-secret|HMAC-SHA256/);
    f.fetchImpl.mockClear();
  }
});
