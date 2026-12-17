import { useEffect, useState } from "react";
import { Clapperboard } from "lucide-react";
import { loadLocalAssetFile } from "../localAssetStore";
import { previewImageUri } from "../previewImageUri";
/** Only trusted host-local covers or per-project IndexedDB imports; never remote URLs. */
export function ProjectCover({ projectId, assetId, uri, title }: { projectId: string; assetId?: string; uri?: string; title: string }) {
  const [local, setLocal] = useState<string>(), [failed, setFailed] = useState(false);
  useEffect(() => {
    let disposed = false, objectUrl: string | undefined; setLocal(undefined); setFailed(false);
    if (!uri && assetId) void loadLocalAssetFile(projectId, assetId).then(file => {
      if (disposed || !file || file.size > 16 * 1024 * 1024 || !/^image\/(?:png|jpeg|webp|gif|bmp|avif)$/i.test(file.type)) return;
      objectUrl = URL.createObjectURL(file); setLocal(objectUrl);
    }).catch(() => { /* Missing or inaccessible imports show the placeholder, never fetch remote. */ });
    return () => { disposed = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [projectId, assetId, uri]);
  const source = uri ? previewImageUri(uri) : local;
  return <>{source && !failed ? <img key={source} src={source} alt={`${title}封面`} onError={() => setFailed(true)} /> : null}<Clapperboard size={32} /></>;
}
