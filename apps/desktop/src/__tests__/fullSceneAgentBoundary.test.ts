// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createStudioAgentService } from '../agent/agentService';
import { gatewayPngFixture } from './fixtures/gatewayPng';

it('passes full Blender source and three rendered frames through the real Agent entry before inference', async () => {
  const directory=await mkdtemp(join(tmpdir(),'full-scene-agent-entry-'));
  const workerPath=join(directory,'worker.mjs');
  await writeFile(workerPath,`let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);process.stdout.write(JSON.stringify({type:'result',engine:input.engine,model:input.model,toolCalls:0,text:JSON.stringify({kind:'clarification',message:JSON.stringify({images:input.imageDataUrls?.length,iteration:input.modelingIteration,nodeId:input.selectedNodeId})})})+'\\n');`);
  let requests=0,imageCount=0;
  const protocol=process.env.FULL_SCENE_REVIEW_PROTOCOL==='chat'?'openai-completions':'openai-responses';
  const server=createServer(async(req,res)=>{
    let source='';for await(const chunk of req)source+=chunk;
    requests++;
    const body=JSON.parse(source);
    function count(value:unknown){if(value&&typeof value==='object'){if(['input_image','image_url'].includes((value as {type:string}).type))imageCount++;for(const item of Object.values(value))count(item);}}
    count(body);
    const text=JSON.stringify({kind:'clarification',message:'native three-image review received'});
    if(protocol==='openai-completions'){
      res.writeHead(200,{'content-type':'text/event-stream'});
      res.end('data: '+JSON.stringify({id:'chat_1',model:body.model,choices:[{index:0,delta:{role:'assistant',content:text},finish_reason:null}]})+'\n\ndata: '+JSON.stringify({id:'chat_1',model:body.model,choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');return;
    }
    const item={id:'msg_1',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text}]};
    const events=[{type:'response.created',response:{id:'resp_1',status:'in_progress',output:[]}},{type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress',content:[]}},{type:'response.output_text.delta',item_id:'msg_1',output_index:0,content_index:0,delta:text},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response:{id:'resp_1',status:'completed',output:[item]}}];
    res.writeHead(200,{'content-type':'text/event-stream'});res.end(events.map(e=>'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n').join(''));
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const port=(server.address() as {port:number}).port;
  const native=process.env.FULL_SCENE_NATIVE_AGENT_REVIEW==='1';
  const runtime=join(homedir(),'.local/share/pi-node/current');
  const service=createStudioAgentService({directory,workerPath:native?join(process.cwd(),'apps/desktop/scripts/agent/pi/worker.mjs'):workerPath,sdkPath:native?runtime+'/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js':'fake',nodeExecutable:native?runtime+'/bin/node':process.execPath,timeoutMs:12000,
    getGptConnections:async()=>[{provider:'studio-config-252ff9e5451dd48c8804',name:'Local mock only',baseUrl:`http://127.0.0.1:${port}/v1`,api:protocol,apiKey:'mock-review-only',models:['gpt-6.2-sol']}]
  });
  try{
    let project=createEmptyVideoProject({id:'full_review',title:'Full scene',prompt:'同一场景复核',createdAt:'2026-12-07T00:00:00Z',initialRevisionId:'r1'});
    project.graph.nodes.push({id:'scene',title:'Scene',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{modelingPlan:{version:2,kind:'blender-program',title:'Scene',script:'import bpy\n'+'# detail\n'.repeat(2000),durationSeconds:8,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}}},status:'draft',approval:'required',outputAssetIds:[]});
    let request='请复核宿主真实三帧，仅返回当前节点的待审阅修正。',nodeId='scene';
    const image='data:image/png;base64,'+gatewayPngFixture(4,2).toString('base64');
    let images=[image,image,image];
    if(process.env.FULL_SCENE_CAPTURED_REVIEW==='1'){
      project=JSON.parse(await readFile('output/gpt-sol-modeling-ab/studio-full/initial/project.json','utf8'));
      const root='apps/desktop/.jarvis-video-studio-preview/outputs/project_7bb41ef4-0f03-4b39-929b-a259f41d7d20/516081ed-126f-4bde-baea-d65e331da6c4';
      const record=JSON.parse(await readFile(join(root,'manifest.json'),'utf8'));
      project.headRevision=record.job.baseRevision;nodeId=record.job.nodeId;request=record.job.review.request;
      images=await Promise.all(['start.jpg','middle.jpg','end.jpg'].map(async name=>'data:image/jpeg;base64,'+(await readFile(join(root,name))).toString('base64')));
    }
    const reply=await service.ask({requestId:'full_scene_review',project,selectedNodeId:nodeId,request,imageDataUrls:images,engine:'codex',model:{provider:'studio-config-252ff9e5451dd48c8804',id:'gpt-6.2-sol'},thinkingLevel:'high',modelingIteration:true});
    if(native){expect(JSON.parse(reply.text).message).toBe('native three-image review received');expect(requests).toBe(1);expect(imageCount).toBe(3);}
    else expect(JSON.parse(JSON.parse(reply.text).message)).toEqual({images:3,iteration:true,nodeId});
    expect(reply).toMatchObject({engine:'codex',provider:'studio-config-252ff9e5451dd48c8804',model:'gpt-6.2-sol'});
  }finally{service.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await rm(directory,{recursive:true,force:true});}
},20000);
