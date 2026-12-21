// @vitest-environment node
import {afterEach,expect,it,vi} from 'vitest';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createVideoStudioCapabilityRegistry,createEmptyVideoProject,applyProjectPatch,storyboardOperations,
  formatShotTable,planCanvasWorkflow,resolveCanvasAgentInputs,modelFrameParams,storyboardVideo,
  type StudioAsset,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';
import {acceptsShotFrame,shotVideoAdapter,MEDIA_PROVIDER_PRESETS,readTimedShot} from '@jarvis/runtime/videoStudio/browser';
import {createMediaStorageService} from '../media/mediaStorageService';
import {frameForRow,indexStoryboardFrames} from '../renderer/videoStudio/canvas/storyboardFrames';
import {createCanvasWorkflowService} from '../canvas/workflow/canvasWorkflowService';
import {extractShotTail} from '../media/shotTail';

const now='2026-12-17T00:00:00Z';
const dirs:string[]=[];
afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
const table={shared:'机甲',rows:[{duration:6,description:'半跪',motion:'起身',source:''},{duration:3,description:'直立',motion:'挥手',source:''}]};
function fixture(direct=false,upload=false,preset='jimeng',modelId='jimeng_ti2v_v30_pro',firstUpload=false){
  const manifest=MEDIA_PROVIDER_PRESETS.find(p=>p.id===preset)!.createManifest();
  const adapter=shotVideoAdapter(manifest.id,modelId)!;
  const p=createEmptyVideoProject({id:'scene',title:'test',prompt:'不要送出完整剧本',createdAt:now,initialRevisionId:'rev'});
  const board:StudioNode={id:'board',title:'board',capabilityId:'storyboard.plan',capabilityVersion:'1',params:{prompt:formatShotTable(table)},inputs:{},position:{x:0,y:0},status:'draft',approval:'required',outputAssetIds:[]};
  p.graph.nodes.push(board);
  if(upload||firstUpload){
    p.assetIndex.upload={id:'upload',kind:'image',name:'upload',uri:'https://example.com/mine.png',createdAt:now,provenance:{source:'upload',parentAssetIds:[]}};
    const seq=firstUpload?1:2;
    board.params=modelFrameParams(board,table.rows[seq-1],seq,table.shared,'upload');
  }
  let serial=0;
  const id=(prefix:string)=>prefix+'_'+ ++serial;
  const video={connectionId:'j',modelId,operationId:Object.values(manifest.operations).find(op=>op.requestAdapter===(adapter??'wan27-t2v'))!.id};
  const image={connectionId:'j',modelId:'jimeng_seedream46_cvtob',operationId:'image.generate'};
  const {operations}=direct?storyboardVideo(p,board.id,{binding:video,manifestId:manifest.id},id)
    :storyboardOperations(p,board.id,{video,image,adapter},id);
  return applyProjectPatch(p,{baseRevision:'rev',operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'r2',now}).project;
}
function simulate(p:VideoProject,fail=false){
  const sent:string[]=[];
  const frames:string[]=[];
  const order:string[]=[];
  const service=createCanvasWorkflowService({
    validateNode:async()=>{},scheduling:{maxPerWorkflow:4,maxPerConnection:4},
    async extractTail(_projectId,asset,signal){
      signal.throwIfAborted();
      frames.push(asset.id);
      if(fail)throw Error('bad video');
      return {id:'tail_'+asset.id,uri:'https://cdn.example/last.jpg',kind:'image',name:'tail',createdAt:now,
        provenance:{source:'derived',parentAssetIds:[asset.id],nodeId:asset.provenance.nodeId,params:{selection:'decoded_last_frame',frameIndex:72,decodedFrameCount:73,sampledAtSeconds:3,sourceChecksum:'a'.repeat(64)}}};
    },
    execution:{pollJob:vi.fn(),resumeNode:vi.fn(),submitNode:async (project,id)=>{
      const n=project.graph.nodes.find(item=>item.id===id)!;
      const inputs=resolveCanvasAgentInputs(project,n.id);
      const frame=(inputs.image?.[0] as {id?:string}|undefined)?.id;
      order.push(n.capabilityId);
      if(n.capabilityId==='video.generate')sent.push(frame??'none');
      return {id:'job_'+order.length,projectId:project.id,nodeId:id,status:'succeeded',previousFrameId:frame,
        outputs:[{uri:'https://cdn.example/'+id}],updatedAt:now} as VideoStudioJob;
    }}
  });
  const plan=planCanvasWorkflow(p,'board');expect(plan.blockers).toEqual([]);
  const run=async()=>{
    const r=await service.startWorkflow({project:p,storyboardId:'board',approvedNodeIds:plan.executeNodeIds});
    await vi.waitFor(async()=>expect((await service.getWorkflow(r.id))?.status).toBe(fail?'failed':'succeeded'));
    return (await service.getWorkflow(r.id))!;
  };
  return {plan,order,frames,sent,run};
}
it('chains each untrimmed source without passing a planned duration even with four workers, then reuses the complete run',async()=>{
  const s=simulate(fixture());
  const done=await s.run();
  expect(s.order).toEqual(['image.generate','video.generate','video.generate','video.generate']);
  expect(s.frames).toEqual(['job_2_output_1','job_3_output_1']);
  expect(s.sent).toEqual(['job_1_output_1','tail_job_2_output_1','tail_job_3_output_1']);
  expect(done.project.assetIndex.job_4_output_1.provenance.parentAssetIds).toEqual(['tail_job_3_output_1']);
  expect(planCanvasWorkflow(done.project,'board')).toMatchObject({executeNodeIds:[],blockers:[]});
});
it('chains a direct board without adding any image-model request',async()=>{
  const s=simulate(fixture(true));await s.run();
  expect(s.sent).toEqual(['none','tail_job_1_output_1','tail_job_2_output_1']);
});
it('keeps an uploaded shot start ahead of the prior tail',async()=>{
  const s=simulate(fixture(false,true));await s.run();
  expect(s.sent).toEqual(['job_1_output_1','tail_job_2_output_1','upload']);
  expect(s.frames).toHaveLength(1);
});
it('halts on decoder failure instead of dispatching old frame data',async()=>{
  const s=simulate(fixture(),true);const done=await s.run();
  expect(s.order).toEqual(['image.generate','video.generate']);
  expect(done.error).toContain('尾帧');
});
it('extracts only the last decoded frame even when the planned cut is earlier and rejects cross-project or changed media',async()=>{
  const d=await mkdtemp(path.join(tmpdir(),'shot-end-'));dirs.push(d);
  const ffmpeg=process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE||createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
  const input=path.join(d,'source.mp4');
  execFileSync(ffmpeg,['-loglevel','error','-f','lavfi','-i','color=red:size=96x64:rate=24:duration=1','-vf','drawbox=color=blue:t=fill:enable=eq(n\\,23)','-c:v','libx264','-threads','1',input]);
  const bytes=await readFile(input);
  const hash=createHash('sha256').update(bytes).digest('hex');
  const dir=path.join(d,'p','playback');await mkdir(dir,{recursive:true});
  await writeFile(path.join(dir,hash+'.mp4'),bytes);
  const asset:StudioAsset={id:'v',name:'video',kind:'video',uri:'/api/jarvis/studio-media/p/playback/'+hash+'.mp4',createdAt:now,provenance:{source:'generated',parentAssetIds:[],nodeId:'prior'}};
  const signal=new AbortController().signal;
  const frame=await extractShotTail(d,'p',asset,signal);
  expect(frame.provenance.params).toMatchObject({selection:'decoded_last_frame',frameIndex:23,decodedFrameCount:24,sourceChecksum:hash});
  expect(frame.provenance.params?.sampledAtSeconds).toBeCloseTo(23/24,4);
  const pixel=execFileSync(ffmpeg,['-loglevel','error','-i',path.join(d,'p','shot_tails',frame.checksum+'.jpg'),'-vf','scale=1:1','-f','rawvideo','-pix_fmt','rgb24','pipe:1']);
  expect(pixel[2]).toBeGreaterThan(200);expect(pixel[0]).toBeLessThan(35);
  await expect(extractShotTail(d,'other',asset,signal)).rejects.toThrow('本项目');
  await writeFile(path.join(dir,hash+'.mp4'),Buffer.alloc(127));
  await expect(extractShotTail(d,'p',asset,signal)).rejects.toThrow('变化');
},20000);

