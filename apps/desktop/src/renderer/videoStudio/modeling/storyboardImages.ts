import {sceneBoardInput,type StudioAsset,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {readStudioAssetFile} from '../studioMediaFiles';
import {previewImageUri} from '../previewImageUri';

/** Use the same three-image budget as native review. Each labeled contact
 * sheet is transient; project snapshots contain only the original asset IDs. */
export async function storyboardImages(project:VideoProject,nodeId:string,signal:AbortSignal,mode:'required'|'existing'='required') {
  const board=sceneBoardInput(project,nodeId);
  if(mode==='required'&&board?.missing.length)throw Error('第 '+board.missing.join('、')+' 镜缺少首帧，未启动建模。');
  if(!board?.frames.length)return;
  const {frames}=board;
  if(frames.length>27)throw Error('整片建模最多读取 27 张分镜参考图，请在分镜模块按镜建模。');
  return imageSheets(project,frames,signal,'SHOT');
}

export async function imageSheets(project:VideoProject,frames:{asset:StudioAsset;sequence:number}[],signal:AbortSignal,label:'SHOT'|'ROLE'){
  if(!frames.length||frames.length>30)throw Error('请先核对参考图片数量。');
  const images:string[]=[];
  const perSheet=Math.ceil(frames.length/3);
  for(let i=0;i<frames.length;i+=perSheet){
    const group=frames.slice(i,i+perSheet);
    const cols=Math.ceil(Math.sqrt(group.length)),size=Math.floor(1280/cols);
    const canvas=document.createElement('canvas');
    canvas.width=size*cols;canvas.height=size*Math.ceil(group.length/cols);
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('无法读取分镜参考图。');
    ctx.fillStyle='#161a20';ctx.fillRect(0,0,canvas.width,canvas.height);
    for(const [j,{asset,sequence}] of group.entries()){
      signal.throwIfAborted();
      try{
        const uri=previewImageUri(asset.uri);
        if(!uri.startsWith('/api/jarvis/studio-image/'+project.id+'/')&&!uri.startsWith('https://')&&!uri.startsWith('blob:'))throw Error();
        const blob=await readStudioAssetFile(project.id,asset,signal);
        if(asset.checksum && /^[a-f0-9]{64}$/.test(asset.checksum)){
          const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
          if(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')!==asset.checksum)throw Error();
        }
        const bitmap=await createImageBitmap(blob);
        try{
          const x=j%cols*size,y=Math.floor(j/cols)*size;
          const scale=Math.min((size-6)/bitmap.width,(size-36)/bitmap.height);
          const w=bitmap.width*scale,h=bitmap.height*scale;
          ctx.drawImage(bitmap,x+(size-w)/2,y+(size-30-h)/2,w,h);
          ctx.fillStyle='white';ctx.font='bold 21px sans-serif';ctx.fillText(label+' '+String(sequence).padStart(2,'0'),x+10,y+size-9);
        }finally{bitmap.close();}
      }catch{if(label==='ROLE')throw Error('第 '+sequence+' 张定妆图不可读取或已变化，未调用分镜模型。');throw Error('第 '+sequence+' 镜参考图不可读取或已变化，请在分镜表重新上传。未启动建模。');}
    }
    let data='';
    for(const quality of [.88,.75,.62,.48,.34]){
      data=canvas.toDataURL('image/jpeg',quality);
      if(data.length<=420000)break;
    }
    if(data.length>420000||!data.startsWith('data:image/jpeg;base64,'))throw Error(label==='ROLE'?'定妆图超出模型输入上限，未调用分镜模型。':'参考图超出看图模型的输入上限，请按镜建模。');
    images.push(data);
  }
  return {assetIds:frames.map(f=>f.asset.id),images};
}
