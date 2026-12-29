import path from 'node:path';
import {createEmptyVideoProject,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {PROVIDER_CONNECTION_SCHEMA_VERSION, createOpenAiCompatibleProviderManifest} from '@jarvis/runtime/videoStudio/providerHub';
import {createMemoryVideoStudioProviderStore} from '../../videoStudioService';
import {createMemorySecretStore} from '../../videoStudioSecrets';
import {createJsonCanvasWorkflowStore} from '../../canvas/workflow/canvasWorkflowStore';
import {createJsonVideoStudioJobStore,createVideoStudioExecutionService} from '../../videoStudioExecutionService';

async function boot(){
  const root=process.argv[2],NOW='2026-07-10T00:00:00.000Z';
  const manifest = createOpenAiCompatibleProviderManifest();
  const connection = {
    schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
    id: "relay",
    name: "Relay",
    baseUrl: "https://relay.example/v1",
    secretRef: "secret:provider_relay",
    manifestId: manifest.id,
    approvedOrigins: ["https://relay.example"],
    allowPrivateNetwork: false,
    fixedHeaders: {},
    fixedQuery: {},
    discoveryMode: "remote" as const
  };
  const model = {
    connectionId: "relay",
    remoteId: "gpt-image-2",
    displayName: "GPT Image 2",
    rawMetadata: { id: "gpt-image-2" },
    capabilities: [{
      id: "image.generate" as const,
      verified: true,
      source: "manifest" as const,
      operationId: "image.generate"
    }],
    discoveredAt: NOW
  };
    manifest.operations["image.generate"].jobMapping = {
      taskIdPath: "task.id",
      pollOperationId: "image.poll",
      cancelOperationId: "image.cancel",
      outputPaths: []
    };
    manifest.operations["image.poll"] = {
      id: "image.poll",
      capability: "image.generate",
      method: "GET",
      path: "tasks/{taskId}",
      requestKind: "json",
      responseKind: "json",
      requestFields: [],
      jobMapping: {
        statusPath: "task.status",
        outputPaths: ["task.output.url"],
        statusMap: { running: ["running"], succeeded: ["succeeded"] }
      }
    };
    manifest.operations["image.cancel"] = {
      id: "image.cancel",
      capability: "image.generate",
      method: "POST",
      path: "tasks/{taskId}/cancel",
      requestKind: "json",
      responseKind: "json",
      requestFields: [],
      jobMapping: {
        statusPath: "task.status",
        outputPaths: [],
        statusMap: { cancelled: ["cancelled"] }
      }
    };
  manifest.operations['video.generate']={...manifest.operations['image.generate'],id:'video.generate',capability:'video.generate',
    jobMapping:{taskIdPath:'task.id',pollOperationId:'video.poll',outputPaths:[]}};
  manifest.operations['video.poll']={...manifest.operations['image.poll'],id:'video.poll',capability:'video.generate'};
  const project = createEmptyVideoProject({
    id: "project_image",
    title: "Image project",
    prompt: "Create a launch image",
    createdAt: NOW,
    initialRevisionId: "revision_approved"
  });
  const node: StudioNode = {
    id: "node_image",
    capabilityId: "image.generate",
    capabilityVersion: "1",
    title: "Generate key visual",
    position: { x: 0, y: 0 },
    inputs: {},
    params: { prompt: "A silver headset on a red background" },
    providerBinding: {
      connectionId: "relay",
      modelId: "gpt-image-2",
      operationId: "image.generate"
    },
    approval: "approved",
    status: "draft",
    outputAssetIds: []
  };
  project.graph.nodes.push(node);

  const secrets=createMemorySecretStore();
  await secrets.set('test-only','provider_relay');
  const providerStore=createMemoryVideoStudioProviderStore({version:1,manifests:[manifest],
    connections:[connection,{...connection,id:'other'}],models:[model,{...model,connectionId:'other'},...['relay','other'].map(connectionId=>({...model,connectionId,remoteId:'mock-video',capabilities:[{id:'video.generate' as const,verified:true,source:'manifest' as const,operationId:'video.generate'}]}))]});
  const jobs=createJsonVideoStudioJobStore(path.join(root,'jobs'));
  let release!:()=>void;
  let accept!:()=>void;
  const accepted=new Promise<void>(resolve=>{accept=resolve;});
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const workflows=createJsonCanvasWorkflowStore(path.join(root,'workflows.json'));
  let runId='', posts=0;
  const mode=process.argv[3];
  const service=createVideoStudioExecutionService({
    secrets,providerStore,jobs,workflows,
    canReadWorkflowPerformance:async id=>id==='visible',
    workflowConnectionIds:async()=>['relay','sk-secret','../../private'],
    outputDirectory:path.join(root,'outputs'),maxPerConnection:['two','rate','limited'].includes(mode)?2:1,pollIntervalMs:10,
    nodeAgentExecutor:async(_project,_nodeId,run)=>{
      process.send!('prepared');
      await gate;
      return run();
    },
    fetchImpl:async url=>{
      if(String(url).endsWith('/cancel'))return Response.json({task:{status:'cancelled'}});
      if(String(url).endsWith('/images/generations')){
        process.send!('post');
        process.send!('post@'+Date.now());
        if(mode==='limited'&&project.id==='one'&&posts++===0)return Response.json({},{status:429,headers:{'Retry-After':'1'}});
        if(process.argv[3]==='hold')await accepted;
        if(process.argv[3]==='unknown')await new Promise(()=>{});
        await new Promise(resolve=>setTimeout(resolve,200));
        process.send!('returned');
        return Response.json({task:{id:'remote-'+process.pid+'-'+project.id}});
      }
      process.send!('get@'+Date.now());
      if(mode==='query429')return Response.json({},{status:429,headers:{'Retry-After':'1'}});
      if(mode==='query'||mode==='fault'||mode==='holdQuery'){
        if(mode==='holdQuery')await accepted;
        await new Promise(resolve=>setTimeout(resolve,300));
        process.send!('end@'+Date.now());
        if(mode==='fault')throw Error('offline');
      }
      if(process.argv[3]==='late'){
        process.send!('reading');
        await gate;
        return Response.json({task:{status:'running'}});
      }
      return Response.json({task:{status:'succeeded',output:{url:'https://cdn.example/image.png'}}});
    }
  });
  process.on('message',async({cmd,id,conn='relay'})=>{
    try{
      if(cmd==='perf'){
        const perf=await service.getWorkflowPerformance({projectId:id,minutes:5,...(conn!=='relay'?{connectionId:conn}:{})});
        return process.send!({status:'visible',id,perf});
      }
      if(cmd==='original'){
        const job=(await jobs.load(id))!;
        const status=await service.checkOriginalVideo({projectId:job.projectId,nodeId:job.nodeId,jobId:id});
        return process.send!({status,id});
      }
      if(cmd==='policy'){
        const run=(await service.getWorkflow(runId))!;
        await service.controlWorkflow({type:'policy',connectionId:conn,perMinute:Number(id),adaptive:false,
          runId,projectId:run.projectId,baseRevision:run.baseRevision,sequence:run.sequence!});
        return process.send!('configured');
      }
      if(cmd==='stop'){await service.stopWorkflow(runId);return;}
      if(cmd==='accept')return accept();
      if(cmd==='release')return release();
      if(cmd==='read'||cmd==='cancel'||cmd==='poll'){
        const job=await (cmd==='read'?jobs.load(id):cmd==='cancel'?service.cancelJob(id):service.pollJob(id));
        return process.send!({status:job?.status,id});
      }
      project.id=id;node.providerBinding!.connectionId=conn;
      if(cmd==='video'){
        node.capabilityId='video.generate';
        node.providerBinding={connectionId:conn,modelId:'mock-video',operationId:'video.generate'};
      }
      if(cmd==='canvas'){
        const run=await service.startWorkflow({project,approvedNodeIds:[node.id]});
        runId=run.id;process.send!('queued');
        const done=async()=>{
          const current=await service.getWorkflow(run.id);
          if(current&&['failed','paused','succeeded','stopped'].includes(current.status))
            process.send!({status:current.status});
          else setTimeout(done,40);
        };
        await done();
      }else{
        const job=await service.submitNode(project,node.id);
        process.send!({status:job.status,id:job.id});
      }
    }catch(e){process.send!({status:'rejected',reason:String(e)});}
  });
  process.send!('ready');
}
void boot();
