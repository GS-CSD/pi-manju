// @vitest-environment node
import {afterEach,it,expect,vi} from 'vitest';
import {mkdir,mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {pendingSegmentVideo,previewSegments} from '../renderer/videoStudio/agents/SegmentReview';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {modelFrameParams,createEmptyVideoProject,createVideoStudioCapabilityRegistry,applyProjectPatch,parseCastAnalysis,portraitDraft,readyPortraits,parseStoryboardAnalysis,promptStoryboard,planCanvasWorkflow,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createLibTVClient,withLibTV,type Invoke} from '../libtv/client';
import {createLibTVGenerator,createLibTVRecovery,inspectLibTVJob} from '../libtv/generate';
import {createVideoStudioService,createMemoryVideoStudioProviderStore} from '../videoStudioService';
import {createMemoryVideoStudioJobStore,createVideoStudioExecutionService} from '../videoStudioExecutionService';
import {createMemorySecretStore} from '../videoStudioSecrets';
import {createPiStudioTools} from '../agent/pi/tools';

const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
async function setup(movie?:Buffer,seedance=false){
  const videoKey=seedance?'star-video2.6':'kling-v4-5',videoName=seedance?'Seedance 2.6':'Kling 4.5 Preview ';
  const dir=await mkdtemp(path.join(os.tmpdir(),'libtv-'));dirs.push(dir);
  const outputs=path.join(dir,'outputs');
  const state={account:'tester',fail:false,kind:'image',loggedIn:true,lookup:0,remotePrompt:'',name:'',downloadLost:false};
  const uploads:Buffer[]=[];
  const invoke=vi.fn<Invoke>(async args=>{
    if(args[0]==='status')return JSON.stringify({cliVersion:'1.2.1',apiHost:'https://api.liblib.tv',auth:{loggedIn:state.loggedIn,userUuid:'u',activeAccountId:state.account,token:'private-token'}});
    if(args[0]==='login'){state.loggedIn=true;return 'ok';}
    if(args[0]==='model' && args[1]==='search'){
      const kind=args.at(-1);
      return JSON.stringify({nodeType:kind,matches:[{modelKey:kind==='image'?'lib-image-2':videoKey,modelName:kind==='image'?'Lib Image':videoName}]});
    }
    if(args[0]==='model')return JSON.stringify({modelKey:args[1]==='Lib Image'?'lib-image-2':videoKey,modality:args[1]==='Lib Image'?'image':'video',
      schema:{properties:{prompt:{maxLength:movie&&args[1]==='Lib Image'?800:20000},duration:{min:3,max:45},ratio:{enum:['16:9']},modeType:{items:{frames2video:[1,2],image2image:[0,4],...(seedance&&{image2video:[1,30]})}}}}});
    if(args[0]==='project' && args[1]==='list')return JSON.stringify({projectMetaList:[],total:0});
    if(args[0]==='project')return JSON.stringify({uuid:'remote-canvas'});
    if(args[0]==='upload'){
      const bytes=await readFile(args.at(-1)!);
      uploads.push(bytes);
      expect(bytes.subarray(0,3).toString('hex')).toMatch(movie?/^(ffd8ff|89504e)$/:/^ffd8ff$/);
      return JSON.stringify({nodeKey:seedance?'upload_'+uploads.length:'uploaded'});
    }
    if(args[0]==='node'){
      if (args[1]!=='create') {
        if (!state.lookup || args[1]!==state.name || args.length!==4 || args[2]!=='-p' || args[3]!=='remote-canvas') throw Error('no matching node');
        return JSON.stringify({nodeKey:'original-node',data:{name:state.name,type:'image',taskInfo:{status:state.lookup,loading:state.lookup===1},
          params:{prompt:state.remotePrompt,model:'Lib Image'}}});
      }
      state.name=args[2];
      if(state.fail)throw Error('connection lost');
      state.kind=args[args.indexOf('-t')+1];
      return JSON.stringify({status:2,nodeKey:'result-node'});
    }
    if(args[0]==='download'){
      if(state.downloadLost){state.downloadLost=false;throw Error('transfer interrupted');}
      const out=args[args.indexOf('-o')+1];
      await mkdir(out,{recursive:true});
      const bytes=state.kind==='image'?Buffer.from([255,216,255,224,255,217]):movie??Buffer.concat([Buffer.from('0000ftypisom'),Buffer.alloc(36)]);
      await writeFile(path.join(out,'out'),bytes);return 'ok';
    }
    throw Error('unexpected command');
  });
  const cli=createLibTVClient(dir,invoke),store=createMemoryVideoStudioProviderStore(),secrets=createMemorySecretStore(),fetchImpl=vi.fn();
  const {service,executionStore}=withLibTV(cli,createVideoStudioService({secrets,providerStore:store,fetchImpl}),store);
  const execution=createVideoStudioExecutionService({libtv:createLibTVGenerator(cli,outputs),recoverLibTV:createLibTVRecovery(cli,outputs),secrets,fetchImpl,providerStore:executionStore,jobs:createMemoryVideoStudioJobStore(),outputDirectory:outputs});
  const tools=createPiStudioTools({providers:service,execution,libtv:cli,projects:{get:async()=>undefined}} as unknown as Parameters<typeof createPiStudioTools>[0]);
  const project=createEmptyVideoProject({id:'p',title:'test',initialRevisionId:'rev',prompt:'test',createdAt:new Date().toISOString()});
  const connectionId=(await cli.state('status')).connectionId!;
  const context={requestId:'r',signal:new AbortController().signal,project,sourceRequest:'使用 LibTV CLI 生成图片'};
  const generate=async(p:VideoProject,modelId:string,extras:Record<string,string>={},approve=true,requestId=modelId)=>{
    const task=tools.execute('studio_libtv_generate',{connectionId,modelId,prompt:'robot; $(echo test)',...extras},{...context,project:p,requestId});
    const item=tools.approvals.list('p')[0];expect(item).toBeDefined();
    tools.approvals.resolve({id:item.id,projectId:'p',baseRevision:p.headRevision,decision:approve?'approve':'reject'});
    return await task as {status:string;result?:{id:string}};
  };
  async function finish(id:string){
    await vi.waitFor(async()=>expect((await execution.getWorkflow(id))?.status).not.toMatch(/queued|running|stopping/));
    return (await execution.getWorkflow(id))!;
  }
  return {outputs,uploads,generate,finish,context,connectionId,tools,project,cli,invoke,state,store,service,fetchImpl,execution};
}
const image='libtv-image-lib-image-2',video='libtv-video-kling-v4-5';
it('routes the chat tool through a single approved CLI workflow, uploads a prior frame and imports the MP4',async()=>{
  const f=await setup();
  const list=await f.tools.execute('studio_libtv_models',{kind:'image'},f.context);
  expect(JSON.stringify(list)).not.toContain('private-token');
  expect(JSON.stringify(list)).toContain(image);
  const result=await f.generate(f.project,image);
  expect(result.status).toBe('completed');
  const first=await f.finish(result.result!.id);
  expect(first.status).toBe('succeeded');
  expect(f.tools.audit(image)[0].execution).toMatchObject({kind:'workflow',id:first.id,baseRevision:'rev'});
  const frame=Object.values(first.project.assetIndex)[0];
  expect((await readFile(fileURLToPath(frame.uri)))[0]).toBe(255);
  const second=await f.generate(first.project,video,{duration:'5',imageAssetIdsJson:JSON.stringify([frame.id])});
  expect(second.status).toBe('completed');
  const done=await f.finish(second.result!.id);
  expect(done.status).toBe('succeeded');
  const movie=Object.values(done.project.assetIndex).find(m=>m.kind==='video');
  expect(movie?.localVideoUri).toMatch(/playback\/.*mp4$/);
  expect(f.invoke.mock.calls.filter(([args])=>args[0]==='project'&&args[1]==='create')).toHaveLength(1);
  const runs=f.invoke.mock.calls.filter(([args])=>args.includes('--run'));
  expect(runs).toHaveLength(2);
  expect(runs[1][0]).toEqual(expect.arrayContaining(['--prompt=robot; $(echo test)','model=Kling 4.5 Preview','modeType=frames2video','duration=5','--left','uploaded','remote-canvas']));
  expect(f.fetchImpl).not.toHaveBeenCalled();
  expect((await f.store.load()).connections).toEqual([]);
});
it('uploads prepared references in input order with a single generation request',async()=>{
  const f=await setup();
  const initial=await f.generate(f.project,image);
  const {project}=await f.finish(initial.result!.id);
  const frame=Object.values(project.assetIndex)[0];
  const first=await readFile(fileURLToPath(frame.uri));
  const second=Buffer.from([255,216,255,225,255,217]);
  const file=path.join(path.dirname(fileURLToPath(frame.uri)),'second.jpg');
  await writeFile(file,second);
  project.assetIndex.second={...frame,id:'second',uri:pathToFileURL(file).href,checksum:createHash('sha256').update(second).digest('hex')};
  const result=await f.generate(project,image,{imageAssetIdsJson:JSON.stringify(['second',frame.id])},true,'second-request');
  expect(result.status).toBe('completed');
  expect((await f.finish(result.result!.id)).status).toBe('succeeded');
  expect(f.uploads).toEqual([second,first]);
  expect(f.invoke.mock.calls.filter(([args])=>args.includes('--run'))).toHaveLength(2);
});
it('does not dispatch on denial or after account change',async()=>{
  const f=await setup();
  expect((await f.generate(f.project,image,{},false)).status).toBe('denied');
  f.state.account='changed';
  expect((await f.generate(f.project,video)).status).toBe('failed');
  expect(f.invoke.mock.calls.some(([args])=>args.includes('--run')||args[0]==='project')).toBe(false);
});
it('does not replay an ambiguous result',async()=>{
  const f=await setup();f.state.fail=true;
  const r=await f.generate(f.project,image);
  expect((await f.finish(r.result!.id)).status).toBe('paused');
  expect((await f.generate(f.project,image)).status).toBe('failed');
  expect(f.invoke.mock.calls.filter(([args])=>args.includes('--run'))).toHaveLength(1);
});
it('uses only the dedicated CLI browser login command',async()=>{
  const f=await setup();f.state.loggedIn=false;
  expect((await f.cli.state('refresh')).loggedIn).toBe(false);
  const [s]=await Promise.all([f.cli.state('login'),f.cli.state('login')]);expect(s.loggedIn).toBe(true);
  expect(f.invoke.mock.calls.filter(([args])=>args[0]==='login').map(([args])=>args)).toEqual([['login','web','--open']]);
});

it('does not run a single video without explicit approval, regardless of wording',async()=>{
  const f=await setup();
  for(const sourceRequest of ['使用libtv的模型','LibTV\n0-3秒：俯拍\n3-5秒：向上摇']){
    const pending=f.tools.execute('studio_libtv_generate',{connectionId:f.connectionId,modelId:video,prompt:'test'}, {...f.context,sourceRequest});
    const [item]=f.tools.approvals.list('p');
    expect(item.tool).toBe('studio_libtv_generate');
    f.tools.approvals.resolve({id:item.id,projectId:'p',baseRevision:item.baseRevision,decision:'reject'});
    expect(await pending).toMatchObject({status:'denied'});
    expect(f.tools.approvals.list('p')).toHaveLength(0);
  }
  expect(f.invoke.mock.calls.some(([args])=>args.includes('--run'))).toBe(false);
});
it('recovers only one exact remote canvas and never repeats a successful creation with a partial receipt',async()=>{
  const {resolveLibTVCanvas}=await import('../libtv/generate');
  const name='pi-漫剧 test';
  const matches=[{uuid:'existing',name}];
  const call=vi.fn<Invoke>().mockResolvedValueOnce(JSON.stringify({projectMetaList:[],total:0}))
    .mockResolvedValueOnce(JSON.stringify({ok:true}))
    .mockResolvedValueOnce(JSON.stringify({projectMetaList:matches,total:1}))
    .mockResolvedValueOnce(JSON.stringify({projectUuid:'existing'}));
  expect(await resolveLibTVCanvas({call},'dir',name)).toBe('existing');
  expect(call.mock.calls.filter(([args])=>args[1]==='create')).toHaveLength(1);
  const ambiguous=vi.fn<Invoke>().mockResolvedValue(JSON.stringify({projectMetaList:[...matches,...matches],total:2}));
  await expect(resolveLibTVCanvas({call:ambiguous},'dir',name)).rejects.toThrow('多个同名');
  expect(ambiguous).toHaveBeenCalledOnce();
});

it('exposes the same LibTV binding in the account, capability, detail and draft paths without generation',async()=>{
  const f=await setup();
  const context={...f.context,sourceRequest:'使用libtv的'};
  const project=context.project;
  const imageBinding={connectionId:f.connectionId,modelId:image,operationId:'libtv.image'};
  const videoBinding={connectionId:f.connectionId,modelId:video,operationId:'libtv.video'};
  const nodes=Array.from({length:13},(_,i)=>({
    id:'target_'+i,title:'镜头 '+i,capabilityId:i===12?'video.generate':'image.generate',capabilityVersion:'1',
    position:{x:i*440,y:100},params:{prompt:'test'},inputs:{},status:'draft' as const,approval:'required' as const,outputAssetIds:[]
  }));
  project.graph.nodes.push(...nodes);
  const before=structuredClone(project);
  const caps=await f.tools.execute('studio_capabilities',{},context);
  for(const [kind,binding] of [['image',imageBinding],['video',videoBinding]] as const){
    expect(caps).toMatchObject({status:'completed',result:{nodes:expect.arrayContaining([
      expect.objectContaining({id:kind+'.generate',models:expect.arrayContaining([expect.objectContaining(binding)])})
    ])}});
    expect(await f.tools.execute('studio_libtv_models',{kind},context)).toMatchObject({status:'completed',result:{models:[binding]}});
    expect(await f.tools.execute('studio_libtv_models',{modelId:binding.modelId},context)).toMatchObject({status:'completed',result:{binding}});
  }
  const setBrief={type:'setBrief',sourceRequest:context.sourceRequest,brief:{...project.brief,objective:'保留原节点',constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]}};
  const draft=(ops:unknown[])=>f.tools.execute('studio_canvas_draft',{proposalJson:JSON.stringify({
    baseRevision:project.headRevision,summary:'更新模型配置',operations:[setBrief,...ops],
    affectedNodeIds:nodes.map(n=>n.id),missingInputs:[]
  })},context);
  const ops=nodes.map((n,i)=>({type:'bindProvider',nodeId:n.id,binding:i===12?videoBinding:imageBinding}));
  const legacy=ops.map(({binding:{operationId,...binding},...op})=>({...op,binding:{...binding,operation:operationId}}));
  expect(await draft(legacy)).toMatchObject({status:'completed',result:{reviewOnly:true,applied:false,executed:false,proposal:{operations:[setBrief,...ops]}}});
  expect(await draft([])).toMatchObject({status:'failed',code:'canvas_binding_invalid',issues:[{code:'missing_bindings'}]});
  expect(await draft([{...ops[0],binding:{...imageBinding,operationId:'video.generate'}}])).toMatchObject({
    status:'failed',code:'canvas_binding_invalid',issues:[{path:'operations.1.binding.operationId',message:expect.stringContaining('libtv.image')}]
  });
  expect(await draft([{...ops[0],binding:{...imageBinding,operation:'libtv.video'}}])).toMatchObject({status:'failed',code:'canvas_proposal_invalid'});
  expect(await draft([{...ops[0],binding:videoBinding}])).toMatchObject({status:'failed',code:'canvas_binding_invalid',issues:[{path:'operations.1.binding.modelId'}]});
  expect(await draft([{...ops[0],binding:{...imageBinding,connectionId:'other'}}])).toMatchObject({status:'failed',code:'canvas_binding_invalid',issues:[{path:'operations.1.binding.connectionId'}]});
  expect(f.tools.approvals.list(project.id)).toHaveLength(0);
  expect(project).toEqual(before);
  expect(f.invoke.mock.calls.some(([args])=>args.includes('--run'))).toBe(false);
  f.tools.approvals.dispose();
});

