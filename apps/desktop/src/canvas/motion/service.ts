import {fork} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,readdir,stat,access} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {threeMotionHtml,threeSceneSize} from '../scene/threeProgram';
import {threeSceneSchema,sceneReviewContext,motionSequence,applyProjectPatch,createVideoStudioCapabilityRegistry,type VideoProject,type StudioAsset,type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import type {StoredStudioProject,SaveStoredProjectInput} from '../../projectDatabase';
import type {MotionRenderTask,MotionRenderStart,MotionTaskRef} from './types';
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/);
const refSchema=z.object({projectId:id,taskId:id.optional()}).strict();
const startSchema=z.object({projectId:id,nodeId:id,baseRevision:id,requestId:id}).strict();
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
function source(project:VideoProject,nodeId:string) {
  const node=project.graph.nodes.find(n=>n.id===nodeId);
  if(node?.capabilityId==='model.generate'){
    const program=threeSceneSchema.parse(node.params.modelingPlan);
    if(node.jobId||['running','queued','retrying','paused'].includes(node.status))throw Error('建模节点仍有进行中的任务');
    return {batch:{title:program.title,durationSeconds:program.durationSeconds,shots:[{program,nodeId,startSeconds:0}]},
      ...threeSceneSize(program),fps:program.fps,goals:sceneReviewContext(project,nodeId).goals};
  }
  return {batch:motionSequence(project,nodeId),width:project.renderSettings.width,height:project.renderSettings.height,fps:24};
}
export function motionSourceHash(project:VideoProject,nodeId:string){return hash(JSON.stringify(source(project,nodeId)));}
function stillCurrent(project:VideoProject,task:MotionRenderTask){
  try{return motionSourceHash(project,task.nodeId)===task.sourceHash;}catch{return false;}
}
export type MotionWorkerInput={directory:string;script:string;signal:AbortSignal;progress:(value:number,message:string)=>void};
export async function runMotionWorker(input:MotionWorkerInput):Promise<void>{
  await new Promise<void>((resolve,reject)=>{
    const child=fork(input.script,[path.join(input.directory,'input.json')],{cwd:input.directory,detached:process.platform!=='win32',execArgv:['--max-old-space-size=256'],env:{PATH:process.env.PATH??'',HOME:path.join(input.directory,'home'),TMPDIR:path.join(input.directory,'tmp'),LANG:'en_US.UTF-8'},stdio:['ignore','ignore','ignore','ipc']});
    let failure='',killTimer:ReturnType<typeof setTimeout>|undefined;
    const stop=(reason:string)=>{if(failure)return;failure=reason;child.kill('SIGTERM');killTimer=setTimeout(()=>{try{process.platform==='win32'?child.kill('SIGKILL'):process.kill(-child.pid!,'SIGKILL');}catch{}},4000);};
    const abort=()=>stop('后台渲染已取消');input.signal.addEventListener('abort',abort,{once:true});if(input.signal.aborted)abort();
    const timeout=setTimeout(()=>stop('后台渲染超过10分钟上限'),600000);
    child.on('message',(value:any)=>{
      if(value?.type==='failed' && ['settings','browser','sandbox','renderFrame','encoding'].includes(value.stage))
        failure ||= '后台渲染失败，失败阶段为 '+value.stage;
      if(value?.type==='progress'&&Number.isFinite(value.progress)&&typeof value.message==='string')input.progress(Math.min(.99,Math.max(0,value.progress)),value.message.slice(0,200));});
    const finish=(error?:Error)=>{clearTimeout(timeout);if(killTimer)clearTimeout(killTimer);input.signal.removeEventListener('abort',abort);error?reject(error):resolve();};
    child.once('error',()=>finish(Error('无法启动后台渲染器')));child.once('close',code=>finish(failure||code!==0?Error(failure||'后台渲染失败；请检查 renderFrame 函数、Chrome 沙箱或视频编码器'):undefined));
  });
}
export function createMotionRenderService(options:{testThree?:import('../scene/threeSmoke').ThreeSmoke;directory:string;script:string;getProject(id:string):Promise<StoredStudioProject|undefined>;saveProject(input:SaveStoredProjectInput):Promise<StoredStudioProject>;run?:typeof runMotionWorker;chromium?:string;ffmpeg?:string}){
  const active=new Map<string,{task:MotionRenderTask;controller:AbortController;done:Promise<void>;settling:boolean}>();
  let reserved=false;
  // A single host owns export creation. Cache IDs only, never stale task state.
  const latestByProject = new Map<string,string>();
  const directory=(projectId:string,taskId:string)=>path.join(options.directory,projectId,taskId);
  async function persist(task:MotionRenderTask){const dir=directory(task.projectId,task.id);await mkdir(dir,{recursive:true});const temp=path.join(dir,`task-${randomUUID()}.tmp`);await writeFile(temp,JSON.stringify(task));await rename(temp,path.join(dir,'task.json'));}
  async function read(projectId:string,taskId:string){
    if(!taskId.startsWith('motion_'))throw Error('无效后台任务');
    try{const task=JSON.parse(await readFile(path.join(directory(projectId,taskId),'task.json'),'utf8')) as MotionRenderTask;
      if(task.projectId!==projectId||task.id!==taskId)throw Error('无效后台任务');
      if(task.status==='running'&&!active.has(taskId)){
        const stored=await options.getProject(projectId);const final=Object.values(stored?.project.assetIndex??{}).find(a=>a.provenance.nodeId===`${taskId}_output`&&a.provenance.params?.sourceHash===task.sourceHash);
        if(final){task.status='succeeded';task.progress=1;task.outputAssetId=final.id;task.outputNodeId=`${taskId}_output`;task.resultRevision=stored!.project.headRevision;task.message='已恢复后台完成记录';}
        else{task.status='interrupted';task.message='本地服务曾停止，任务已中断；不会自动重放';}await persist(task);}return task;
    }catch(error:any){if(error.code==='ENOENT')return undefined;throw error;}
  }
  async function get(raw:MotionTaskRef):Promise<MotionRenderTask|undefined>{const input=refSchema.parse(raw);if(input.taskId)return structuredClone(active.get(input.taskId)?.task.projectId===input.projectId?active.get(input.taskId)!.task:await read(input.projectId,input.taskId));
    const {projectId} = input;
    const running = [...active.values()].find(entry => entry.task.projectId === projectId);
    if (running) return structuredClone(running.task);
    const cached = latestByProject.get(projectId);
    if (cached) {
      const task = await read(projectId, cached);
      if (task) return task;
      latestByProject.delete(projectId);
    }
    const rows = await readdir(path.join(options.directory,projectId), {withFileTypes:true})
      .catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const ids = rows.filter(row => row.isDirectory() && /^motion_[a-f0-9]{32}$/.test(row.name)).map(row => row.name);
    let newest: MotionRenderTask | undefined;
    for (let i = 0; i < ids.length; i += 8) {
      const tasks = await Promise.all(ids.slice(i,i+8).map(taskId => get({projectId,taskId})));
      for (const task of tasks) if (task && (!newest || task.createdAt > newest.createdAt)) newest = task;
    }
    // Another request can start a render during the cold directory scan.
    if (latestByProject.has(projectId)) return get({projectId,taskId:latestByProject.get(projectId)});
    if (newest) latestByProject.set(projectId, newest.id);
    return newest;
  }
  async function complete(task:MotionRenderTask,snapshot:VideoProject){
    const {batch,width,height,fps}=source(snapshot,task.nodeId),dir=directory(task.projectId,task.id);
    const three=batch.shots[0].program.kind==='three-program';
    const media=z.object({file:z.string(),frames:z.number().int().positive(),durationSeconds:z.number().positive(),bytes:z.number().int().positive().max(128*1024*1024),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
    const result=z.object({shots:z.array(media).length(batch.shots.length),final:media}).strict().parse(JSON.parse(await readFile(path.join(dir,'result.json'),'utf8')));
    const rows=[...result.shots,result.final];const assets:StudioAsset[]=[];
    for(let i=0;i<rows.length;i++){
      const row=rows[i],filename=i<batch.shots.length?`shot-${i+1}.mp4`:'final.mp4';if(row.file!==filename)throw Error('产物文件不匹配');
      const file=path.join(dir,filename),info=await stat(file);if(info.size!==row.bytes||info.size>128*1024*1024)throw Error('产物大小不匹配');const bytes=await readFile(file);if(hash(bytes)!==row.sha256||bytes.toString('ascii',4,8)!=='ftyp')throw Error('产物校验失败');
      const expected=i<batch.shots.length?Math.round((batch.shots[i].startSeconds+batch.shots[i].program.durationSeconds)*fps)-Math.round(batch.shots[i].startSeconds*fps):Math.round(batch.durationSeconds*fps);
      if(row.frames!==expected||Math.abs(row.durationSeconds-expected/fps)>1e-6)throw Error('产物帧数不匹配');
      if(three){
        // The only shot and the final movie contain the same frames. Publish one asset.
        if(i===0)continue;
        const plan=batch.shots[0].program;
        assets.push({id:`${task.id}_three`,name:`${plan.title} · Three.js MP4`,kind:'video',
          uri:`/api/jarvis/studio-media/${task.projectId}/${task.id}/final.mp4`,mimeType:'video/mp4',width,height,
          durationSeconds:row.durationSeconds,checksum:row.sha256,createdAt:new Date().toISOString(),
          provenance:{source:'generated',nodeId:`${task.id}_output`,parentAssetIds:[],params:{
            renderEngine:'headless-threejs-ffmpeg',taskId:task.id,sourceHash:task.sourceHash,sourceNodeId:task.nodeId,
            sourceRevision:task.sourceRevision,sourceSha256:hash(JSON.stringify(plan)),fps,frames:row.frames,modelingPlan:JSON.parse(JSON.stringify(plan))
          }}});
        continue;
      }
      assets.push({id:`${task.id}_${i}`,name:i<batch.shots.length?batch.shots[i].program.title:`${batch.title} · 后台合成`,kind:'video',uri:`/api/jarvis/studio-media/${task.projectId}/${task.id}/${filename}`,mimeType:'video/mp4',width,height,durationSeconds:row.durationSeconds,checksum:row.sha256,createdAt:new Date().toISOString(),provenance:{source:'generated',nodeId:i<batch.shots.length?batch.shots[i].nodeId:`${task.id}_output`,parentAssetIds:i<batch.shots.length?[]:assets.map(a=>a.id),params:{renderEngine:'headless-canvas-ffmpeg',taskId:task.id,sourceHash:task.sourceHash,...(i<batch.shots.length?{sourceSha256:hash(JSON.stringify(batch.shots[i].program))}:{shots:batch.shots.map((shot,j)=>({nodeId:shot.nodeId,assetId:assets[j].id,sourceSha256:hash(JSON.stringify(shot.program)),videoSha256:assets[j].checksum!,frames:result.shots[j].frames}))})}}});
    }
    const final=assets.at(-1)!;
    for(let attempt=0;attempt<3;attempt++){
      const stored=await options.getProject(task.projectId);if(!stored||!stillCurrent(stored.project,task)){task.status='stale';task.message='源码或输出设置已改变，旧成片保留在任务目录，未回填';return;}
      const nodeId=`${task.id}_output`;if(stored.project.assetIndex[final.id]){task.outputAssetId=final.id;task.outputNodeId=nodeId;task.resultRevision=stored.project.headRevision;return;}
      const operations:ProjectOperation[]=[...assets.map(asset=>({type:'upsertAsset' as const,asset})),{type:'addNode',node:{id:nodeId,title:final.name,capabilityId:'asset.import',capabilityVersion:'1',position:{x:Math.max(0,...stored.project.graph.nodes.map(n=>n.position.x))+440,y:100},inputs:{},params:{assetIds:[final.id]},status:'succeeded',approval:'approved',outputAssetIds:[final.id]}}];
      const next=applyProjectPatch(stored.project,{baseRevision:stored.project.headRevision,summary:three?'Three.js 后台逐帧导出完成':'后台代码动画合成完成',operations,affectedNodeIds:[nodeId],missingInputs:[]},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:randomUUID(),now:new Date().toISOString()}).project;
      try{const saved=await options.saveProject({project:next,expectedVersion:stored.version});task.resultRevision=saved.project.headRevision;task.outputAssetId=final.id;task.outputNodeId=nodeId;return;}catch(error:any){if(error.code!=='PROJECT_CONFLICT'||attempt===2)throw error;}
    }
  }
  return {get,isBusy:()=>reserved||active.size>0,
    async start(raw:MotionRenderStart){const input=startSchema.parse(raw);if(reserved)throw Error('后台渲染器忙');reserved=true;
      try{
        const taskId='motion_'+hash(input.projectId+':'+input.requestId).slice(0,32);const previous=await get({projectId:input.projectId,taskId});if(previous)return previous;
        if(active.size)throw Error('已有后台渲染任务，请等待或取消');
        const stored=await options.getProject(input.projectId);if(!stored||stored.project.headRevision!==input.baseRevision)throw Error('请先保存当前项目后再启动后台导出');
        const snapshot=stored.project,{batch,width,height,fps}=source(snapshot,input.nodeId);
        if(!Number.isInteger(width)||!Number.isInteger(height)||width%2||height%2||width*height>1920*1080)throw Error('后台导出要求偶数尺寸，最高1080p');
        const chromium=options.chromium||process.env.JARVIS_MOTION_CHROMIUM_EXECUTABLE||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':process.platform==='linux'?'/usr/bin/chromium':undefined);
        if(!options.run){if(!chromium)throw Error('请配置宿主 Chromium 路径');await access(chromium);}
        const dir=directory(input.projectId,taskId);await mkdir(path.join(dir,'home'),{recursive:true});await mkdir(path.join(dir,'tmp'),{recursive:true});
        const shots=await Promise.all(batch.shots.map(async shot=>{
          const {program,startSeconds}=shot;
          const html=program.kind==='three-program'
            ? threeMotionHtml(program,await readFile(path.resolve(path.dirname(options.script),'../dist/renderer/runtime/three-sandbox.js'),'utf8'))
            : program.html;
          return {html,startSeconds,durationSeconds:program.durationSeconds};
        }));
        await writeFile(path.join(dir,'input.json'),JSON.stringify({output:dir,chromium,ffmpeg:options.ffmpeg||process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE,width,height,fps,shots}));
        const now=new Date().toISOString(),task:MotionRenderTask={id:taskId,projectId:input.projectId,nodeId:input.nodeId,sourceRevision:input.baseRevision,sourceHash:motionSourceHash(snapshot,input.nodeId),status:'running',progress:0,message:'后台渲染已启动',createdAt:now,updatedAt:now};
        const controller=new AbortController();const entry={task,controller,done:Promise.resolve(),settling:false};active.set(task.id,entry);
        try{await persist(task);latestByProject.set(task.projectId,task.id);}catch(error){active.delete(task.id);throw error;}
        entry.done=(async()=>{
          let checkFailure='';
          try{
            const program=batch.shots[0].program;
            if(program.kind==='three-program'&&options.testThree){
              task.message='正在试渲首、中、末三帧';
              const check=await options.testThree(program,controller.signal);
              controller.signal.throwIfAborted();
              if(!check.ok){
                checkFailure='Three.js 试渲未通过。'+check.reason+(check.repairable?' 可在场景面板修复并复测。':'');
                throw Error('THREE_CHECK_FAILED');
              }
            }
            await (options.run??runMotionWorker)({directory:dir,script:options.script,signal:controller.signal,progress:(progress,message)=>{task.progress=progress;task.message=message;task.updatedAt=new Date().toISOString();}});controller.signal.throwIfAborted();entry.settling=true;task.message="成片渲染完成，正在保存项目";await complete(task,snapshot);if(task.status==='running'){task.status='succeeded';task.progress=1;task.message='后台成片已保存并回填项目';}}catch{task.status=controller.signal.aborted?'cancelled':'failed';task.message=controller.signal.aborted?'后台导出已取消':checkFailure||'后台渲染失败，请检查 renderFrame、浏览器沙箱与编码器';}finally{task.updatedAt=new Date().toISOString();try{await persist(task);}finally{active.delete(task.id);}}})();void entry.done.catch(()=>{});return structuredClone(task);
      }finally{reserved=false;}
    },
    async cancel(raw:MotionTaskRef){const input=refSchema.parse(raw);if(!input.taskId)throw Error('取消需要指定任务');const entry=active.get(input.taskId);if(entry&&entry.task.projectId===input.projectId){if(!entry.settling)entry.controller.abort();await entry.done;}return get(input);}
  };
}