it('preserves the first image for a separate Kling appearance reference and uses only the tail for Jimeng',async()=>{
  const {createKlingManifest,createJimengManifest,KLING_BASE_URL,JIMENG_BASE_URL}=await import('@jarvis/runtime/videoStudio/browser');
  const {createVideoStudioJobRunner}=await import('@jarvis/runtime/videoStudio/jobs');
  const done=await simulate(fixture()).run();
  for (const kling of [true,false]){
    const p=structuredClone(done.project),n=p.graph.nodes.find(v=>v.params.tailFrameId==='tail_job_3_output_1')!;
    const modelId=kling?'kling-4.0':'jimeng_ti2v_v30_pro';
    n.providerBinding={connectionId:'j',operationId:'video.generate',modelId};
    const url=kling?KLING_BASE_URL:JIMENG_BASE_URL;
    const manifest=kling?createKlingManifest():createJimengManifest();
    const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(kling?{code:0,data:{id:'job',status:'submitted'}}:{code:10000,data:{task_id:'job'}}));
    const runner=createVideoStudioJobRunner({fetchImpl,saveJob:async()=>{},resolveSecret:async()=>'unit',signRequest:async input=>input.headers});
    const j=await runner.submit(p,n,{connection:{schemaVersion:'jarvis.provider-connection.v1',id:'j',name:'test',manifestId:manifest.id,baseUrl:url,
      approvedOrigins:[url],fixedHeaders:{},fixedQuery:{},allowPrivateNetwork:false,discoveryMode:'manual',secretRef:'secret:test'},
      manifest,model:{connectionId:'j',remoteId:modelId,displayName:modelId,discoveredAt:now,rawMetadata:{},capabilities:[{id:'video.generate',operationId:'video.generate',source:'manual',verified:true}]}});
    const body=JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(j.previousFrameId).toBe('tail_job_3_output_1');
    if(kling){
      expect(body.contents[1]).toMatchObject({type:'first_frame',url:'https://cdn.example/last.jpg'});
      expect(body.contents[2]).toMatchObject({type:'refer_image',url:p.assetIndex.job_1_output_1.uri});
      expect(j.identityFrameId).toBe('job_1_output_1');
    }else{
      expect(body.image_urls).toEqual(['https://cdn.example/last.jpg']);
      expect(body.prompt).toContain('直立');expect(body.prompt).toContain('挥手');
      expect(j.identityFrameId).toBeUndefined();
    }
  }
});
it('invalidates subsequent clips on edits and rejects a replaced upstream output',async()=>{
  const {invalidateNodePath}=await import('@jarvis/runtime/videoStudio/browser');
  const {project}=await simulate(fixture()).run();
  const videos=project.graph.nodes.filter(n=>n.capabilityId==='video.generate');
  const dirty=invalidateNodePath(project,[videos[0].id]);
  expect(dirty.graph.nodes.filter(n=>n.capabilityId==='video.generate').map(n=>n.status)).toEqual(['stale','stale','stale']);
  videos[0].outputAssetIds=['replaced'];
  expect(()=>resolveCanvasAgentInputs(project,videos[1].id)).toThrow('变化');
});

