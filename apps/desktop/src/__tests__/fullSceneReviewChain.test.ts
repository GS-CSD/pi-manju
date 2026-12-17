// @vitest-environment node
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { applyProjectPatch, createEmptyVideoProject, createVideoStudioCapabilityRegistry, sceneReviewContextKey } from '@jarvis/runtime/videoStudio/browser';
import { createStudioAgentService } from '../agent/agentService';
import { createPiStudioTools } from '../agent/pi/tools';
import { fullSceneReviewReply } from '../renderer/videoStudio/modeling/fullSceneReview';
import { gatewayPngFixture } from './fixtures/gatewayPng';

const runtime=process.env.PI_TEST_RUNTIME_ROOT??join(homedir(),'.local/share/pi-node/current');
const sdkPath=runtime+'/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
const nativeInstalled=existsSync(sdkPath)&&existsSync(runtime+'/bin/node');

it.skipIf(!nativeInstalled)('real Codex Chat bridge retains three images and complete source through node-read, draft, receipt and explicit apply',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'full-scene-review-chain-'));
  const project=createEmptyVideoProject({id:'review_chain',title:'Full review chain',prompt:'保留完整场景，只修正实际图像中的问题',initialRevisionId:'r1',createdAt:'2026-12-07T00:00:00Z'});
  project.brief={...project.brief,objective:'保留完整场景，只修正实际图像中的问题',constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]};
  const sourceMarkers=Array.from({length:600},(_,i)=>`SCENE_SOURCE_ROW_${String(i).padStart(4,'0')}`);
  // Unique realistic code/CJK rows exceed Codex's default tool-output token budget;
  // repeated filler and head/tail checks do not detect middle truncation.
  const script='import bpy\n# https://example.invalid/source-not-a-request\n'+sourceMarkers.map((marker,i)=>`# ${marker} 原始几何材质灯光与相机动画完整保留\nbpy.context.scene["${marker}"] = ${i}.125\n`).join('');
  const plan={version:2,kind:'blender-program',title:'Authored scene',script,durationSeconds:8,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
  project.graph.nodes.push({id:'scene',title:'Scene',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},params:{modelingPlan:plan,keep:'not changed'},inputs:{},status:'draft',approval:'required',outputAssetIds:[]});
  const request='请复核本次实际三帧并修正当前节点，保留原始brief。';
  const nextScript=script+'# corrected terrain based on actual frames\n';
  const proposal={baseRevision:'r1',summary:'修正地形衔接',affectedNodeIds:['scene'],missingInputs:[],operations:[{type:'setBrief',brief:project.brief,sourceRequest:request},{type:'setNodeParams',nodeId:'scene',params:{...project.graph.nodes[0].params,modelingPlan:{...plan,script:nextScript}}}]};
  const images=Array.from({length:3},()=> 'data:image/png;base64,'+gatewayPngFixture(4,2).toString('base64'));
  const imageCounts:number[]=[],toolNames:string[][]=[];
  let missingSourceMarkers:string[]=[];
  let rounds=0;
  const server=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);rounds++;
    let count=0;function walk(x:unknown){if(x&&typeof x==='object'){if((x as {type:string}).type==='image_url')count++;for(const value of Object.values(x))walk(value);}}walk(body.messages);
    imageCounts.push(count);toolNames.push(body.tools.map((t:any)=>t.function.name));
    const name=rounds===1?'studio_node_get':'studio_canvas_draft';
    const args=rounds===1?{nodeId:'scene'}:{proposalJson:JSON.stringify(proposal)};
    const delta=rounds<3?{role:'assistant',tool_calls:[{index:0,id:'call_'+rounds,type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:JSON.stringify({kind:'clarification',message:'已根据真实三帧提交同节点待审阅修改；未执行程序。'})};
    if(rounds===2){
      const nodeOutput=body.messages.filter((m:any)=>m.role==='tool').map((m:any)=>JSON.stringify(m.content)).join('\n');
      missingSourceMarkers=sourceMarkers.filter(marker=>!nodeOutput.includes(marker));
    }
    if(rounds===3)expect(JSON.stringify(body.messages)).toContain('corrected terrain based on actual frames');
    const event=(delta:unknown,finish_reason:string|null)=>'data: '+JSON.stringify({id:'chat_'+rounds,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n';
    res.writeHead(200,{'content-type':'text/event-stream'});res.end(event(delta,null)+event({},rounds<3?'tool_calls':'stop')+'data: [DONE]\n\n');
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const port=(server.address() as {port:number}).port;
  const tools=createPiStudioTools({projects:{get:async()=>({project})},providers:{listProviderConnections:async()=>[],listModels:async()=>[]}} as unknown as Parameters<typeof createPiStudioTools>[0]);
  const service=createStudioAgentService({directory,tools,workerPath:join(process.cwd(),'apps/desktop/scripts/agent/pi/worker.mjs'),sdkPath,nodeExecutable:runtime+'/bin/node',timeoutMs:15000,
    getGptConnections:async()=>[{provider:'studio-mock',name:'Local fake inference',api:'openai-completions',baseUrl:`http://127.0.0.1:${port}/v1`,apiKey:'local-fake-key',models:['gpt-6.2-sol']}]
  });
  try{
    const before=JSON.stringify(project);
    const reply=await service.ask({requestId:'native_review',project,request,selectedNodeId:'scene',imageDataUrls:images,modelingIteration:true,engine:'codex',model:{provider:'studio-mock',id:'gpt-6.2-sol'},thinkingLevel:'high'});
    expect(imageCounts).toEqual([3,3,3]);expect(rounds).toBe(3);
    expect(missingSourceMarkers).toEqual([]);
    for(const names of toolNames){expect(names).toEqual(expect.arrayContaining(['studio_node_get','studio_canvas_draft']));expect(names).not.toContain('exec');expect(names).not.toContain('exec_command');}
    expect(reply).toMatchObject({engine:'codex',provider:'studio-mock',model:'gpt-6.2-sol'});
    const accepted=fullSceneReviewReply(project,{request,reply,job:{id:'run',projectId:project.id,nodeId:'scene',baseRevision:'r1',planHash:'bound-by-host',contextKey:sceneReviewContextKey(project,'scene'),status:'succeeded',createdAt:'now',updatedAt:'now',review:{requestId:'native_review',status:'completed',createdAt:'now'}}});
    expect(accepted.kind).toBe('proposal');expect(JSON.stringify(project)).toBe(before);
    if(accepted.kind!=='proposal')throw Error('Host did not retain the trusted draft');
    const changed=applyProjectPatch(project,accepted.proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'r2',now:'2026-12-07T00:01:00Z'}).project;
    expect(changed.graph.nodes).toHaveLength(1);expect(changed.graph.nodes[0].params).toEqual({keep:'not changed',modelingPlan:{...plan,script:nextScript}});
    expect(changed.brief).toEqual(project.brief);
  }finally{service.dispose();tools.approvals.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await rm(directory,{recursive:true,force:true});}
},20000);
