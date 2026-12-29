import { useEffect, useState } from "react";
import { loadLocalAssetFile } from "../localAssetStore";
import { previewImageUri } from "../previewImageUri";

type Props = { projectId: string; assetId?: string; uri?: string; title: string };

/** Remount on source changes so even a cached blob never appears on another project. */
export function ProjectCover(props: Props) {
  return <CoverSource key={JSON.stringify([props.projectId, props.assetId, props.uri])} {...props} />;
}

function CoverSource({ projectId, assetId, uri, title }: Props) {
  const [local, setLocal] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const proxy = uri && previewImageUri(uri);
  const host = proxy && /^\/api\/jarvis\/studio-image\/[\w-]+\/[\w-]+\/[\w-]+\.(?:png|jpg|jpeg|webp)$/i.test(proxy) && proxy !== failed ? proxy : undefined;
  useEffect(() => {
    if (host || !assetId) return;
    let disposed = false, objectUrl: string | undefined;
    void loadLocalAssetFile(projectId, assetId).then(file => {
      if (disposed || !file || file.size > 16 * 1024 * 1024 || !/^image\/(?:png|jpeg|webp|gif|bmp|avif)$/i.test(file.type)) return;
      objectUrl = URL.createObjectURL(file);
      setLocal(objectUrl);
    }).catch(() => { /* Unavailable imports use the blank frame. */ });
    return () => { disposed = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [projectId, assetId, host]);
  const source = host ?? local;
  if (source && source !== failed) return <img key={source} src={source} alt={`${title}封面`} onError={() => host ? setFailed(host) : setLocal(undefined)} />;
  return <div className="project-blank" aria-label="暂无封面" role="group">
    <span className="frame-guides" aria-hidden="true" />
    <span className="frame-mark" aria-hidden="true">pi<em>/</em></span>
    <span className="frame-label">暂无封面</span>
  </div>;
}
