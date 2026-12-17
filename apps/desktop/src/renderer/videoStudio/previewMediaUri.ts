import { previewImageUri } from "./previewImageUri";
export function previewMediaUri(source: string | {uri:string;localVideoUri?:string}): string {
  const uri=typeof source==='string'?source:source.localVideoUri??source.uri;
  const match = /^file:\/\/\/.*\/\.jarvis-video-studio-preview\/outputs\/([\w-]+)\/([\w-]+)\/([\w-]+\.mp4)$/i.exec(uri);
  return match ? `/api/jarvis/studio-media/${match[1]}/${match[2]}/${match[3]}` : previewImageUri(uri);
}
export function isLocalStudioMediaUri(uri: string): boolean {
  return /^(?:\.\/)?recovered-media\/[\w-]+\/[\w-]+\/[\w-]+\.(?:mp4|mp3)$/i.test(uri) || /^\/api\/jarvis\/studio-(?:media|image)\/[\w-]+\/[\w-]+\/[\w-]+\.(?:mp4|wav|png|jpg|jpeg|webp)$/i.test(uri);
}