it('rechecks a bound 12-shot target before billing and carries real extracted frames through the isolated workflow',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'test-shot-review-'));dirs.push(dir);
  const ffmpeg=process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE||createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
  const input=path.join(dir,'source.mp4');
  execFileSync(ffmpeg,['-loglevel','error','-f','lavfi','-i','testsrc2=size=96x64:rate=24:duration=3','-c:v','libx264','-threads','1',input]);
  const f=await setup(await readFile(input));
  let serial=0;
  const id=(kind:string)=>kind+'_'+(++serial);
  const script='共同设定：'+'海边的夜色。'.repeat(200)+'\n'+Array.from({length:12},(_,i)=>(i*1.25)+'-'+((i+1)*1.25)+'秒 画面：灯塔 '+i+' 运镜：推进').join('\n');
  const draft=promptStoryboard(f.project,script,id)!;
  if(draft.duplicate)throw Error();
  const p=applyProjectPatch(f.project,draft.proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'bound',now:f.project.createdAt}).project;
  for(const n of p.graph.nodes) {
    if(n.capabilityId==='image.generate')n.providerBinding={connectionId:f.connectionId,modelId:image,operationId:'libtv.image'};
    if(n.capabilityId==='video.generate')n.providerBinding={connectionId:f.connectionId,modelId:video,operationId:'libtv.video'};
  }
  const original=structuredClone(p);
  const ctx={...f.context,project:p};
  const unsplit=p.graph.nodes.filter(n=>n.providerBinding).map(n=>n.id);
  expect(unsplit).toHaveLength(13);
  expect(await f.tools.execute('studio_workflow_plan',{},ctx)).toMatchObject({result:{blockers:[expect.stringContaining('未分段')]}});
  const refused=f.tools.execute('studio_workflow_start',{nodeIdsJson:JSON.stringify(unsplit)},ctx);
  expect(f.tools.approvals.list(p.id)).toHaveLength(0);
  expect(await refused).toMatchObject({code:'workflow_not_ready'});
  const result=await previewSegments(p,await f.service.listProviderConnections(),b=>f.cli.spec(b.connectionId,b.modelId),id);
  expect(p).toEqual(original);
  expect(result).toMatchObject({images:1,videos:12,seconds:36,used:15});
  expect(result.stillPrompts).toHaveLength(1);
  expect(result.stillPrompts[0].length).toBeLessThanOrEqual(800);
  expect(result.stillPrompts[0]).toContain('灯塔 0');
  expect(result.stillPrompts[0]).not.toContain('海边的夜色');
  expect(f.invoke.mock.calls.some(([args])=>args.includes('--run'))).toBe(false);
  const {staged,storyboardId}=result.submission;
  const plan=planCanvasWorkflow(staged,storyboardId);
  expect(plan.blockers).toEqual([]);
  const run=await f.execution.startWorkflow({project:staged,storyboardId,approvedNodeIds:plan.executeNodeIds});
  await vi.waitFor(async()=>expect((await f.execution.getWorkflow(run.id))?.status).not.toMatch(/queued|running|stopping/),{timeout:15000});
  const done=(await f.execution.getWorkflow(run.id))!;
  expect(done.status,done.error).toBe('succeeded');
  expect(done.completedNodeIds).toHaveLength(13);
  expect(f.invoke.mock.calls.filter(([args])=>args.includes('--run'))).toHaveLength(13);
  expect(f.invoke.mock.calls.filter(([args])=>args[0]==='upload')).toHaveLength(12);
  expect(done.project.graph.nodes.filter(n=>n.params.tailFrameId)).toHaveLength(11);
  for(const node of done.project.graph.nodes.filter(n=>n.params.tailFrameId)){
    const asset=done.project.assetIndex[String(node.params.tailFrameId)];
    expect(done.jobs[node.id].startFrameCheck).toEqual({assetId:asset.id,checksum:asset.checksum,transport:'libtv',mode:'first_frame'});
  }
  // The planned length here is 1.25s, but the 3s fixture ends on frame 71.
  // Select that frame by index independently of the production EOF decoder.
  const last=execFileSync(ffmpeg,['-loglevel','error','-i',input,'-an','-vf','select=eq(n\\,71)',
    '-frames:v','1','-q:v','2','-threads','1','-vcodec','mjpeg','-f','image2pipe','pipe:1']);
  expect(f.uploads).toHaveLength(12);
  for(const received of f.uploads.slice(1))expect(received.equals(last)).toBe(true);
  const videos=f.invoke.mock.calls.filter(([args])=>args.includes('--run')&&args.includes('video'));
  expect(videos).toHaveLength(12);
  for(const [args] of videos.slice(1)){
    expect(args).toContain('modeType=frames2video');
    expect(args[args.indexOf('--left')+1]).toBe('uploaded');
  }
  expect(pendingSegmentVideo(done.project)).toBeUndefined();
  // Restore the first output, then request the remaining video chain.
  const remaining=structuredClone(staged);
  const still=done.project.graph.nodes.find(n=>n.capabilityId==='image.generate' && n.status==='succeeded')!;
  remaining.graph.nodes=remaining.graph.nodes.map(n=>n.id===still.id?structuredClone(still):n);
  for(const asset of still.outputAssetIds)remaining.assetIndex[asset]=done.project.assetIndex[asset];
  const snapshot=structuredClone(remaining);
  const resume=await previewSegments(remaining,await f.service.listProviderConnections(),b=>f.cli.spec(b.connectionId,b.modelId),()=>{throw Error('should not create a new node');});
  expect(remaining).toEqual(snapshot);
  expect(resume.submission.staged).toBe(remaining);
  expect(resume).toMatchObject({images:0,videos:12,seconds:36,used:15});
  const resumedPlan=planCanvasWorkflow(remaining,resume.submission.storyboardId);
  expect(resumedPlan.executeNodeIds).not.toContain(still.id);
  expect(resumedPlan.executeNodeIds).toHaveLength(12);
  remaining.graph.nodes.find(n=>n.id===resumedPlan.executeNodeIds[0])!.status="paused";
  await expect(previewSegments(remaining,await f.service.listProviderConnections(),b=>f.cli.spec(b.connectionId,b.modelId),id)).rejects.toThrow(/未结束|结果未知/);
  expect(f.fetchImpl).not.toHaveBeenCalled();
  f.tools.approvals.dispose();
},25000);

