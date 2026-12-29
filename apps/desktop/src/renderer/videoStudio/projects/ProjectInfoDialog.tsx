import { useId, useRef, useState, type FormEvent } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { StoredStudioProject } from "../../../projectDatabase";
import { readProjectInfo, type ProjectInfo } from "../../../studioProjectInfo";

const presets = [
  { width: 1920, height: 1080, label: "横屏 16:9" },
  { width: 720, height: 1280, label: "竖屏 9:16" },
  { width: 1080, height: 1080, label: "方形 1:1" }
];

type Props = {
  initialBrief?: string;
  initialSize?: [number, number];
  record?: StoredStudioProject;
  compatibility: boolean;
  busy: boolean;
  error: string;
  onCancel(): void;
  onSave(info: ProjectInfo): void;
};

export function ProjectInfoDialog({ record, initialBrief = "", initialSize = [1920, 1080], compatibility, busy, error, onCancel, onSave }: Props) {
  const id = useId();
  const titleInput = useRef<HTMLInputElement>(null);
  const widthInput = useRef<HTMLInputElement>(null);
  const [info, setInfo] = useState<ProjectInfo>(() => record ? readProjectInfo(record.project) :
    { title: "", prompt: initialBrief, width: initialSize[0], height: initialSize[1], fps: 30 });
  const [custom, setCustom] = useState(false);
  const [titleTouched, setTitleTouched] = useState(false);
  const invalidTitle = titleTouched && !info.title.trim();
  const preset = presets.find(item => item.width === info.width && item.height === info.height);
  const heading = record ? "编辑项目信息" : "创建独立项目";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!info.title.trim()) {
      setTitleTouched(true);
      titleInput.current?.focus();
      return;
    }
    onSave({ ...info, title: info.title.trim() });
  }

  function changePreset(value: string) {
    setCustom(value === "custom");
    if (value === "custom") {
      widthInput.current?.select();
      return;
    }
    const [width, height] = value.split("x").map(Number);
    setInfo({ ...info, width, height });
  }

  return <div className="project-center-overlay">
    <section className="project-info" role="dialog" aria-modal="true" aria-labelledby={`${id}-heading`}>
      <header>
        <h2 id={`${id}-heading`}>{heading}</h2>
        <button type="button" disabled={busy} onClick={onCancel} aria-label="关闭项目信息"><X size={18} /></button>
      </header>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="project-info-columns">
          <div>
          <label><span>项目名称 <small>{info.title.length} / 200</small></span>
            <input ref={titleInput} data-safe-focus autoFocus required maxLength={200} aria-label="项目名称" value={info.title}
              placeholder="为作品取个名字" aria-invalid={invalidTitle} aria-describedby={invalidTitle ? `${id}-title-error` : undefined}
              onBlur={() => setTitleTouched(true)} onChange={event => setInfo({ ...info, title: event.target.value })} />
          </label>
          {invalidTitle && <p id={`${id}-title-error`} role="alert">请填写项目名称，不能只输入空格。</p>}
          <label><span>创作简介 <small>选填</small></span>
            <textarea aria-label="创作简介" maxLength={10000} rows={3} value={info.prompt}
              onChange={event => setInfo({ ...info, prompt: event.target.value })} placeholder="主题、目标受众、风格与交付要求…" />
          </label>
          </div>
          <div>
          <div className="project-format" role="group" aria-label="选择画幅">
            画幅
            <div className="project-format-options">
              {presets.map(item => <button key={item.label} type="button" aria-pressed={!custom && preset === item}
                title={`${item.width} × ${item.height}`} onClick={() => changePreset(`${item.width}x${item.height}`)}>
                <span aria-hidden="true"><i style={{ width: 24 * Math.min(1, item.width / item.height), height: 24 * Math.min(1, item.height / item.width) }} /></span>
                {item.label.split(" ")[1]}
              </button>)}
              <button type="button" aria-pressed={custom || !preset} onClick={() => changePreset("custom")}>
                <span><SlidersHorizontal size={19} aria-hidden="true" /></span>自定义
              </button>
            </div>
          </div>
          <label>分辨率
            <select aria-label="画幅预设" value={!custom && preset ? `${preset.width}x${preset.height}` : "custom"}
              onChange={event => changePreset(event.target.value)}>
              {presets.map(({ width, height, label }) => <option key={label} value={`${width}x${height}`}>{label} · {width}×{height}</option>)}
              <option value="custom">自定义</option>
            </select>
          </label>
          <div className="project-center-dimensions">
            {(["width", "height"] as const).map(field => <label key={field}>{field === "width" ? "宽度" : "高度"} (px)
              <input ref={field === "width" ? widthInput : undefined} aria-label={field === "width" ? "画幅宽度" : "画幅高度"}
                aria-describedby={`${id}-dimensions`} type="number" required min={16} max={8192} step={2}
                value={info[field] || ""} onChange={event => setInfo({ ...info, [field]: Number(event.target.value) })} />
            </label>)}
          </div>
          <p id={`${id}-dimensions`}>宽高为 16 到 8192 之间的偶数。</p>
          <div className="project-format-summary"><small>输出规格</small><strong>{info.width || "…"} × {info.height || "…"} · {info.fps} FPS</strong></div>
          </div>
          </div>
          {record && <>
            <label>项目封面
              <select aria-label="项目封面" disabled={compatibility} aria-describedby={`${id}-cover`} value={info.coverAssetId ?? ""}
                onChange={event => setInfo({ ...info, coverAssetId: event.target.value || undefined })}>
                <option value="">自动选择本项目图片</option>
                {Object.values(record.project.assetIndex).filter(asset => asset.kind === "image").map(asset =>
                  <option key={asset.id} value={asset.id}>{asset.name}</option>)}
              </select>
            </label>
            <p id={`${id}-cover`}>{compatibility ? "兼容模式下暂不能修改封面。" : "仅可选择本项目图片，远端图片请先导入本地副本。"}</p>
          </>}
          {error && <p role="alert">{error}</p>}
        </fieldset>
        <footer>
          <button type="button" disabled={busy} onClick={onCancel}>取消</button>
          <button type="submit" className="project-center-primary" disabled={busy}>{busy ? "正在保存…" : record ? "保存项目信息" : "创建并进入"}</button>
        </footer>
      </form>
    </section>
  </div>;
}
