export function previewImageUri(uri: string): string {
  if (typeof location === "undefined" || !/^https?:$/.test(location.protocol)) return uri;
  const match = /^file:\/\/\/.*\/\.jarvis-video-studio-preview\/outputs\/([\w-]+)\/([\w-]+)\/([\w-]+\.(?:png|jpg|jpeg|webp))$/i.exec(uri);
  return match ? `/api/jarvis/studio-image/${match[1]}/${match[2]}/${match[3]}` : uri;
}