it('keeps the portrait description out of each shot prompt while forwarding image references',async()=>{
  const f=await setup();
  let seq=0;
  const id=(key:string)=>key+'_'+ ++seq;
  const source='阿梨敲门。海浪拍岸。';
  const {cast}=parseCastAnalysis(JSON.stringify({analysis:'入场',characters:[
    {name:'阿梨',characterDescription:'邮递员',visual:'红围巾',source:'阿梨敲门'}
  ]}),source);
  const first=portraitDraft(f.project,source,undefined,'拍摄',cast,id);
  const registry=createVideoStudioCapabilityRegistry().asValidationMap();
  const initial=applyProjectPatch(f.project,first,registry,{revisionId:'cast',now:f.project.createdAt}).project;
  const group=String(initial.graph.nodes.find(n=>n.params.castBoardId)!.params.castBoardId);
  const portrait=initial.graph.nodes.find(n=>n.params.portraitOf)!;
  const binding={connectionId:f.connectionId,modelId:image,operationId:'libtv.image'};
  portrait.providerBinding=binding;
  const started=await f.execution.startWorkflow({project:initial,portraitGroup:group,approvedNodeIds:[portrait.id]});
  const {project}=await f.finish(started.id);
  const batch=readyPortraits(project,group);
  const analyzed=parseStoryboardAnalysis(JSON.stringify({analysis:'切至海岸',shared:'不能重复全局',
    shots:['阿梨敲门','海浪拍岸'].map((shotDescription,i)=>({shotDescription,source:shotDescription,duration:3,framing:'中景',
      motion:'慢推',analysis:'建立空间',characters:i?[]:['阿梨']}))}),source,batch.entries.map(e=>e.actor));
  const draft=promptStoryboard(project,source,id,undefined,batch.script.id,{analyzed,portraitGroup:group})!;
  if(draft.duplicate)throw Error();
  const p=applyProjectPatch(project,draft.proposal,registry,{revisionId:'test',now:f.project.createdAt}).project;
  for(const node of p.graph.nodes)if(node.capabilityId==='image.generate'&&node.params.timedShot)node.providerBinding=binding;
  const plan=planCanvasWorkflow(p,draft.boardId,'all');
  expect(plan.blockers).toEqual([]);
  expect(plan.executeNodeIds).toHaveLength(2);
  const run=await f.execution.startWorkflow({project:p,storyboardId:draft.boardId,storyboardImages:'all',approvedNodeIds:plan.executeNodeIds});
  const done=await f.finish(run.id);
  expect(done.status,done.error).toBe('succeeded');
  const args=f.invoke.mock.calls.map(([args])=>args).filter(args=>args.includes('--run'));
  const prompts=args.map(a=>a.find(x=>x.startsWith('--prompt=')));
  expect(prompts[0]).toContain('阿梨\n邮递员\n红围巾');
  expect(prompts[0]).not.toContain('敲门');
  expect(prompts.slice(1)).toEqual(['--prompt=中景\n阿梨敲门','--prompt=中景\n海浪拍岸']);
  expect(args[0]).not.toContain('--left');
  expect(args[1]).toContain('--left');
  expect(args[2]).toContain('--left');
  f.tools.approvals.dispose();
});