it('uses a single uploaded start for direct Wan and displays the actual next frame without an image node',async()=>{
  expect(()=>fixture(true,false,'wan27-t2v','wan2.7-t2v',true)).toThrow(/仅支持文生视频/);
  const s=simulate(fixture(true,false,'wan27-i2v','wan2.7-i2v',true));
  const {project}=await s.run();
  expect(s.sent).toEqual(['upload','tail_job_1_output_1','tail_job_2_output_1']);
  const rows=indexStoryboardFrames(project).get('board');
  expect(frameForRow(rows,2,table.shared,table.rows[1]).asset?.id).toBe(s.sent[2]);
  expect(rows?.get(2)?.tail).toBe(true);
});

it.each([
  ['wan27-i2v','wan2.7-i2v'],['seedance','doubao-seedance-2-0'],
  ['vidu','viduq4-preview'],['vidu','viduq3-pro'],['vidu','viduq3-turbo'],
  ['kling','kling-4.5-preview'],['kling','kling-4.0'],['kling','kling-4.0-flash'],
  ['minimax-h3','MiniMax-H3'],['minimax-h3','MiniMax-H3-Max'],['jimeng','jimeng_ti2v_v30_pro']
])('delivers the local cut JPEG as the start frame to %s %s',async(preset,modelId)=>{
  const {createVideoStudioJobRunner}=await import('@jarvis/runtime/videoStudio/jobs');
  const provider=MEDIA_PROVIDER_PRESETS.find(p=>p.id===preset)!;
  const manifest=provider.createManifest();
  const s=simulate(fixture(false,false,preset,modelId));
  const {project}=await s.run();
  expect(s.order.filter(v=>v==='image.generate')).toHaveLength(1);
  const node=project.graph.nodes.find(n=>readTimedShot(n)?.sequence===2 && n.capabilityId==='video.generate')!;
  const frame=project.assetIndex[String(node.params.tailFrameId)];
  expect(frame.id).toBe(s.sent.at(-1));
  const directory=await mkdtemp(path.join(tmpdir(),'shot-wire-'));dirs.push(directory);
  const folder=path.join(directory,'outputs',project.id,'shot_tails');
  await mkdir(folder,{recursive:true});
  const ffmpeg=process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE||createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
  const bytes=execFileSync(ffmpeg,['-loglevel','error','-f','lavfi','-i','color=blue:size=640x360','-frames:v','1',
    '-threads','1','-c:v','mjpeg','-f','image2pipe','pipe:1']);
  const jpg=bytes.toString('base64'),url='data:image/jpeg;base64,'+jpg;
  frame.checksum=createHash('sha256').update(bytes).digest('hex');
  frame.uri='/api/jarvis/studio-image/'+project.id+'/shot_tails/'+frame.checksum+'.jpg';
  await writeFile(path.join(folder,frame.checksum+'.jpg'),bytes);
  const storage=createMediaStorageService({directory:path.join(directory,'media-storage')});
  const replies:Record<string,unknown>={
    'wan27-i2v':{output:{task_id:'job',task_status:'PENDING'}},seedance:{id:'job'},
    vidu:{task_id:'job',state:'created'},kling:{code:0,data:{id:'job',status:'submitted'}},
    'minimax-h3':{task_id:'job'},jimeng:{code:10000,data:{task_id:'job'}}
  };
  const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(replies[preset]));
  const runner=createVideoStudioJobRunner({fetchImpl,saveJob:async()=>{},resolveSecret:async()=>'unit',signRequest:async input=>input.headers,
    prepareInputVariables:(vars,op)=>storage.prepareImageInputs(vars,acceptsShotFrame(op.requestAdapter))});
  const job=await runner.submit(project,node,{connection:{schemaVersion:'jarvis.provider-connection.v1',id:'j',name:'test',manifestId:manifest.id,
    baseUrl:provider.baseUrl,approvedOrigins:[new URL(provider.baseUrl).origin],fixedHeaders:{},fixedQuery:{},allowPrivateNetwork:false,discoveryMode:'manual',secretRef:'secret:test'},
    manifest,model:{connectionId:'j',remoteId:modelId,displayName:modelId,discoveredAt:now,rawMetadata:{},capabilities:[{id:'video.generate',operationId:node.providerBinding!.operationId,source:'manual',verified:true}]}});
  expect(job.previousFrameId).toBe(frame.id);
  expect(fetchImpl).toHaveBeenCalledOnce();
  const [target,init]=fetchImpl.mock.calls[0];
  const body=JSON.parse(String(init?.body));
  expect(String(init?.body)).not.toContain('studio-image');
  expect(String(init?.body)).toContain('挥手');
  if(preset==='wan27-i2v')expect(body.input.media).toEqual([{type:'first_frame',url}]);
  else if(preset==='kling'){
    expect(body.contents[1]).toMatchObject({type:'first_frame',url:jpg});
    if(modelId==='kling-4.5-preview'){
      expect(String(target)).toContain('/image-to-video/kling-4.5-preview');
      expect(body.contents).toHaveLength(2);
      expect(job.identityFrameId).toBeUndefined();
    }
  }
  else if(preset==='vidu'){
    expect(String(target)).toContain('ent/v2/img2video');
    expect(body.images).toEqual([url]);
  }else if(preset==='jimeng')expect(body.binary_data_base64).toEqual([jpg]);
  else expect(body.content.slice(1)).toEqual([{type:'image_url',image_url:{url},role:'first_frame'}]);
});

