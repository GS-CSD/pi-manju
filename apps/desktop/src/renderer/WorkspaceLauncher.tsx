/// <reference types="vite/client" />
import { useEffect, useState } from "react";
import { ArrowRight, ChevronRight, Folder, LayoutDashboard, MessageSquare, Plus } from "lucide-react";
import { ProjectCover } from "./videoStudio/projects/ProjectCover";
import type { ProjectCard } from "../studioProjectInfo";
import type { VideoStudioBridge } from "../videoStudioBridge";
import { isFrontendDev } from "./videoStudio/previewBridge";
import ramp from "./launcher/ramp.webp";
import pilot from "./launcher/pilot.webp";
import dive from "./launcher/dive.webp";
import landing from "./launcher/landing.webp";
import "./workspaceLauncher.css";

export type StudioEntry = {
  prompt?: string;
  projectCenter?: boolean;
  initialCreationBrief?: string;
  initialContinueId?: string;
};
type Props = {
  bridge?: VideoStudioBridge;
  onSelect(workspace: "video_studio", entry?: StudioEntry): void;
};

// Still frames from doc/showcase/mecha.mp4, in story order.
const shots = [
  { src: ramp, title: "舱门开启", scale: "远景" },
  { src: pilot, title: "装甲启动", scale: "中近景" },
  { src: dive, title: "跃入云层", scale: "跟拍" },
  { src: landing, title: "机甲着陆", scale: "全景" }
];

function RecentProjects({ bridge, onSelect }: Props): JSX.Element {
  const [projects, setProjects] = useState<ProjectCard[] | null>();
  useEffect(() => {
    let active = true;
    async function load() {
      if (!bridge?.loadProjectCatalog) {
        setProjects(null);
        return;
      }
      setProjects(undefined);
      try {
        const catalog = await bridge.loadProjectCatalog({ offset: 0, limit: 4 });
        if (active) setProjects(catalog?.projects ?? null);
      } catch {
        if (active) setProjects(null);
      }
    }
    void load();
    return () => { active = false; };
  }, [bridge]);

  if (!projects?.length) {
    return <p className="launch-empty" role="status"><Folder size={20} aria-hidden="true" />
      {projects === undefined ? "正在读取最近作品…" : projects === null ? "暂时无法读取最近作品，请前往项目中心查看。" : "还没有作品，新建项目后就能在这里继续创作。"}
    </p>;
  }
  return <div className="launch-projects">
    {projects.map(project => (
      <button type="button" key={project.id} disabled={project.status === '删除待完成'} aria-label={`继续创作：${project.title}`}
        onClick={() => onSelect("video_studio", { projectCenter: true, initialContinueId: project.id })}>
        <span className="launch-cover">
          <ProjectCover projectId={project.id} assetId={project.coverAssetId} uri={project.coverUri} title={project.title} />
        </span>
        <strong>{project.title}</strong>
        <small>{project.status} · {new Date(project.updatedAt).toLocaleDateString('zh-CN')}</small>
        <span className="launch-resume">继续创作 <ArrowRight size={16} aria-hidden="true" /></span>
      </button>
    ))}
  </div>;
}

export function WorkspaceLauncher({ bridge, onSelect }: Props): JSX.Element {
  const [selected, setSelected] = useState(0);
  const [idea, setIdea] = useState("");
  const shot = shots[selected];
  const frontendOnly = !bridge?.loadProjectLibrary && isFrontendDev();
  const openCenter = () => onSelect("video_studio", { projectCenter: true });
  const create = (initialCreationBrief: string) => onSelect("video_studio", { projectCenter: true, initialCreationBrief });

  return (
    <main aria-label="pi-漫剧 workspace launcher" className="workspace-launcher launch-home">
      <nav aria-label="工作室导航">
        <a className="launch-brand" href="#creative-top" aria-label="pi-漫剧首页">
          <b>pi<span>/</span></b>漫剧工作室
        </a>
        <a href="#creative-top" aria-current="page"><LayoutDashboard size={17} aria-hidden="true" />创作</a>
        <button type="button" aria-label="进入项目中心" onClick={openCenter} aria-describedby={frontendOnly ? "launch-dev" : undefined}>
          <Folder size={17} aria-hidden="true" />项目
        </button>
      </nav>
      <div className="launch-stage" id="creative-top">
        <h1>开始创作</h1>
        <div className="launch-create">
          <button className="launch-blank" type="button" onClick={() => create("")}>
            <Plus size={24} aria-hidden="true" />新建空白画布
          </button>
          <form onSubmit={event => { event.preventDefault(); if (idea.trim()) create(idea.trim()); }}>
            <label htmlFor="launch-idea"><MessageSquare size={17} aria-hidden="true" />对话创作</label>
            <textarea id="launch-idea" placeholder="描述你的故事、角色或第一个镜头…" maxLength={10000}
              value={idea} onChange={event => setIdea(event.target.value)} />
            <footer><small>想法将填入项目简介</small>
              <button type="submit" disabled={!idea.trim()}>用想法新建 <ArrowRight size={16} aria-hidden="true" /></button>
            </footer>
          </form>
        </div>
        {frontendOnly && <p id="launch-dev">前端预览不连接项目数据库。请用 <code>corepack pnpm start</code> 启动完整工作室。</p>}
        <section aria-label="最近作品">
          <header><h2>最近作品</h2><button type="button" onClick={openCenter}>全部项目 <ChevronRight size={16} aria-hidden="true" /></button></header>
          <RecentProjects bridge={bridge} onSelect={onSelect} />
        </section>
        <section>
          <h2><a href="#creative-tools">示例镜头</a></h2>
          <div className="launch-reel">
            <div className="launch-art"><img src={shot.src} alt="" /></div>
            <div className="launch-sequence">
              <div className="launch-caption"><span>SHOT 0{selected + 1}</span>{shot.title}<small>{shot.scale}</small></div>
              <div className="launch-strip" role="radiogroup" aria-label="示例镜头">
                {shots.map(({ src, title }, index) => (
                  <label key={src} className="launch-shot">
                    <input id={selected === index ? "creative-tools" : undefined} type="radio" name="launch-shot"
                      checked={selected === index} onChange={() => setSelected(index)} aria-label={`镜头 0${index + 1}：${title}`} />
                    <img src={src} alt="" />
                  </label>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