it('sends one independent CLI prompt per still with only the preceding image as reference',async()=>{
  const f=await setup();
  let serial=0;
  const id=(kind:string)=>kind+'_'+ ++serial;
  const source='共同设定：'+'不应重复发送。'.repeat(180)+'\n0-2秒 画面：灯塔 运镜：推进\n2-4秒 画面：海浪 运镜：上摇';
  const draft=promptStoryboard(f.project,source,id)!;
  if(draft.duplicate)throw Error();
  const p=applyProjectPatch(f.project,draft.proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'test',now:f.project.createdAt}).project;
  for(const node of p.graph.nodes)if(node.capabilityId==='image.generate')
    node.providerBinding={connectionId:f.connectionId,modelId:image,operationId:'libtv.image'};
  const plan=planCanvasWorkflow(p,draft.boardId,'all');
  expect(plan.blockers).toEqual([]);
  const run=await f.execution.startWorkflow({project:p,storyboardId:draft.boardId,storyboardImages:'all',approvedNodeIds:plan.executeNodeIds});
  const done=await f.finish(run.id);
  expect(done.status,done.error).toBe('succeeded');
  const args=f.invoke.mock.calls.map(([args])=>args).filter(args=>args.includes('--run'));
  expect(args.map(a=>a.find(x=>x.startsWith('--prompt=')))).toEqual(['--prompt=灯塔','--prompt=海浪']);
  expect(args[0]).not.toContain('--left');
  expect(args[1]).toContain('--left');
  expect(f.invoke.mock.calls.filter(([args])=>args[0]==='upload')).toHaveLength(1);
  f.tools.approvals.dispose();
});

