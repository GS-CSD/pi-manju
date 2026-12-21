import {z} from 'zod';
import {LibTVError,seedanceReferenceLimit,validatePictureTokens,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {PiToolValidationError} from '../agent/tools/errors';

// Validate local placeholders before opening a paid approval. The worker
// independently checks the materialized input list before uploading.
export function orderedInput(args:Record<string,string>,project:VideoProject){
  const limit=seedanceReferenceLimit(args.modelId);
  try{
    const ids=z.array(z.string().min(1).max(160)).max(limit??14).parse(JSON.parse(args.imageAssetIdsJson??'[]'));
    const uris=ids.map(id=>{
      const asset=project.assetIndex[id];
      if(!asset?.uri||asset.kind!=='image')throw new LibTVError('只能引用当前项目已就绪的图片。');
      return asset.uri;
    });
    if(new Set(uris).size!==ids.length)throw new LibTVError('同一图片只列一次，复用时请重复引用原编号。');
    const numbered=validatePictureTokens(args.prompt,ids.length);
    if(limit && ids.length && !numbered)throw new LibTVError('请按上传顺序写明 {{图1}}、{{图2}} 等每张图的用途和描述。');
    if(numbered&&!limit)throw new LibTVError('当前型号没有启用编号引用。');
    return ids;
  }catch(e){
    throw new PiToolValidationError([{path:'imageAssetIdsJson',code:'invalid_references',message:e instanceof LibTVError?e.message:'请核对图片 ID 列表和所选模型的图片上限。'}],'tool_input_invalid');
  }
}
