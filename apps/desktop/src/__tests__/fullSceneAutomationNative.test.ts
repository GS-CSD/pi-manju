// @vitest-environment node
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { createEmptyVideoProject, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { createProjectDatabase } from '../projectDatabase';
import { createPiStudioAgentService, locateSdk } from '../agent/pi/agentService';
import { createFullSceneService } from '../canvas/scene/fullSceneService';
import { createFullSceneAutomation } from '../canvas/scene/fullSceneAutomation';

const enabled=process.env.FULL_SCENE_AUTOMATION_SMOKE==='1'&&process.platform==='darwin'&&existsSync('/Applications/Blender.app/Contents/MacOS/Blender');
// No paid provider: the real SDK/Codex talks exclusively to this test's loopback model.
it.skipIf(!enabled)('Agent-selected settings, real isolated Blender repair, image tool results and MP4 share one native session',async()=>{
  const output=resolve('.scratch/full-blender-scene/automation-native-smoke',`run-${Date.now()}`);
  await mkdir(output,{recursive:true});const dir=await realpath(output);
  const db=createProjectDatabase(join(dir,'projects.sqlite'));
  const project=createEmptyVideoProject({id:'native_scene_loop',title:'Native scene loop',prompt:'修正当前立方体场景并交付一秒视频',initialRevisionId:'r1',createdAt:'2026-12-07T00:00:00Z'});
  const script=`import bpy
from mathutils import Vector
s=bpy.context.scene
s.render.engine='BLENDER_EEVEE_NEXT'
s.eevee.taa_render_samples=64
s.render.resolution_x=1280
s.render.resolution_y=720
s.render.resolution_percentage=100
s.render.fps=24
s.render.fps_base=1.0
s.frame_start=1
s.frame_end=24
s.world=bpy.data.worlds.new('World')
s.world.use_nodes=True
s.world.node_tree.nodes['Background'].inputs['Strength'].default_value=0.3
bpy.ops.mesh.primitive_cube_add()
mat=bpy.data.materials.new('Blue')
mat.diffuse_color=(0.05,0.3,0.7,1)
bpy.context.object.data.materials.append(mat)
bpy.ops.object.camera_add(location=(4,-6,3))
s.camera=bpy.context.object
s.camera.rotation_euler=(Vector((0,0,0))-s.camera.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.light_add(type='AREA',location=(2,-3,5))
bpy.context.object.data.energy=700
`;
  const plan={version:2,kind:'blender-program',title:'Cube',script,durationSeconds:1,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
  project.graph.nodes.push({id:'scene',title:'Cube',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},params:{modelingPlan:plan},inputs:{},status:'draft',approval:'required',outputAssetIds:[]});
  await db.save({project,expectedVersion:null});
  const worker=join(dir,'worker.mjs'),spawns=join(dir,'spawns');
  await writeFile(worker,`import {appendFile} from 'node:fs/promises';await appendFile(${JSON.stringify(spawns)},'worker\\n');await import(${JSON.stringify(pathToFileURL(resolve('apps/desktop/scripts/agent/pi/worker.mjs')).href)});`);
  let phase='inspect',step=0,currentHash='',imageCount=0,observedDiagnostic=false,observedConfiguration=false;
  const errors:unknown[]=[];
  const server=createServer(async(req,res)=>{
    try{
      let text='';for await(const chunk of req)text+=chunk;
      const body=JSON.parse(text);expect(req.url).toBe('/v1/chat/completions');
      const outputs=body.messages.filter((m:any)=>m.role==='tool');
      // Codex includes its native image notices alongside text in image tool outputs.
      const value=outputs.length&&phase!=='accept'&&phase!=='final'?JSON.parse(outputs.at(-1).content):undefined;
      let name='',args:Record<string,string>={};
      switch(phase){
        case 'inspect':name='inspect';phase='configure';break;
        case 'configure': {
          expect(value.settingsMode).toBe('agent');expect(value.renderConstraints).toBeUndefined();expect(value.settingsDecision.canConfigure).toBe(true);
          const source=value.node.params.modelingPlan.script;
          expect(source).toContain("s.render.engine='BLENDER_EEVEE_NEXT'");
          const samples=/s\.eevee\.taa_render_samples=(\d+)/.exec(source);expect(samples).not.toBeNull();
          currentHash=value.planHash;name='configure';args={renderConstraintsJson:JSON.stringify({engine:'BLENDER_EEVEE',samples:Number(samples![1])})};phase='execute_bad';break;
        }
        case 'execute_bad':expect(value.renderConstraints).toEqual({engine:'BLENDER_EEVEE',samples:64});observedConfiguration=true;name='execute';phase='wait_bad';break;
        case 'wait_bad':name='wait';phase='after_bad';break;
        case 'after_bad':
          if(value.status==='running'){name='wait';break;}
          expect(value.status).toBe('failed');expect(value.diagnostic.exception).toBe('TypeError');observedDiagnostic=true;
          name='edit_source';args={planHash:currentHash,editsJson:JSON.stringify([{oldText:"s.render.engine='BLENDER_EEVEE_NEXT'",newText:"s.render.engine='BLENDER_EEVEE'"}])};phase='execute_good';break;
        case 'execute_good':currentHash=value.planHash;name='execute';phase='wait_good';break;
        case 'wait_good':name='wait';phase='after_good';break;
        case 'after_good':
          if(value.status==='running'){name='wait';break;}
          expect(value.status).toBe('succeeded');name='capture';phase='accept';break;
        case 'accept':
          imageCount=body.messages.flatMap((m:any)=>Array.isArray(m.content)?m.content:[]).filter((p:any)=>p.type==='image_url').length;
          expect(imageCount).toBe(3);name='accept';args={note:'实际三帧立方体、蓝色材质及相机画面可见，仅抽样复核'};phase='export';break;
        case 'export':name='export';phase='wait_movie';break;
        case 'wait_movie':name='wait';phase='after_movie';break;
        case 'after_movie':
          if(value.movie.status==='running'){name='wait';break;}
          expect(value.movie.status).toBe('succeeded');name='complete';phase='final';break;
        case 'final':break;
        default:throw Error('Invalid fixture phase');
      }
      const delta=name?{role:'assistant',tool_calls:[{index:0,id:'scene_call_'+step,type:'function',function:{name:'studio_scene_'+name,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:'真实任务完成，未另开会话。'};
      step++;res.writeHead(200,{'content-type':'text/event-stream'});
      for(const choice of [{delta,finish_reason:null},{delta:{},finish_reason:name?'tool_calls':'stop'}])res.write('data: '+JSON.stringify({id:'scene_reply_'+step,model:body.model,choices:[{index:0,...choice}]})+'\n\n');
      res.end('data: [DONE]\n\n');
    }catch(e){errors.push(e);res.writeHead(500).end();}
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const port=(server.address() as {port:number}).port;
  const pi=createPiStudioAgentService({directory:join(dir,'agent'),workerPath:worker,sdkPath:await locateSdk(),nodeExecutable:process.execPath,engineMode:'auto',getGptConnections:async()=>[{provider:'studio-fixture',name:'Loopback fixture',api:'openai-completions',baseUrl:`http://127.0.0.1:${port}/v1`,apiKey:'local-fixture',models:['gpt-5.4']}]});
  const scenes=createFullSceneService({directory:join(dir,'outputs'),getProject:async id=>(await db.get(id))?.project,cancelReview:id=>pi.cancel(id)});
  const auto=createFullSceneAutomation({directory:join(dir,'outputs'),getProject:id=>db.get(id),saveProject:input=>db.save(input),scenes,isAgentBusy:()=>pi.isBusyForDeletion()||scenes.isBusy(),runAgent:(input,scope)=>pi.ask(input,scope),cancelAsk:id=>pi.cancel(id)});
  let taskId='';
  try{
    const task=await auto.start({projectId:project.id,nodeId:'scene',baseRevision:'r1',planHash:createHash('sha256').update(sceneReviewPlanKey(plan)).digest('hex'),engine:'codex',model:{provider:'studio-fixture',id:'gpt-5.4'},settingsMode:'agent',confirmedExecution:true,confirmedImageInput:true,confirmedAutoApply:true,policy:{maxToolCalls:32,maxRepairs:2,maxDurationMs:300000}});
    taskId=task.id;
    let result=task;
    for(let i=0;i<285&&(result.status==='running'||result.settling||auto.isBusy());i++){await new Promise(r=>setTimeout(r,1000));result=(await auto.get({projectId:project.id,taskId:task.id}))!;}
    expect(errors).toEqual([]);expect(result.error).toBeUndefined();expect(result.status).toBe('completed');expect(result.repairs).toBe(1);expect(result.modelCalls).toBe(step);expect(result.modelCalls).toBeLessThanOrEqual(result.policy.maxToolCalls+1);expect(observedDiagnostic).toBe(true);expect(observedConfiguration).toBe(true);expect(imageCount).toBe(3);
    expect(result).toMatchObject({settingsMode:'agent',renderConstraints:{engine:'BLENDER_EEVEE',samples:64},settling:false});expect(auto.isBusy()).toBe(false);
    expect(result.lastRun!.renderSettings).toMatchObject({engine:'BLENDER_EEVEE',samples:64});
    expect((await readFile(spawns,'utf8')).match(/worker/g)).toHaveLength(1);
    const saved=(await db.get(project.id))!;expect(saved.project.brief).toEqual(project.brief);
    expect(saved.project.graph.nodes[0].params.modelingPlan).toEqual({...plan,script:script.replace("'BLENDER_EEVEE_NEXT'","'BLENDER_EEVEE'")});
    const movie=result.lastRun!.movie!;expect(movie.status).toBe('succeeded');expect(movie.evidence).toMatchObject({width:1280,height:720,frames:24,fps:24});
    const blend=await readFile(join(dir,'outputs',project.id,result.lastRun!.id,'scene.blend'));
    expect(createHash('sha256').update(blend).digest('hex')).toBe(movie.evidence!.inputBlendHash);
    await writeFile(join(dir,'verification.json'),JSON.stringify({scope:'real_sdk_native_codex_local_mock_model_real_sandbox',paidModelCalls:0,singleWorker:true,sourceRepairCount:result.repairs,actualImageInputs:imageCount,reservedModelRequests:result.modelCalls,toolCalls:result.toolCalls,settingsMode:result.settingsMode,sourceSelectedSettings:observedConfiguration,renderConstraints:result.renderConstraints,actualRenderSettings:result.lastRun!.renderSettings,task:result.id,video:movie.evidence,sourceBriefUnchanged:true},null,2)+'\n');
    console.log('Full native scene loop evidence:',dir);
  }finally{
    if(taskId)await auto.cancel({projectId:project.id,nodeId:'scene',taskId}).catch(()=>{});
    pi.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));
    // Keep the real scene/video and verification receipt; these are not the user's comparison scene.
  }
},310000);
