import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMediaStorageService } from '../media/mediaStorageService';
import { createMemorySecretStore } from '../videoStudioSecrets';
import { createEmptyVideoProject, createSeedanceProviderManifest, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { createMemoryVideoStudioProviderStore } from '../videoStudioService';
import { createMemoryVideoStudioJobStore, createVideoStudioExecutionService } from '../videoStudioExecutionService';
let directory: string;
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), 'jarvis-media-storage-')); });
afterEach(async () => { await rm(directory, { recursive:true, force:true }); });
const bytes = Buffer.concat([Buffer.from([0,0,0,32]),Buffer.from('ftypisom'),Buffer.alloc(64)]);
const input = { projectId:'project', assetId:'video', name:'建模跟拍', sourceUri:'blob:local-video', base64:bytes.toString('base64'), approved:true as const };
function fixture() {
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('',{status:200}));
  const secrets = createMemorySecretStore();
  const service = createMediaStorageService({ directory, outputDirectory:path.join(directory,'outputs'), publicBaseUrl:'https://media.example.com' });
  return { service, fetchImpl, secrets };
}
describe('shared reference media storage', () => {
  it('persists a local MP4 without public configuration and checks reachability only for remote generation',async()=>{
    const options={directory,outputDirectory:path.join(directory,'outputs')};
    const saved=await createMediaStorageService(options).upload(input);
    expect(saved.mode).toBe('local');
    expect(saved).not.toHaveProperty('referenceUri');
    expect(await readFile(path.join(options.outputDirectory,...saved.localUri.split('/').slice(-3)))).toEqual(bytes);
    const service=createMediaStorageService(options);
    const variables={projectId:'project',inputs:{video:[{id:'video',kind:'video',uri:input.sourceUri,checksum:saved.checksum}]}};
    await expect(service.prepareVideoInputs(variables)).rejects.toThrow('未提交生成');
    expect(await service.prepareVideoInputs({...variables,params:{reference_video_url:'asset://existing'}})).toMatchObject(variables);
  });
  it('still validates consent, optional revision and MP4 bytes', async () => {
    const f=fixture();
    const status=await f.service.getStatus();
    await expect(f.service.upload({...input,configRevision:status.revision,base64:Buffer.alloc(100).toString('base64')})).rejects.toThrow('MP4');
    await expect(f.service.upload({...input,configRevision:'stale'})).rejects.toThrow('已变化');
    await expect(f.service.upload({...input,configRevision:status.revision,approved:false} as never)).rejects.toThrow();
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('submits a real Seedance request using the uploaded reference without persisting the signed URL in the project', async () => {
    const f=fixture(), status=await f.service.getStatus();
    const uploaded=await f.service.upload({...input,configRevision:status.revision});
    const manifest=createSeedanceProviderManifest();
    const project=createEmptyVideoProject({id:'project',title:'test',prompt:'跟拍',createdAt:'2026-11-16T00:00:00Z',initialRevisionId:'r'});
    const node:StudioNode={id:'generate',title:'video',capabilityId:'video.generate',capabilityVersion:'1',position:{x:0,y:0},params:{prompt:'跟随移动主体',image_mode:'reference_image'},inputs:{video:[{kind:'asset',assetId:'video'}]},approval:'approved',status:'draft',outputAssetIds:[],providerBinding:{connectionId:'seedance',modelId:'doubao-seedance-2-0',operationId:'video.generate'}};
    project.graph.nodes.push(node);project.assetIndex.video={id:'video',kind:'video',name:'model',uri:input.sourceUri,mimeType:'video/mp4',checksum:uploaded.checksum,createdAt:project.createdAt,provenance:{source:'generated',parentAssetIds:[]}};
    const providerStore=createMemoryVideoStudioProviderStore({version:1,connections:[{schemaVersion:'jarvis.provider-profile.v2',id:'seedance',name:'Seedance',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',manifestId:manifest.id,approvedOrigins:['https://ark.cn-beijing.volces.com'],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},discoveryMode:'manual',credentials:[{alias:'primary',secretRef:await f.secrets.set('test-video-key'),enabled:true,health:{status:'unknown',failureCount:0}}]}],manifests:[manifest],models:[{connectionId:'seedance',remoteId:'doubao-seedance-2-0',displayName:'test',rawMetadata:{},discoveredAt:project.createdAt,capabilities:[{id:'video.generate',verified:true,source:'manual',operationId:'video.generate'}]}]});
    const fetchImpl=vi.fn<typeof fetch>().mockResolvedValue(Response.json({id:'task-test'}));
    const execution=createVideoStudioExecutionService({providerStore,secrets:f.secrets,fetchImpl,jobs:createMemoryVideoStudioJobStore(),outputDirectory:directory,prepareVideoReferences:f.service.prepareVideoInputs,nodeAgentExecutor:(_p,_n,execute)=>execute()});
    const original=JSON.stringify(project);
    const job=await execution.submitNode(project,node.id);expect(job.remoteTaskId).toBe('task-test');
    const body=JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(body.content).toContainEqual(expect.objectContaining({type:'video_url',role:'reference_video',video_url:{url:expect.stringContaining('media.example.com/')}}));
    expect(JSON.stringify(project)).toBe(original);expect(JSON.stringify(job)).not.toContain('signature=');
    const missing=structuredClone(project);missing.assetIndex.video.uri='blob:replaced';
    await expect(execution.submitNode(missing,node.id)).rejects.toThrow();expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
