import { useEffect, useRef, useState } from "react";
import { Film, FolderOpen } from "lucide-react";
import type { StudioAsset } from "@jarvis/runtime/videoStudio/browser";
import { previewMediaUri } from "../previewMediaUri";
import { StudioDocumentPreview } from "../StudioDocumentPreview";

export function StudioSourceMonitor({ asset, active, disabled = false, onInsert }: { asset?: StudioAsset; active: boolean; disabled?: boolean; onInsert?(): void }): JSX.Element {
  const media = useRef<HTMLMediaElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [asset?.id, asset?.uri]);
  useEffect(() => {
    const element = media.current;
    if (!active && element && !element.paused) element.pause();
    return () => { if (element && !element.paused) element.pause(); };
  }, [active, asset?.id, asset?.uri]);
  const supported = asset && ["image", "video", "audio"].includes(asset.kind);
  const document = asset && ["document", "text", "caption", "brand"].includes(asset.kind);
  return <section className="studio-source-monitor" aria-label="源素材监看" hidden={!active}>
    <div className={`studio-source-screen${document ? " is-document" : ""}`}>
      {!asset ? <div className="studio-monitor-empty"><FolderOpen size={30} /><strong>选择一个源素材</strong><span>点击左侧项目素材进行预览，再通过时间线的 ＋ 编排。</span></div>
        : document ? <StudioDocumentPreview asset={asset} active={active} />
        : !supported ? <div className="studio-monitor-empty"><FolderOpen size={30} /><strong>{asset.name}</strong><span>此类型不支持影音监看，原始文档仍保留在项目中。</span></div>
        : !asset.uri || failed ? <div className="studio-monitor-empty" role="status"><Film size={30} /><strong>素材暂时无法预览</strong><span>请检查素材地址或重新导入，项目与时间线不会改变。</span></div>
        : asset.kind === "image" ? <img key={asset.uri} src={asset.uri} alt={asset.name} onError={() => setFailed(true)} />
        : asset.kind === "video" ? <video key={asset.uri} ref={element => { media.current = element; }} src={previewMediaUri(asset.uri)} aria-label={`源视频：${asset.name}`} controls playsInline preload="metadata" onError={() => setFailed(true)} />
        : <div className="studio-source-audio"><Film size={30} /><audio key={asset.uri} ref={element => { media.current = element; }} src={asset.uri} aria-label={`源音频：${asset.name}`} controls preload="metadata" onError={() => setFailed(true)} /></div>}
    </div>
    <footer><strong>{asset?.name ?? "Source"}</strong><span>{asset ? `${asset.kind}${asset.durationSeconds ? ` · ${asset.durationSeconds.toFixed(2)} s` : ""}` : "原始素材预览 · 不会自动加入时间线"}</span>
      {supported && asset?.uri && onInsert && <button type="button" disabled={disabled} onClick={onInsert}>加入时间线</button>}
    </footer>
  </section>;
}
