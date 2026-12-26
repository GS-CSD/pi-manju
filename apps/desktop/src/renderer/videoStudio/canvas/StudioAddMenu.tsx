import { useState } from "react";
import { AudioLines, Clapperboard, Code2, Film, FolderOpen, History, Image, Layers3, Search, Type, Upload, UserRound, X } from "lucide-react";

export const studioNodeOptions = [
  { id: "brief.input", title: "文本", detail: "创意、提示词与文字内容", icon: Type },
  { id: "image.generate", title: "图片", detail: "图片生成节点", icon: Image },
  { id: "video.generate", title: "视频", detail: "视频生成节点", icon: Film },
  { id: "video.style", title: "视频画风参考", detail: "上传视频 · 提取画风 · 用于新场景", icon: Film },
  { id: "code.video", title: "代码视频", detail: "图片 → 程序化 HTML → 沙箱渲染视频", icon: Code2 },
  { id: "model.generate", title: "3D 场景", detail: "Agent 从空白创作 · 实际渲染 · 看图修改并导出", icon: Layers3 },
  { id: "timeline.compose", title: "剪辑", detail: "汇入视频 · 点击打开剪辑工作台 · 导出成片", icon: Film },
  { id: "storyboard.plan", title: "分镜表", detail: "逐镜编写画面、景别与镜头运动", icon: Clapperboard },
  { id: "audio.tts", title: "音频", detail: "对白与配音生成", icon: AudioLines },
  { id: "audio.music", title: "音乐", detail: "背景音乐生成", icon: AudioLines },
  { id: "script.write", title: "脚本", detail: "从创作需求编写脚本", icon: Type },
  { id: "character.design", title: "角色卡", detail: "人物设定与视觉一致性", icon: UserRound },
  { id: "scene.design", title: "背景卡", detail: "场景设定与视觉一致性", icon: Image }
] as const;

export function StudioAddMenu({ onAdd, onClose, onUpload, onLibrary, onHistory, anchor, compatibleIds, source }: {
  onAdd(id: string, title: string): void;
  onClose(): void;
  onUpload(): void;
  onLibrary(): void;
  onHistory(): void;
  anchor?: { left: number; bottom: number };
  compatibleIds?: string[];
  source?: { title: string; port: string };
}): JSX.Element {
  const [query, setQuery] = useState("");
  const options = studioNodeOptions.filter(option => (!compatibleIds || compatibleIds.includes(option.id)) && (option.title + option.detail).includes(query.trim()));
  return (
    <div className="studio-add-backdrop" onClick={onClose}>
      <section aria-label="添加节点" aria-modal="true" role="dialog" className="studio-add-menu" style={anchor ? { ...anchor, maxHeight: `calc(100dvh - ${anchor.bottom + 20}px)` } : undefined} onClick={event => event.stopPropagation()} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") { event.stopPropagation(); onClose(); return; }
        const dialog = event.currentTarget;
        if (event.key === "Tab") {
          const controls = dialog.querySelectorAll<HTMLElement>('button:enabled, input:enabled');
          const first = controls[0], last = controls[controls.length - 1];
          if (event.target === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          }
        }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const choices = Array.from(dialog.querySelectorAll<HTMLElement>('.studio-add-search input, .studio-add-options button'));
        const index = choices.indexOf(event.target as HTMLElement);
        if (index < 0 || choices.length < 2) return;
        event.preventDefault();
        event.stopPropagation();
        choices[(index + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length].focus();
      }}>
        <header><strong>{source?"接续节点":"添加节点"}</strong><button aria-label="关闭添加节点" onClick={onClose} type="button"><X size={17} /></button></header>
        {source&&<div className="studio-add-source"><strong title={source.title}>{source.title}</strong><span>{source.port}输出 → 下一步</span></div>}
        {compatibleIds ? <p className="studio-add-note">选择下一步，自动连接兼容端口；不会执行模型。</p> : null}
        <label className="studio-add-search"><Search size={16} /><input autoFocus aria-label="搜索节点" placeholder="搜索节点能力" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <div className="studio-add-options">{options.map(({id, title, detail, icon: Icon}) => <button key={id} onClick={() => onAdd(id, title)} type="button"><Icon size={19} /><span><strong>{title}</strong><small>{detail}</small></span></button>)}
          {!options.length ? <p role="status">没有匹配的节点</p> : null}
        </div>
        {!query.trim() && !compatibleIds ? <><p className="studio-add-note">逐帧拉片：尚未接入视频解析能力</p><footer><span>添加资源</span><button onClick={onLibrary} type="button"><FolderOpen size={18} /> 素材库</button><button onClick={onUpload} type="button"><Upload size={18} /> 上传</button><button onClick={onHistory} type="button"><History size={18} /> 从本项目生成历史选择</button></footer></> : null}
      </section>
    </div>
  );
}