it('follows only the required video tail chain up to the selected segment',()=>{
  const p=fixture();
  const videos=p.graph.nodes.filter(n=>n.capabilityId==='video.generate');
  const first=p.graph.nodes.find(n=>n.capabilityId==='image.generate')!;
  expect(planCanvasWorkflow(p,undefined,undefined,videos[1].id)).toEqual({
    executeNodeIds:[first.id,videos[0].id,videos[1].id],reusedNodeIds:[],blockers:[]
  });
  const uploaded=fixture(false,true);
  const target=uploaded.graph.nodes.filter(n=>n.capabilityId==='video.generate').at(-1)!;
  expect(planCanvasWorkflow(uploaded,undefined,undefined,target.id)).toEqual({executeNodeIds:[target.id],reusedNodeIds:[],blockers:[]});
});

it('refuses a missing, substituted, or reference-only frame in the final video request',async()=>{
  const {verifyTailInput}=await import('@jarvis/runtime/videoStudio/jobs');
  const {project}=await simulate(fixture()).run();
  const node=project.graph.nodes.find(n=>n.params.tailFrameId)!;
  const asset=project.assetIndex[String(node.params.tailFrameId)];
  const frame={id:asset.id,uri:asset.uri,kind:'image'};
  const vars={inputs:{image:[frame]},params:{}};
  const body={contents:[{type:'first_frame',url:frame.uri}]};
  expect(()=>verifyTailInput(project,node,vars,{},false)).toThrow(/首帧/);
  expect(()=>verifyTailInput(project,node,vars,{contents:[{type:'refer_image',url:frame.uri}]},false)).toThrow(/首帧/);
  expect(()=>verifyTailInput(project,node,{...vars,inputs:{image:[{...frame,id:'wrong'}]}},body,false)).toThrow(/首帧/);
  expect(()=>verifyTailInput(project,node,vars,body,false)).not.toThrow();
});

