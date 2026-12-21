import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readFile,writeFile,rm,lstat,readdir,realpath} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {LibTVError,libtvParams,seedanceReferenceLimit,bindPictureTokens,validatePictureTokens,type JsonObject} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioJob,VideoStudioJobRunnerDependencies} from '@jarvis/runtime/videoStudio/jobs';
import {readGeneratedImageBytes} from '../media/videoStudioLocalImages';
import {writePlayback} from '../media/playbackStore';
import {createPinnedProviderFetch} from '../../scripts/pinned-provider-fetch.mjs';
import {CliExit,json,type LibTVClient} from './client';

const digest=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][\w.-]{0,159}$/.test(v);
const fetchImage=createPinnedProviderFetch({publicMedia:true});
function imageType(bytes:Buffer){
  if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'png';
  if(bytes.subarray(0,3).toString('hex')==='ffd8ff')return 'jpeg';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'webp';
  throw new LibTVError('LibTV 只接收 PNG、JPEG 或 WebP 图片。');
}
async function reference(uri:string,outputs:string,project:string,checksum?:string){
  let bytes:Buffer;
  const limit=32*1024*1024;
  if(uri.startsWith('https://')){
    const response=await fetchImage(uri,{redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok||!response.body)throw new LibTVError('无法读取参考图。');
    const chunks:Uint8Array[]=[];let size=0;
    for await(const part of response.body as unknown as AsyncIterable<Uint8Array>){
      size+=part.byteLength;if(size>limit)throw new LibTVError('参考图超过 32 MB。');
      chunks.push(part);
    }
    bytes=Buffer.concat(chunks);
    if(checksum && digest(bytes)!==checksum)throw new LibTVError('参考图片内容已变化。');
  }else{
    if(!uri.startsWith('/api/jarvis/studio-image/')&&!uri.startsWith('file:'))throw new LibTVError('请先把参考图保存到当前项目。');
    bytes=await readGeneratedImageBytes(uri,outputs,project,limit,checksum);
  }
  return {bytes,ext:imageType(bytes)};
}
// CLI 1.2.1 may create the canvas but omit the top-level uuid. Resolve
// only the exact per-account project name, without the root-workspace filter
// (that filter can exclude a canvas that was just created at the root).
export async function resolveLibTVCanvas(cli:Pick<LibTVClient,'call'>,work:string,name:string){
  async function lookup(){
    const list=json(await cli.call(['project','list','--name',name,'-s','50'],work));
    if(!Array.isArray(list.projectMetaList)||list.total>50)throw new LibTVError('无法确认 LibTV 画布列表，请先核对已有画布。');
    const matches=list.projectMetaList.filter((row:{name?:string})=>row?.name===name);
    if(matches.length>1)throw new LibTVError('存在多个同名 LibTV 画布，未自动选择或新建。');
    if(!matches.length)return;
    const uuid=matches[0].uuid;
    if(!validId(uuid)||json(await cli.call(['project',uuid],work)).projectUuid!==uuid)
      throw new LibTVError('LibTV 画布核对失败，未提交生成。');
    return uuid;
  }
  const existing=await lookup();
  if(existing)return existing;
  const created=json(await cli.call(['project','create',name,'-w','0'],work));
  const uuid=created?.uuid??created?.projectUuid??created?.project?.uuid??created?.projectMeta?.uuid;
  if(validId(uuid))return uuid;
  const recovered=await lookup();
  if(!recovered)throw new LibTVError('未能确认新建画布，请先核查 LibTV，未提交生成。');
  return recovered;
}

function receiptPath(work:string,job:VideoStudioJob) {
  return path.join(work,'receipt-'+digest(job.id)+'.json');
}

async function downloadResult(cli:LibTVClient,outputs:string,job:VideoStudioJob,work:string,tmp:string,uuid:string,id:string) {
  const {projectId}=job;
  const out=path.join(tmp,'output');await mkdir(out);
  const download=['download','-p',uuid,'-n',id,'-o',out,'--watermark'];
  try{await cli.call([...download,'true'],work);}
  catch(error){
    if(!(error instanceof CliExit&&error.watermarkMismatch))throw error;
    // Only retry the download, never create/run. Server enforces membership.
    await cli.call([...download,'false'],work);
  }
  const names=await readdir(out);
  if(names.length!==1)throw Error('Expected one asset');
  const file=path.join(out,names[0]),info=await lstat(file);
  if(!info.isFile()||info.nlink!==1||!info.size||info.size>128*1024*1024)throw Error('Invalid asset');
  const bytes=await readFile(file),checksum=digest(bytes),remoteTaskId=uuid+':'+id;
  if(job.capabilityId==='video.generate'){
    const localVideoUri=await writePlayback(outputs,projectId,'mp4',(async function*(){yield bytes;})(),checksum);
    const uri=pathToFileURL(path.join(outputs,projectId,'playback',checksum+'.mp4')).href;
    return {remoteTaskId,output:{uri,localVideoUri,checksum,mimeType:'video/mp4'}};
  }
  const ext=imageType(bytes),folder=path.join(outputs,projectId,job.id);
  await mkdir(folder,{recursive:true,mode:0o700});
  if(await realpath(folder)!==path.join(await realpath(outputs),projectId,job.id))throw Error('Invalid output folder');
  const dest=path.join(folder,'image.'+ext);
  try{await writeFile(dest,bytes,{flag:'wx',mode:0o600});}
  catch(error){
    if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
    const info=await lstat(dest);
    if(!info.isFile()||info.nlink!==1||info.size!==bytes.length||digest(await readFile(dest))!==checksum)
      throw Error('Conflicting local output');
  }
  return {remoteTaskId,output:{uri:pathToFileURL(dest).href,checksum,mimeType:'image/'+ext}};
}

// Older builds only persisted the canvas UUID. Restrict legacy lookup to
// the first, standalone image submission that created this account's binding.
// Never scan other canvases or guess from a similar prompt or the newest node.
async function originalReceipt(cli:LibTVClient,job:VideoStudioJob,work:string,uuid:string) {
  try {return json(await readFile(receiptPath(work,job),'utf8'));}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  if(job.status!=='paused'||job.capabilityId!=='image.generate'||job.previousFrameId||!job.modelId)return;
  const info=await lstat(path.join(work,'canvas.json'));
  if(!info.isFile()||info.mtimeMs<Date.parse(job.createdAt)-1000||info.mtimeMs>Date.parse(job.updatedAt)+1000)return;
  const list=json(await cli.call(['node','list','-p',uuid],work));
  if(list?.projectUuid!==uuid || list.count!==1 || !Array.isArray(list.nodes) || list.nodes.length!==1)return;
  const item=list.nodes[0];
  if(item?.type!=='image' || !validId(item.id) || !/^studio-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(item.name))return;
  const spec=await cli.spec(job.connectionId,job.modelId);
  return {uuid,name:item.name,nodeKey:item.id,jobId:job.id,inputHash:job.inputHash,model:spec.name,legacy:true};
}

// Lookup is intentionally separate from creation: it has no path to --run,
// remote canvas creation, uploads or changes to the user's active project.
async function lookup(cli:LibTVClient,job:VideoStudioJob,prompt?:string) {
  const {connectionId,projectId}=job;
  if(!validId(projectId)||!validId(job.id)||!job.modelId)throw new LibTVError('LibTV 原任务标识无效。');
  const key=digest(JSON.stringify([connectionId,projectId]));
  const work=path.join(cli.root,key);
  await cli.check(connectionId);
  const missing=()=>new LibTVError('无法核对本次提交对应的 LibTV 节点，保持暂停，未重新生成。');
  try{
    if(await realpath(work)!==path.join(await realpath(cli.root),key))throw missing();
    const {uuid}=json(await readFile(path.join(work,'canvas.json'),'utf8'));
    if(!validId(uuid))throw missing();
    const receipt=await originalReceipt(cli,job,work,uuid);
    if(!receipt || receipt.uuid!==uuid||receipt.inputHash!==job.inputHash||receipt.jobId!==job.id||
      !validId(receipt.name)||!receipt.name.startsWith('studio-'))throw missing();
    const kind=job.capabilityId==='image.generate'?'image':'video';
    const result=json(await cli.call(['node',receipt.name,'-p',uuid],work));
    const data=result?.data,task=data?.taskInfo;
    if(!validId(result?.nodeKey)||data?.name!==receipt.name||data.type!==kind||
       data.params?.model!==receipt.model || typeof data.params?.prompt!=="string" ||
       (receipt.legacy && !prompt) || (prompt!==undefined && (receipt.sourcePromptHash ? digest(prompt)!==receipt.sourcePromptHash : data.params.prompt!==prompt)) ||
       (receipt.promptHash && digest(data.params.prompt)!==receipt.promptHash) ||
       (receipt.nodeKey && result.nodeKey!==receipt.nodeKey) ||
       (receipt.taskId && String(task?.taskId)!==receipt.taskId))throw missing();
    const status=[3,4].includes(Number(task?.status))?'failed' as const:
      Number(task?.status)===2 && task.loading!==true?'ready' as const:'pending' as const;
    return {status,work,uuid,id:result.nodeKey as string};
  }catch(error){
    if(error instanceof LibTVError)throw error;
    throw missing();
  }
}

export async function inspectLibTVJob(cli:LibTVClient,job:VideoStudioJob,firstPrompt?:string) {
  if(job.manifestId!=='studio-libtv-cli'||job.status!=='paused'||job.pauseReason!=='submission_outcome_unknown')
    throw new LibTVError('当前记录不是待核对的 LibTV 提交。');
  const {status}=await lookup(cli,job,firstPrompt);
  return {status};
}

export function createLibTVRecovery(cli:LibTVClient,outputs:string):NonNullable<VideoStudioJobRunnerDependencies['recoverLibTV']>{
  return async(job,variables)=>{
    const {status,work,uuid,id}=await lookup(cli,job,String(variables.prompt??'').trim());
    if(status==='failed')return {failed:true};
    if(status!=='ready')throw new LibTVError('LibTV 原任务尚未返回可下载结果，请稍后再核对。未重新生成。');
    await cli.check(job.connectionId);
    const tmp=await mkdtemp(path.join(work,'recover-'));
    try{return await downloadResult(cli,outputs,job,work,tmp,uuid,id);}
    catch{throw new LibTVError('LibTV 已完成，下载或本地保存未完成。可再次找回原结果，无需重新生成。');}
    finally{await rm(tmp,{recursive:true,force:true}).catch(()=>{});}
  };
}

export function createLibTVGenerator(cli:LibTVClient,outputs:string):NonNullable<VideoStudioJobRunnerDependencies['libtv']>{
  const locks=new Map<string,Promise<void>>();
  return async(job,variables)=>{
    const {projectId,modelId,connectionId}=job;
    if(!validId(projectId)||!validId(job.id)||!modelId)throw new LibTVError('LibTV 任务标识无效。');
    const spec=await cli.spec(connectionId,modelId);
    if(job.capabilityId!==spec.kind+'.generate')throw new LibTVError('LibTV 模型类型不匹配。');
    const prompt=String(variables.prompt??'').trim(),params=variables.params as JsonObject;
    if(/\{\{\s*Node\b/i.test(prompt))throw new LibTVError('请通过项目素材选择参考图，不要在提示词中引用远端节点。');
    if(!prompt||prompt.includes('\0')||Array.from(prompt).length>spec.maxLength)throw new LibTVError('请检查 LibTV 提示词长度。');
    const refs=new Map<string,string|undefined>();
    if(params.first_frame_url)refs.set(String(params.first_frame_url),undefined);
    if(params.reference_video_url||params.reference_audio_url)throw new LibTVError('LibTV CLI 当前只接收图片参考。');
    for(const item of Object.values(variables.inputs as JsonObject).flat()){
      if(!item||typeof item!=='object'||Array.isArray(item))continue;
      if(item.kind==='audio'||item.kind==='video')throw new LibTVError('LibTV CLI 当前只接收图片参考。');
      if(item.kind==='image')refs.set(String(item.uri),typeof item.checksum==='string'?item.checksum:undefined);
    }
    if(params.last_frame_url){
      if(refs.size!==1||params.image_mode==='reference_image'||refs.has(String(params.last_frame_url)))
        throw new LibTVError('尾帧需要一张独立首帧。');
      refs.set(String(params.last_frame_url),undefined);
    }
    const maximum=seedanceReferenceLimit(modelId)??14;
    if(refs.size>maximum)throw new LibTVError('一次最多可带 '+maximum+' 张参考图。');
    const ordered=validatePictureTokens(prompt,refs.size);
    if(ordered&&!seedanceReferenceLimit(modelId))throw new LibTVError('图片编号引用需要支持的 Seedance 多图模型。');
    const settings=libtvParams(spec,params,refs.size);
    const proof=job.startFrameCheck;
    if(proof){
      const first=((variables.inputs as JsonObject)?.image as JsonObject[])?.[0];
      if(proof.transport!=='libtv'||proof.assetId!==job.previousFrameId||first?.id!==proof.assetId||
        first?.uri!==refs.keys().next().value||first.checksum!==proof.checksum||
        !settings.some(s=>s==='modeType=frames2video'||s==='modeType=singleImage2video'))
        throw new LibTVError('LibTV 未正确绑定接续首帧，未提交。');
    }
    // Never inherit the user's active canvas or group. Serialize writes on
    // the same remote canvas, while different Studio projects remain independent.
    const key=digest(JSON.stringify([connectionId,projectId]));
    const prior=locks.get(key)??Promise.resolve();
    let release!:()=>void;
    const lock=new Promise<void>(resolve=>{release=resolve;});
    locks.set(key,lock);
    await prior;
    let tmp:string|undefined,started=false,terminalFailure=false;
    try{
      await cli.check(connectionId);
      const work=path.join(cli.root,key);
      await mkdir(work,{recursive:true,mode:0o700});
      if(await realpath(work)!==path.join(await realpath(cli.root),key))throw new LibTVError('LibTV 项目目录无效。');
      const staging=await mkdtemp(path.join(work,'job-'));
      tmp=staging;
      const files:string[]=[];
      // Prepare two inputs at a time. Keep upload order, in particular the
      // previous shot's tail at index 0. Drain writers before cleaning up.
      const inputs=[...refs];
      for(let offset=0;offset<inputs.length;offset+=2){
        const batch=await Promise.allSettled(inputs.slice(offset,offset+2).map(async([uri,hash],index)=>{
          const position=offset+index;
          const {bytes,ext}=await reference(uri,outputs,projectId,hash);
          if(proof && position===0 && digest(bytes)!==proof.checksum)throw new LibTVError('LibTV 上传前尾帧校验失败，未提交。');
          const file=path.join(staging,'ref-'+position+'.'+ext);
          await writeFile(file,bytes,{flag:'wx',mode:0o600});
          return file;
        }));
        for(const item of batch){
          if(item.status==='rejected')throw item.reason;
          files.push(item.value);
        }
      }
      const binding=path.join(work,'canvas.json');
      let uuid:string;
      try{uuid=JSON.parse(await readFile(binding,'utf8')).uuid;}
      catch(error){
        if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
        uuid=await resolveLibTVCanvas(cli,work,'pi-漫剧 '+key.slice(0,12));
        await writeFile(binding,JSON.stringify({uuid}),{flag:'wx',mode:0o600});
      }
      if(!validId(uuid))throw new LibTVError('LibTV 画布绑定异常。');
      await cli.check(connectionId);
      const name='studio-'+randomUUID();
      const args=['node','create',name,'-p',uuid,'-t',spec.kind,...settings.flatMap(v=>['-s',v])];
      let startNode:string|undefined;
      const keys:string[]=[];
      for(const [i,file] of files.entries()){
        const uploaded=json(await cli.call(['upload',name+'-ref'+i,'-p',uuid,'-t','image','--resource',file],work));
        const id=uploaded.nodeKey??uploaded.newNodeKey;
        if(!validId(id))throw new LibTVError('LibTV 上传参考图失败，未生成。');
        if(i===0 && proof)startNode=id;
        keys.push(id);args.push('--left',id);
      }
      await cli.check(connectionId);
      const submitted=ordered?bindPictureTokens(prompt,keys):prompt;
      if(Array.from(submitted).length>spec.maxLength)throw new LibTVError('绑定图片后超出模型提示词上限，请缩短描述，未提交生成。');
      args.push('--prompt='+submitted);
      if(proof&&(!startNode||args[args.indexOf('--left')+1]!==startNode))throw new LibTVError('LibTV 首帧上传回执不匹配，未提交。');
      // Persist the unique CLI display name before the first billable action.
      // A failed local write must never leave an untraceable remote generation.
      await writeFile(receiptPath(work,job),JSON.stringify({uuid,name,jobId:job.id,inputHash:job.inputHash,model:spec.name,promptHash:digest(submitted),...(ordered&&{sourcePromptHash:digest(prompt)}),...(proof&&{startFrame:{...proof,startNode}})}),
        {flag:'wx',mode:0o600});
      started=true;
      const result=json(await cli.call([...args,'--run'],work));
      const status=result.status??result.task?.status??result.data?.taskInfo?.status;
      if([3,4].includes(Number(status))){terminalFailure=true;throw new LibTVError('LibTV 生成失败或超时，请检查原画布。');}
      if(status!==undefined&&Number(status)!==2)throw Error('Unknown result');
      const id=result.newNodeKey??result.nodeKey??name;
      if(!validId(id))throw Error('Missing result node');
      return await downloadResult(cli,outputs,job,work,tmp,uuid,id);
    }catch(error){
      if(!started && error instanceof LibTVError)throw error;
      if(!started)throw new LibTVError('LibTV CLI 准备失败，请检查登录、模型与参考图。');
      if(error instanceof CliExit&&error.terminalFailure)throw new LibTVError('LibTV 生成失败或超时，请核对原任务。');
      if(terminalFailure)throw error;
      // A lost receipt or download failure can follow a successful paid submission.
      // Re-read the exact saved node once; never issue a second generation.
      const recovered=await createLibTVRecovery(cli,outputs)(job,variables).catch(()=>undefined);
      if(recovered && 'failed' in recovered)throw new LibTVError('LibTV 原任务生成失败或超时。');
      if(recovered)return recovered;
      throw Error('Unknown LibTV result');
    }finally{
      if(tmp)await rm(tmp,{recursive:true,force:true}).catch(()=>{});
      release();if(locks.get(key)===lock)locks.delete(key);
    }
  };
}
