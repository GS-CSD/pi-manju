import type { StudioAsset } from '@jarvis/runtime/videoStudio/browser';
import { previewImageUri } from '../previewImageUri';

/** Only the Studio image gateway and browser-local project files may be browsed here. */
export function frameDraftImageUri(asset: StudioAsset): string | undefined {
  if (asset.kind !== 'image' || !asset.id || !asset.uri) return;
  const uri = previewImageUri(asset.uri);
  if (/^\/api\/jarvis\/studio-image\/[\w-]+\/[\w-]+\/[\w-]+\.(?:png|jpe?g|webp)$/i.test(uri)) return uri;
  if (typeof location !== 'undefined' && uri.startsWith(`blob:${location.origin}/`)) return uri;
}