it('keeps historical cut images readable but refuses to send them as a new EOF reference',async()=>{
  const {project}=await simulate(fixture()).run();
  const node=project.graph.nodes.find(n=>n.params.tailFrameId)!;
  const ref=project.assetIndex[String(node.params.tailFrameId)];
  const parent=project.assetIndex[ref.provenance.parentAssetIds[0]];
  const metadata=structuredClone(ref.provenance.params!);
  ref.provenance.params={outSeconds:5,sampledAtSeconds:4.95833};
  expect(planCanvasWorkflow(project,'board')).toMatchObject({executeNodeIds:[],blockers:[]});
  expect(()=>resolveCanvasAgentInputs(project,node.id)).toThrow(/旧首帧/);
  ref.provenance.params={...metadata,frameIndex:71};
  expect(()=>resolveCanvasAgentInputs(project,node.id)).toThrow();
  ref.provenance.params=metadata;
  parent.checksum='b'.repeat(64);
  expect(()=>resolveCanvasAgentInputs(project,node.id)).toThrow();
});

it('decodes a free on-demand preview from a saved node, deduplicates reads and rejects replaced assets',async()=>{
  const {createVideoTailPreview}=await import('../media/videoTailPreview');
  const {writePlayback}=await import('../media/playbackStore');
  const dir=await mkdtemp(path.join(tmpdir(),'tail-preview-'));dirs.push(dir);
  const bin=process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE||createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
  const input=path.join(dir,'test.mp4');
  execFileSync(bin,['-loglevel','error','-f','lavfi','-i','testsrc2=size=96x64:rate=24:duration=1','-c:v','libx264','-threads','1',input]);
  const bytes=await readFile(input);
  const project=fixture();
  const node=project.graph.nodes.find(n=>n.capabilityId==='video.generate')!;
  const uri=await writePlayback(dir,project.id,'mp4',(async function*(){yield bytes;})());
  project.assetIndex.mp4={uri,id:'mp4',name:'test',kind:'video',createdAt:now,provenance:{source:'generated',parentAssetIds:[],nodeId:node.id}};
  node.outputAssetIds=['mp4'];node.status='succeeded';
  const before=structuredClone(project);
  const preview=createVideoTailPreview(dir,async id=>id===project.id?project:undefined);
  const query={projectId:project.id,nodeId:node.id,assetId:'mp4'};
  const [a,b]=await Promise.all([preview(query),preview(query)]);
  expect(a).toEqual(b);
  expect(a.provenance.params).toMatchObject({frameIndex:23,decodedFrameCount:24});
  expect((await preview({...query,refresh:true})).checksum).toBe(a.checksum);
  expect(project).toEqual(before);
  await expect(preview({...query,projectId:'foreign'})).rejects.toThrow();
  node.outputAssetIds=[];
  await expect(preview(query)).rejects.toThrow();
});
