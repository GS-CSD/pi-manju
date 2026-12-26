import { useEffect, useRef, useState } from "react";
import { AudioLines, Film, FolderOpen, Plus } from "lucide-react";
import type { StudioAsset } from "@jarvis/runtime/videoStudio/browser";
import { previewMediaUri } from "../previewMediaUri";
import { StudioDocumentPreview } from "../StudioDocumentPreview";

function SourceMedia({ asset, active }: { asset: StudioAsset; active: boolean }) {
  const media = useRef<HTMLMediaElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = media.current;
    if (!active && element && !element.paused) element.pause();
    return () => { if (element && !element.paused) element.pause(); };
  }, [active]);
  if (!asset.uri || failed) return <div className="studio-monitor-empty" role="status"><Film size={30} /><strong>素材暂时无法预览</strong><span>请检查素材地址或重新导入，项目与时间线不会改变。</span></div>;
  const onError = () => setFailed(true);
  if (asset.kind === "image") return <img src={previewMediaUri(asset.uri)} alt={asset.name} onError={onError} />;
  if (asset.kind === "video") return <video ref={element => { media.current = element; }} src={previewMediaUri(asset)} aria-label={`源视频：${asset.name}`} controls playsInline preload="metadata" onError={onError} />;
  return <div className="studio-source-audio"><AudioLines size={30} /><audio ref={element => { media.current = element; }} src={asset.uri} aria-label={`源音频：${asset.name}`} controls preload="metadata" onError={onError} /></div>;
}

export function StudioSourceMonitor({ asset, active, disabled = false, onInsert }: { asset?: StudioAsset; active: boolean; disabled?: boolean; onInsert?(): void }): JSX.Element {
  const supported = asset && ["image", "video", "audio"].includes(asset.kind);
  const document = asset && ["document", "text", "caption", "brand"].includes(asset.kind);
  const kind = asset?.kind === "image" ? "图片" : asset?.kind === "video" ? "视频" : asset?.kind === "audio" ? "音频" : document ? "文档" : asset?.kind;
  return <section className="studio-source-monitor" aria-label="源素材监看" hidden={!active}>
    <div className={`studio-source-screen${document ? " is-document" : ""}`}>
      {!asset ? <div className="studio-monitor-empty"><FolderOpen size={30} /><strong>选择一个源素材</strong><span>从已连接素材中选择图片、视频或音频，预览后可加入时间线。</span></div>
        : document ? <StudioDocumentPreview asset={asset} active={active} />
        : !supported ? <div className="studio-monitor-empty"><FolderOpen size={30} /><strong>{asset.name}</strong><span>此类型不支持影音监看，原始文档仍保留在项目中。</span></div>
        : <SourceMedia key={`${asset.id}:${asset.kind}:${asset.uri}:${asset.localVideoUri ?? ""}`} asset={asset} active={active} />}
    </div>
    <footer><strong title={asset?.name}>{asset?.name ?? "源素材预览"}</strong><span>{asset ? `${kind}${asset.durationSeconds ? ` · ${asset.durationSeconds.toFixed(2)} 秒` : ""}` : "不会自动加入时间线"}</span>
      {supported && asset?.uri && onInsert && <button type="button" disabled={disabled} onClick={onInsert}><Plus size={15} aria-hidden="true" />加入时间线</button>}
    </footer>
  </section>;
}