it.each(['receipt','download'])('reads the original CLI node once after a lost %s and never repeats generation',async failure=>{
  const f=await setup();
  f.state.fail=failure==='receipt';f.state.downloadLost=failure==='download';
  f.state.remotePrompt='robot; $(echo test)';f.state.lookup=2;
  const call=await f.generate(f.project,image);
  const run=await f.finish(call.result!.id);
  expect(run.status,run.error).toBe('succeeded');
  const job=Object.values(run.jobs)[0];
  expect(job.remoteTaskId).toBe('remote-canvas:original-node');
  expect(job.attempts).toBe(1);
  expect(f.invoke.mock.calls.filter(([args])=>args.includes('--run'))).toHaveLength(1);
  expect(f.invoke.mock.calls.filter(([args])=>args[0]==='node'&&args[1]===f.state.name)).toHaveLength(1);
  expect(f.fetchImpl).not.toHaveBeenCalled();
  f.tools.approvals.dispose();
});

it('guards paused LibTV recovery against mismatched inputs, accounts and duplicate clicks',async()=>{
  const f=await setup();
  f.state.fail=true; f.state.lookup=1; f.state.remotePrompt='robot; $(echo test)';
  const call=await f.generate(f.project,image);
  const run=await f.finish(call.result!.id);
  const job=Object.values(run.jobs)[0];
  expect(run.status).toBe('paused');
  const recover=(p=run.project)=>f.execution.recoverLibTVJob(job.id,p,job.nodeId);
  const changed=structuredClone(run.project);
  changed.graph.nodes.find(n=>n.id===job.nodeId)!.params.prompt='changed';
  await expect(recover(changed)).rejects.toThrow(/改变/);
  await expect(recover()).rejects.toThrow(/尚未返回/);
  f.state.lookup=2;f.state.account='someone-else';
  await expect(recover()).rejects.toThrow();
  f.state.account='tester'; f.state.remotePrompt='different';
  await expect(recover()).rejects.toThrow(/无法核对/);
  expect(f.invoke.mock.calls.some(([args])=>args[0]==='download')).toBe(false);
  f.state.remotePrompt='robot; $(echo test)';
  expect(await inspectLibTVJob(f.cli,job)).toEqual({status:'ready'});
  expect(f.invoke.mock.calls.some(([args])=>args[0]==='download')).toBe(false);
  expect((await f.execution.getJob(job.id))?.status).toBe('paused');
  const [first,second]=await Promise.all([recover(),recover()]);
  expect(first.status).toBe('succeeded');
  expect(second.outputs).toEqual(first.outputs);
  expect(f.invoke.mock.calls.filter(([args])=>args[0]==='download')).toHaveLength(1);
  expect(f.invoke.mock.calls.filter(([args])=>args.includes('--run'))).toHaveLength(1);
  expect((await f.execution.getWorkflow(run.id))?.status).toBe('succeeded');
  f.tools.approvals.dispose();
});

