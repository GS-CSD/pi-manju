import { useRef, useState } from "react";
import { Archive, ArrowRight, Ellipsis, Pencil, Trash } from "lucide-react";
import type { ProjectCard } from "../../../studioProjectInfo";
import { ProjectCover } from "./ProjectCover";

type Props = {
  card: ProjectCard;
  featured: boolean;
  current: boolean;
  active: boolean;
  disabled: boolean;
  selected: boolean;
  onSelect?: (checked: boolean) => void;
  onOpen(): void;
  onEdit(): void;
  onArchive(): void;
  onDelete?: () => void;
};

export function ProjectLibraryCard({ card, featured, current, active, disabled, selected, onSelect, onOpen, onEdit, onArchive, onDelete }: Props) {
  const [expanded, setExpanded] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const locked = disabled || card.status === "删除待完成";
  const updated = new Date(card.updatedAt);
  function closeActions() {
    more.current?.focus();
    setExpanded(false);
  }
  return <article className={`project-center-card${featured ? " is-featured" : ""}${selected ? " is-selected" : ""}`} data-project-id={card.id}>
    <div className="project-frame">
      <ProjectCover projectId={card.id} title={card.title} assetId={card.coverAssetId} uri={card.coverUri} />
      {onSelect && <input type="checkbox" aria-label={`选择项目：${card.title}`} disabled={disabled} checked={selected} onChange={event => onSelect(event.target.checked)} />}
    </div>
    <div className="project-caption">
      <div className="project-byline">
        {featured && <strong>最近项目</strong>}
        {current && !featured && <strong>当前项目</strong>}
        <span>{card.status}</span>
        <time dateTime={card.updatedAt} title={updated.toLocaleString()}>更新于 {updated.toLocaleString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
      </div>
      <h3 title={card.title}>{card.title}</h3>
      {featured && card.prompt && card.prompt !== "等待用户定义视频需求" && <p>{card.prompt}</p>}
      <div className="project-specs">
        <span>{card.width} × {card.height} · {card.fps} FPS</span>
        <span>{card.nodes} 节点 · {card.assets} 素材 · {card.clips} 片段</span>
      </div>
    </div>
    <footer>
      <button type="button" className="project-enter" aria-label="进入工作区" title="进入工作区" disabled={locked} onClick={onOpen}>
        {featured && "继续创作"}<ArrowRight size={17} />
      </button>
      <button type="button" aria-label={`编辑项目：${card.title}`} title="编辑项目" disabled={locked} onClick={onEdit}><Pencil size={15} /></button>
      <div className="project-more" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
      }} onKeyDown={event => {
        if (expanded && event.key === "Escape") { event.stopPropagation(); closeActions(); }
      }}>
        <button type="button" ref={more} aria-label={`更多操作：${card.title}`} title="更多操作" aria-expanded={expanded} disabled={disabled} onClick={event => {
          event.currentTarget.focus();
          setExpanded(!expanded);
        }}><Ellipsis size={19} /></button>
        <div hidden={!expanded} className="project-actions">
          <button type="button" aria-label={`归档项目：${card.title}`} disabled={locked || active || current}
            title={active || current ? "请先进入其他项目，再归档此项目" : "归档项目，保留素材和历史"}
            onClick={() => { closeActions(); onArchive(); }}><Archive size={15} />归档</button>
          <button type="button" aria-label={`删除项目：${card.title}`} disabled={disabled || !onDelete}
            onClick={() => { closeActions(); onDelete?.(); }}><Trash size={15} />删除</button>
        </div>
      </div>
    </footer>
  </article>;
}
