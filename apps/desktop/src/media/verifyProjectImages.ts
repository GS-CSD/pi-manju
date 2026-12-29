import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,realpath} from 'node:fs/promises';
import {imageSourceVersion,projectImagePath,resolveCanvasAgentInputs,imageAnchorRecords,type VideoProject,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {readProjectImage} from './videoStudioLocalImages';

export type VerifiedProjectImage={assetId:string;sourceVersion:string;checksum:string;uri:string;previewUri?:string};
async function imagePreview(bytes:Buffer,mime:string,checksum:string,outputs:string,projectId:string){
  const root=await realpath(path.join(outputs,projectId)),folder=path.join(root,'anchor_previews');
  await mkdir(folder,{recursive:true});if(await realpath(folder)!==folder)throw Error('图片预览目录不安全。');
  const filename=checksum+'.'+mime.slice('image/'.length),target=path.join(folder,filename);
  try{await writeFile(target,bytes,{flag:'wx',mode:0o600});}catch(error){
    if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
    if(await realpath(target)!==target||createHash('sha256').update(await readFile(target)).digest('hex')!==checksum)throw Error('图片预览证据已变化，请重新核对本地素材。');
  }
  return `/api/jarvis/studio-image/${projectId}/anchor_previews/${filename}`;
}
/** Reads only an indexed canonical image under outputs/<current project>. No network or arbitrary path input. */
export async function verifyProjectImageFiles(project:VideoProject,assetIds:string[],outputs:string):Promise<VerifiedProjectImage[]>{
  if(!Array.isArray(assetIds)||!assetIds.length||assetIds.length>30||new Set(assetIds).size!==assetIds.length)throw Error('请逐项选择不重复的本项目图片。');
  const result:VerifiedProjectImage[]=[];
  for(const id of assetIds){
    const asset=project.assetIndex[id],local=asset&&projectImagePath(asset.uri,project.id);
    if(asset?.kind!=='image'||(!local&&!asset.uri.startsWith('file:')))throw Error('图片不属于当前项目的可信本地输出，请保存或重新选择本项目图片。');
    if(!local){
      let relative:string;
      try{relative=path.relative(path.resolve(outputs,project.id),fileURLToPath(asset.uri));}catch{throw Error('图片不属于当前项目的可信本地输出。');}
      if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('图片不属于当前项目的可信本地输出。');
    }
    let content;
    try{content=await readProjectImage(local?pathToFileURL(path.join(outputs,project.id,local.folder,local.file)).href:asset.uri,outputs,project.id,32*1024*1024);}catch{throw Error('本项目图片不存在、不可读或格式无效，请重新选择图片。');}
    const checksum=createHash('sha256').update(content.bytes).digest('hex');
    const previewUri=await imagePreview(content.bytes,content.mime,checksum,outputs,project.id);
    result.push({assetId:id,sourceVersion:imageSourceVersion(asset),checksum,uri:asset.uri,previewUri});
  }
  return result;
}
/** Must complete before a video job is admitted. Legacy anchors require an explicit fresh host confirmation. */
export async function verifyAnchoredVideoFiles(project:VideoProject,node:StudioNode,outputs:string){
  const records=imageAnchorRecords(node);
  if(!records.length&&!node.params.imageAnchorRecoveryRequired)return;
  const resolved=resolveCanvasAgentInputs(project,node.id);
  const ids=(resolved.image??[]).flatMap(v=>v&&typeof v==='object'&&!Array.isArray(v)&&v.kind==='image'&&typeof v.id==='string'?[v.id]:[]);
  if(!ids.length&&records.length)throw Error('锚定视频缺少图片输入，请重新选择。');
  const checked=ids.length?await verifyProjectImageFiles(project,ids,outputs):[];
  for(const r of records){
    const file=checked.find(v=>v.assetId===r.assetId);
    if(!file||r.sourceVersion!==file.sourceVersion||r.verifiedChecksum!==file.checksum)throw Error('图片来源或内容尚未确认、已变化，请在参考条逐项确认或移除后重新选择。');
  }
}