it('plans the exact Seedance picture placeholders and binds the original uploaded node keys in order',async()=>{
  const f=await setup(undefined,true);
  const models=(await f.cli.catalog())!.models;
  const source='LibTV Seedance 2.6 一镜到底\n0-2秒 画面：灯塔 运镜：推进\n2-4秒 画面：海浪 运镜：横移\n4-6秒 画面：回到灯塔 运镜：后拉';
  let serial=0;
  const draft=promptStoryboard(f.project,source,k=>k+'_'+ ++serial,undefined,undefined,{models})!;
  if(draft.duplicate)throw Error();
  const p=applyProjectPatch(f.project,draft.proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'planned',now:f.project.createdAt}).project;
  const board=p.graph.nodes.find(n=>n.id===draft.boardId)!;
  const clip=p.graph.nodes.find(n=>n.params.continuousBoardId)!;
  expect(clip.providerBinding?.modelId).toBe('libtv-video-star-video2.6');
  const folder=path.join(f.outputs,p.id);
  await mkdir(folder,{recursive:true});
  for(const [i,id] of ['tower','wave','coast'].entries()){
    const file=path.join(folder,id+'.jpg');
    await writeFile(file,Buffer.from([255,216,255,224+i,255,217]));
    p.assetIndex[id]={id,kind:'image',name:id,uri:pathToFileURL(file).href,createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
  }
  clip.params.sceneReferences=[{assetId:'coast',description:'清晨海岸'}];
  for(const [i,id] of ['tower','wave','tower'].entries())board.params=modelFrameParams(board,draft.table.rows[i],i+1,draft.table.shared,id);
  const result=await f.tools.execute('studio_workflow_plan',{targetNodeId:clip.id},{...f.context,project:p});
  expect(result).toMatchObject({status:'completed',result:{executeNodeIds:[clip.id],picturePlans:[{nodeId:clip.id,pictures:[
    {placeholder:'{{图1}}',assetId:'coast'},{placeholder:'{{图2}}',assetId:'tower'},{placeholder:'{{图3}}',assetId:'wave'}
  ]}]}});
  expect(f.uploads).toHaveLength(0);
  const run=await f.execution.startWorkflow({project:p,targetNodeId:clip.id,approvedNodeIds:[clip.id]});
  const done=await f.finish(run.id);
  expect(done.status,JSON.stringify(done.jobs[clip.id]?.error)).toBe('succeeded');
  expect(f.uploads.map(bytes=>bytes[3])).toEqual([226,224,225]);
  const commands=f.invoke.mock.calls.map(([args])=>args).filter(args=>args.includes('--run'));
  expect(commands).toHaveLength(1);
  const args=commands[0];
  expect(args.flatMap((v,i)=>v==='--left'?[args[i+1]]:[])).toEqual(['upload_1','upload_2','upload_3']);
  const prompt=args.find(arg=>arg.startsWith('--prompt='))!;
  expect(prompt).toContain('图1{{Node upload_1}} 场景｜清晨海岸');
  expect(prompt).toContain('镜2 2–4秒 · 图3{{Node upload_3}}');
  expect(prompt.match(/图2\{\{Node upload_2\}\}/g)).toHaveLength(2);
  expect(prompt).not.toContain('[prompt]');
  expect(done.project.assetIndex[done.project.graph.nodes.find(n=>n.id===clip.id)!.outputAssetIds[0]].provenance.parentAssetIds).toEqual(['coast','tower','wave']);
  f.tools.approvals.dispose();
});
it('rejects incorrect Seedance image numbering before prompting for payment or contacting the generator',async()=>{
  const f=await setup(undefined,true);
  for(const id of ['one','two'])f.project.assetIndex[id]={id,name:id,kind:'image',uri:'https://example.com/'+id+'.jpg',createdAt:f.project.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
  for(const prompt of ['{{图1}} 角色','{{图1}} 角色 {{图3}} 其他','{{Node foreign}}','跳过标号']){
    const result=await f.tools.execute('studio_libtv_generate',{connectionId:f.connectionId,modelId:'libtv-video-star-video2.6',prompt,imageAssetIdsJson:'["one","two"]'},f.context);
    expect(result).toMatchObject({status:'failed'});
  }
  expect(f.tools.approvals.list('p')).toHaveLength(0);
  expect(f.uploads).toHaveLength(0);
  expect(f.invoke.mock.calls.some(([args])=>args.includes('--run'))).toBe(false);
  f.tools.approvals.dispose();
});
