import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {encodeImage} from './mediaCodec';
import { fileURLToPath, pathToFileURL } from "node:url";

// Only supported generated images within this project's output directory may be sent.
export async function inlineGeneratedImage(uri: string, directory: string, projectId: string, checksum?:string): Promise<string> {
  const upload=/^\/api\/jarvis\/studio-image\/([\w-]+)\/(?:reference_images|shot_tails)\/([a-f0-9]{64})\.(png|jpg|jpeg|webp)$/.exec(uri);
  if(upload){
    if(upload[1]!==projectId || (checksum && checksum!==upload[2]))throw Error('上一镜参考图与当前项目不符。');
    checksum=upload[2];
    uri=pathToFileURL(path.join(directory,projectId,uri.includes('/shot_tails/')?'shot_tails':'reference_images',checksum+'.'+upload[3])).href;
  }
  if (!uri.startsWith("file:")) return uri;
  const {bytes,mime}=await readProjectImage(uri,directory,projectId);
  const encoded=await encodeImage(bytes);
  if(checksum && encoded.checksum!==checksum)throw Error('首帧内容已变化，请重新选择。');
  return `data:${mime};base64,${encoded.base64}`;
}

export async function readProjectImage(uri:string, directory:string, projectId:string) {
  if (!/^[\w-]+$/.test(projectId)) throw new Error("Invalid image project.");
  const root = await realpath(path.join(directory, projectId));
  const file = await realpath(fileURLToPath(uri));
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || ![".png", ".jpg", ".jpeg", ".webp"].includes(path.extname(file).toLowerCase())) throw new Error("首帧必须是当前项目的生成图片。");
  const size = (await stat(file)).size;
  if (size > 128 * 1024 * 1024) throw new Error("本地首帧超过项目素材上限 128 MB。");
  const bytes = await readFile(file);
  const mime = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png"
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? "image/jpeg"
      : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP" ? "image/webp" : undefined;
  if (bytes.length > 128 * 1024 * 1024 || !mime) throw new Error("首帧不是有效 PNG/JPEG/WebP，或超过项目素材上限 128 MB。");
  return {bytes,mime};
}
