import { ArrowUpRight, Clapperboard, Layers3, PenLine } from "lucide-react";
import { isFrontendDev } from "./videoStudio/previewBridge";
import type { VideoStudioBridge } from "../videoStudioBridge";
import { StudioLandscape } from "./StudioLandscape";
import "./workspaceLauncher.css";

export type StudioEntry = { prompt?: string; projectCenter?: boolean };
type Props = { bridge?: VideoStudioBridge; onSelect(workspace:"video_studio", entry?:StudioEntry):void };

export function WorkspaceLauncher({bridge, onSelect}:Props):JSX.Element {
  const frontendOnly = !bridge?.loadProjectLibrary && isFrontendDev();
  const openProjects = () => onSelect("video_studio", {projectCenter:true});
  return <main aria-label="pi-漫剧 workspace launcher" className="workspace-launcher launch-home" id="creative-top">
    <div className="launch-stage">
      <div className="launch-art" aria-hidden="true"><StudioLandscape/></div>
      <header className="launch-header">
        <a className="launch-brand" href="#creative-top" aria-label="pi-漫剧首页"><span className="launch-mark">pi<span>/</span></span><strong>漫剧工作室</strong></a>
        <a className="launch-header-link" href="#creative-tools">创作流程</a>
      </header>
      <section className="launch-hero" aria-labelledby="launch-title">
        <div className="launch-copy">
          <p className="launch-eyebrow">AI 影像创作空间</p>
          <h1 id="launch-title">让故事<br/>跃入画面<span>。</span></h1>
          <p className="launch-description">在同一张画布上写剧本、编排分镜，<br/>再把镜头剪成一部短片。</p>
          <button type="button" className="launch-primary" onClick={openProjects} aria-describedby={frontendOnly ? "launch-dev" : undefined}>进入项目中心 <ArrowUpRight size={19} aria-hidden="true"/></button>
          {frontendOnly && <p id="launch-dev" className="launch-dev">前端预览不连接项目数据库。请用 <code>corepack pnpm start</code> 启动完整工作室。</p>}
        </div>
        <div className="launch-frame" aria-hidden="true"><i/><i/><i/><i/><span>01　/　暮色山海</span></div>
      </section>
    </div>
    <section className="launch-capabilities" id="creative-tools" tabIndex={-1} aria-label="创作工具">
      <article><PenLine/><div><h2>故事与剧本</h2><p>梳理情节，塑造角色</p></div></article>
      <article><Layers3/><div><h2>场景与镜头</h2><p>搭建场景，编排分镜与运镜</p></div></article>
      <article><Clapperboard/><div><h2>剪辑与成片</h2><p>剪辑画面，配上声音和字幕</p></div></article>
    </section>
  </main>;
}
