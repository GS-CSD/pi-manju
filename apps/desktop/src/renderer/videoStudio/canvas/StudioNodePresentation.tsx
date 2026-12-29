import {NodeImagePreview} from '../NodeImagePreview';
import {readCharacter} from '@jarvis/runtime/videoStudio/browser';
import {VideoGenerationPreview} from './VideoGenerationProgress';
import type {StoryboardFrames} from './storyboardFrames';
import { defaultSceneOutput } from '../modeling/sceneOutput';
import { useState } from "react";
import { ShotTableEditor } from './ShotTableEditor';
import { previewMediaUri } from "../previewMediaUri";
import { previewImageUri } from "../previewImageUri";
import { AudioLines, Clapperboard, Code2, FileText, Film, Image as ImageIcon, Layers3, Music2, ShieldCheck, Type, UserRound } from "lucide-react";
import { NodeWritingEditor, WRITING_NODE_TYPES } from './NodeWritingEditor';
import { motionProgramSchema, webModelingPlanSchema, threeSceneSchema, fullBlenderSceneSchema, type StudioAsset, type StudioNode, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { StoryboardCard } from "./StoryboardCard";
import { readShotContinuity } from "@jarvis/runtime/videoStudio/browser";

export type StudioNodeKind = "text" | "image" | "video" | "code" | "audio" | "music" | "script" | "storyboard" | "character" | "scene" | "timeline" | "quality" | "asset" | "blender";
const presentations = {
  text: { title: "AI 文本", label: "文本生成需求", placeholder: "描述要生成的内容、风格和字数…", hint: "选择文本模型，批准后生成 · 输入不会自动调用", icon: Type },
  image: { title: "图片工作台", label: "画面描述", placeholder: "描述主体、构图、光线与视觉风格…", hint: "参考图 → 画面描述 → 图片生成", icon: ImageIcon },
  video: { title: "视频工作台", label: "镜头与运动", placeholder: "描述画面内容、人物动作和镜头运动…", hint: "首帧 / 参考图 → 镜头运动 → 视频", icon: Film },
  code: { title: "代码视频工作台", label: "视觉目标与程序化运动", placeholder: "描述画面、材质、动画、镜头和视觉风格…", hint: "上传图片 → 多模态模型生成 HTML → 沙箱预览与录制", icon: Code2 },
  audio: { title: "配音工作台", label: "朗读文本", placeholder: "输入希望角色说出的台词或旁白…", hint: "台词 → 音色与语速 → 配音", icon: AudioLines },
  music: { title: "音乐工作台", label: "音乐描述", placeholder: "描述音乐情绪、曲风、乐器与节奏…", hint: "曲风与情绪 → 音乐生成", icon: Music2 },
  script: { title: "脚本编辑器", label: "剧本正文", placeholder: "场景一 · 内景 / 日\n画面：…\n角色对白：…", hint: "场景、动作与对白 · 保留原文格式", icon: FileText },
  storyboard: { title: "分镜表", label: "分镜内容", placeholder: "描述镜头的画面、景别和运动…", hint: "逐镜编排画面、景别与镜头运动", icon: Clapperboard },
  character: { title: "角色设定卡", label: "人物设定", placeholder: "姓名 / 身份\n外貌、服装与标志性特征\n性格、表情与一致性约束…", hint: "人物档案 · 固定视觉特征", icon: UserRound },
  scene: { title: "场景背景卡", label: "环境设定", placeholder: "地点与时代\n时间、天气与光线\n空间布局、色调与固定元素…", hint: "环境档案 · 统一空间与光线", icon: ImageIcon },
  timeline: { title: "剪辑工作台", label: "剪辑要求", placeholder: "描述镜头顺序、剪辑节奏和声音安排…", hint: "视频汇入 → 点击剪辑 → 导出 MP4 成片", icon: Layers3 },
  quality: { title: "质量检查", label: "质检要求", placeholder: "检查画面、声音、连续性和生成质量…", hint: "旁路检查媒体，不作为最终剪辑输出", icon: ShieldCheck },
  blender: { title: "Blender 3D 首帧", label: "渲染备注", placeholder: "导入 GLB 产品模型，在参数面板配置镜头并批准渲染…", hint: "本机 GLB → Blender 首帧 → 连接视频 image 端口", icon: Layers3 },
  asset: { title: "素材查看器", label: "素材备注", placeholder: "记录素材用途…", hint: "导入素材 · 不触发生成", icon: FileText }
} as const;

export function studioNodeKind(capabilityId: string): StudioNodeKind {
  const kinds: Record<string, StudioNodeKind> = { "brief.input": "text", "image.generate": "image", "image.edit": "image", "video.generate": "video", "code.video": "code", "audio.tts": "audio", "audio.music": "music", "script.write": "script", "storyboard.plan": "storyboard", "character.design": "character", "scene.design": "scene", "quality.evaluate": "quality", "timeline.compose": "timeline", "asset.import": "asset", "blender.render": "blender", "blender.video": "blender", "model.generate": "blender" };
  return kinds[capabilityId] ?? "text";
}
export function nodePresentation(node: StudioNode) {
  if(node.capabilityId==='storyboard.shot')return {...presentations.storyboard,title:'分镜子节点'};
  if(node.capabilityId==='image.generate' && node.params.portraitOf)return {...presentations.image,label:'定妆图要求',placeholder:'定妆图的背景、视角与构图，角色描述来自上游角色卡'};
  if(node.capabilityId==='image.generate' && node.params.timedShot)return {...presentations.image,label:'镜头描述',placeholder:'描述本镜的动作、位置、环境、构图和光线'};
  if(node.capabilityId==='storyboard.text')return {...presentations.text,title:'本镜文本',label:'镜头描述',hint:'本镜动作、环境、构图和光线，角色外观由定妆图提供'}; if (node.capabilityId === "video.style") return { ...presentations.video, title:"视频画风参考", label:"风格说明", hint:"上传参考视频，提取画风用于生成" }; if (node.capabilityId === "model.generate") return { ...presentations.blender, title: "3D 场景", hint: "搭建场景 → 预演 → 导出 MP4" }; return node.capabilityId === "blender.video" ? { ...presentations.blender, title: "Blender 环绕渲染 · MP4", hint: "本机 GLB → 环绕 MP4 → 视频模型 video 端口" } : presentations[studioNodeKind(node.capabilityId)]; }
export function placeNewStudioNode(preferred: { x: number; y: number }, nodes: StudioNode[], capabilityId?: string) {
  const position = { ...preferred };
  const space = (kind?: string) => kind === 'storyboard.plan' ? 850 : 430;
  for (const node of [...nodes].sort((left, right) => left.position.x - right.position.x)) {
    if (position.y < node.position.y + 440 && position.y + 440 > node.position.y
      && position.x < node.position.x + space(node.capabilityId) && position.x + space(capabilityId) > node.position.x) {
      position.x = node.position.x + space(node.capabilityId);
    }
  }
  return position;
}
export function StudioNodeIcon({ node }: { node: StudioNode }) { const Icon = nodePresentation(node).icon; return <Icon size={18} />; }

function MediaPreview({ asset }: { asset: StudioAsset }) {
  if (asset.kind === "image") return <img alt={asset.name} src={previewImageUri(asset.uri)} />;
  if (asset.kind === "video") return <video aria-label={asset.name} className="nodrag nopan nowheel" playsInline controls onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()} preload="metadata" src={previewMediaUri(asset)} />;
  if (asset.kind === "audio") return <audio aria-label={asset.name} className="nodrag nowheel" controls preload="none" src={previewMediaUri(asset)} />;
  if (asset.kind === "text" && asset.text !== undefined) return <pre className="studio-asset-text-preview nodrag nowheel">{asset.text}</pre>;
  return <span className="studio-media-empty"><FileText size={26} /><small>{asset.name}</small></span>;
}

export function StudioNodeContent({ sceneVideo,node, shotFrames, linkedText, preview, firstFrame, selected, onPromptChange, timeline, editingSummary }: {
  sceneVideo?:string;node: StudioNode; shotFrames?:StoryboardFrames; linkedText?:string; preview?: StudioAsset; firstFrame?: StudioAsset; selected?: boolean; onPromptChange?(value: string): void; timeline?: VideoProject["timeline"]; editingSummary?: { sources: number; ready: number };
}) {
  const kind = studioNodeKind(node.capabilityId);
  const generatedText = preview?.kind === 'text' ? preview.text : undefined;
  const content = generatedText ?? String(node.params.prompt ?? "");
  const resultLabel = generatedText !== undefined ? (node.status === 'succeeded' || node.status === 'cached' ? '生成结果' : '上次结果 · 待更新') : '编辑内容';
  const presentation = nodePresentation(node);
  const Icon = presentation.icon;
  if (node.capabilityId === "model.generate") {
    if(sceneVideo)return <div className="studio-media-sheet" aria-label="建模视频预览">
      <div className="studio-media-stage"><video className="scene-card-video nodrag nowheel" aria-label={node.title+'成片'} src={sceneVideo} muted playsInline preload="metadata" onClick={event=>event.stopPropagation()} controls/></div>
      <p>已生成视频</p></div>;
    const code = threeSceneSchema.safeParse(node.params.modelingPlan);
    if(code.success)return <div className="studio-scene-sheet" aria-label="Three.js 场景预览"><div className="studio-scene-grid"><Layers3 size={38}/><span>JS</span></div><div className="studio-scene-summary"><strong>Three.js 场景</strong><small>几何 · 材质 · 灯光 · 相机动画</small></div><div className="studio-node-chips"><span>{code.data.output.aspectRatio} · {code.data.output.resolution}</span><span>{code.data.durationSeconds} 秒</span></div><small>点击查看实时预览</small></div>;
    const full = fullBlenderSceneSchema.safeParse(node.params.modelingPlan);
    if (full.success) return <div className="studio-scene-sheet" aria-label="完整 Blender 场景卡片"><div className="studio-scene-grid" aria-hidden="true"><Layers3 size={38}/><span>BLEND</span></div><div className="studio-scene-summary"><strong>Blender 场景</strong><small>几何 · 材质节点 · 灯光 · 相机动画</small></div><div className="studio-node-chips"><span>{full.data.output.aspectRatio} · {full.data.output.resolution}</span><span>{full.data.durationSeconds} 秒 · {full.data.fps} FPS</span></div><small className="studio-scene-caption">点击查看渲染预览</small></div>;
    const parsed = webModelingPlanSchema.safeParse(node.params.modelingPlan), plan = parsed.success ? parsed.data : undefined;
    const camera = plan?.cameras?.find(item => item.id === plan.activeCameraId), output=parsed.success?plan?.output:defaultSceneOutput;
    return <div className="studio-scene-sheet" aria-label="建模参考卡片"><div className="studio-scene-grid" aria-hidden="true"><Layers3 size={38}/><span>3D</span></div>
      <div className="studio-scene-summary"><strong>{plan?.objects.length ? `${plan.objects.length} 个场景对象` : "从空白场景开始"}</strong><small>{plan?.objects.length ? `${plan.objects.filter(item=>!item.hidden).length} 个可见 · ${plan.cameras?.length??0} 个机位` : "添加物体，设置机位与镜头运动"}</small></div>
      <div className="studio-node-chips"><span>{output?.aspectRatio??'跟随视口'}{output?` · ${output.resolution}`:''}</span><span>{plan?.durationSeconds??4} 秒</span>{camera?.motion?.follow?<><span>{`跟随 · ${plan?.objects[camera.motion.follow.objectIndex]?.name??'主体'}`}</span><span>连续运镜</span></>:<span>{camera?.motion?`${(camera.motion.waypoints?.length??0)+2} 个运镜关键帧`:'固定镜头'}</span>}</div>
      <small className="studio-scene-caption">场景预演 → 导出 MP4 → 剪辑</small>
    </div>;
  }
  if(node.capabilityId==='storyboard.shot'){
    const n=Number(node.params.sequence);
    const frame=shotFrames?.get(n);
    return <div className="studio-media-sheet" aria-label={'第 '+n+' 镜图文'}>
      <div className="studio-media-stage">{frame?.asset?<MediaPreview asset={frame.asset}/>:<div className="studio-media-empty">
        <Clapperboard size={26}/><strong>镜 {String(n).padStart(2,'0')} · {String(node.params.duration)} 秒</strong><small>{frame?.issue??'待接入首帧'}</small>
      </div>}</div>
      <p>{linkedText||'等待本镜文本'}</p>
      <div className="studio-node-chips"><span>{String(node.params.duration)} 秒</span><span>{String(node.params.framing||'景别待定')}</span><span>{String(node.params.motion||'固定')}</span></div>
    </div>;
  }
  if (kind === "code") {
    const program = motionProgramSchema.safeParse(node.params.motionProgram);
    const source = program.success ? program.data.html : generatedText;
    return <div className="studio-media-sheet is-code" aria-label="代码视频卡片">
      <div className="studio-media-stage"><div className="studio-media-empty">
        <Code2 size={30}/><strong>{source ? "动画源码已就绪" : "等待生成动画代码"}</strong>
        <small>{program.success ? `Canvas · ${program.data.durationSeconds} 秒 · 可后台导出` : generatedText ? "打开节点预览、复核并录制 MP4" : "输入画面描述，或添加参考图"}</small>
      </div></div>
      <p>{program.success ? program.data.title : String(node.params.prompt ?? "描述要生成的程序化画面")}</p>
      <div className="studio-node-chips"><span>{source ? `${source.length.toLocaleString()} 字符` : "尚无代码"}</span><span>沙箱渲染</span></div>
    </div>;
  }
  if (kind === "blender") return <div className="studio-media-sheet is-blender" aria-label="建模参考卡片"><div className="studio-media-stage">{preview ? <MediaPreview asset={preview} /> : <div className="studio-media-empty"><Layers3 size={30} /><strong>{node.capabilityId === "blender.video" ? "GLB → MP4 环绕视频" : "GLB → PNG 首帧"}</strong><small>导入已有模型，配置镜头后批准渲染</small></div>}</div><div className="studio-node-chips"><span>{Number(node.params.width??1024)} × {Number(node.params.height??1024)}</span><span>{node.capabilityId === "blender.video"?`${Number(node.params.durationSeconds??4)} 秒`:'PNG 首帧'}</span></div></div>;
  if (kind === "text") return <div className="studio-note-sheet" aria-label="文本便签卡片">
    {generatedText !== undefined && <div className="studio-sheet-eyebrow">{resultLabel}</div>}
    {selected && onPromptChange && generatedText === undefined ? <textarea key={content} className="nodrag nowheel" aria-label="画布文本内容" defaultValue={content} placeholder={presentation.placeholder} onBlur={event => { if (event.target.value !== content) onPromptChange(event.target.value); }} /> : <p className="nowheel nodrag nopan" tabIndex={0}>{content || presentation.placeholder}</p>}
    <small>{content.length} 字符 · {generatedText !== undefined ? '点击节点查看完整结果' : '本地保存'}</small>
  </div>;
  if (kind === "script") return <div className="studio-script-sheet" aria-label="剧本卡片"><div className="studio-sheet-eyebrow">剧本 <span>{generatedText !== undefined ? resultLabel : '正文'}</span></div><pre>{content || "场景 / 时间\n\n在这里编写画面、动作与对白。"}</pre><small>{content ? `${content.split("\n").length} 行正文` : "尚未编写剧本"}</small></div>;
  if (kind === "storyboard") return <StoryboardCard frames={['draft','cached','succeeded'].includes(node.status) ? shotFrames : undefined} text={linkedText ?? content} generated={!!linkedText || generatedText !== undefined}
    status={linkedText ? '上游文本' : resultLabel} awaitingResult={!!node.providerBinding && generatedText === undefined}/>;
  if (kind === "quality") return <div className="studio-quality-sheet" aria-label="质量检查卡片"><div className="studio-sheet-eyebrow"><ShieldCheck size={15} /> 质量检查 <span>旁路报告</span></div><strong>检查画面、声音与连续性</strong><p>{content || "等待上游媒体生成后进行质检"}</p><small>质检结果用于返修建议，不改变最终剪辑节点位置。</small></div>;
  if (kind === "timeline") {
    if (preview?.kind === 'video' && node.status === 'succeeded') return <div className="studio-final-preview">
      <MediaPreview asset={preview}/>
      <small>已导出成片 · {preview.durationSeconds?.toFixed(2)} 秒</small>
    </div>;
    const end = Math.max(0,...(timeline?.clips.map(clip=>clip.startSeconds+(clip.sourceOutSeconds-clip.sourceInSeconds))??[]));
    return <div className="studio-mini-edit" aria-label="剪辑轨道卡片"><div className="studio-sheet-eyebrow">剪辑时间线 <span><b>{timeline?.clips.length??0} 个片段</b> · {end.toFixed(1)} 秒</span></div>
      {editingSummary&&<div className="studio-edit-input-summary"><Layers3 size={13}/><span>{editingSummary.sources} 个产物节点 · {editingSummary.ready} 个素材就绪</span></div>}
      {(["video", "voice", "music"] as const).map(trackKind=>{
        const tracks=timeline?.tracks.filter(track=>track.kind===trackKind)??[],clips=timeline?.clips.filter(clip=>tracks.some(track=>track.id===clip.trackId))??[];
        return <div className={`studio-mini-lane is-${trackKind}`} key={trackKind}><small>{{video:'画面',voice:'配音',music:'音乐'}[trackKind]}</small><div>{clips.length?clips.map(clip=><i key={clip.id} title={`${clip.startSeconds.toFixed(1)} 秒 · ${((clip.sourceOutSeconds-clip.sourceInSeconds)).toFixed(1)} 秒`} style={{left:`${clip.startSeconds/end*100}%`,width:`${(clip.sourceOutSeconds-clip.sourceInSeconds)/end*100}%`}}/>):<span>暂无片段</span>}</div></div>;
      })}<small>统一编排画面、声音与字幕</small></div>;
  }
  if (kind === "audio" || kind === "music") return <div className={`studio-sound-sheet is-${kind}`} aria-label={kind === "audio" ? "配音卡片" : "音乐卡片"}>
    <div className="studio-sound-heading"><Icon size={22} /><span>{kind === "audio" ? "配音 · 人声" : "音乐 · 配乐"}</span></div>
    {preview?.kind === "audio" ? <MediaPreview asset={preview} /> : <div className="studio-sound-placeholder"><Icon size={44}/><strong>{kind === 'audio' ? '让文字拥有声音' : '为画面创作音乐'}</strong><small>尚未生成音频 · 非实际波形</small><span>{kind === 'audio' ? '在下方输入台词，选择音色后生成' : '描述音乐的风格、情绪与节奏'}</span></div>}
    <p>{content || presentation.placeholder}</p><div className="studio-node-chips"><span>{kind === "audio" ? String(node.params.voice_id || "待选音色") : "情绪与曲风"}</span>{kind === "audio" ? <span>{Number(node.params.speed ?? 1)}× 语速</span> : <span>独立音乐节点</span>}</div>
  </div>;
  const actor=readCharacter(node);
  if(actor)return <div className="cast-card" aria-label={actor.name+' 角色卡'}>
    {firstFrame?.kind==='image'&&<NodeImagePreview compact key={firstFrame.id} uri={firstFrame.uri} title={actor.name+' 定妆图'}/>}
    <header>{!firstFrame&&<span>{Array.from(actor.name)[0]}</span>}
      <div><strong>{actor.name}</strong><small>{actor.shots.length?'出场 · '+actor.shots.map(n=>String(n).padStart(2,'0')).join(' / '):node.params.castScriptId?'待定妆后编排':'未出镜'}</small></div>
    </header>
    <small className="cast-field-title">角色描述</small><p title={actor.description}>{actor.description}</p>
    <small className="cast-field-title">外观特征</small><div className="cast-look" title={content}>{content}</div>
    <footer>{['queued','running','retrying'].includes(node.status)?'更新角色设定中…':actor.shots.length+' 镜 · '+(firstFrame?'已生成定妆图':'文字设定')}</footer>
  </div>;
  if (kind === "character" || kind === "scene") return <div className={`studio-profile-sheet is-${kind}`} aria-label={kind === "character" ? "角色档案卡片" : "场景档案卡片"}>
    <div className="studio-profile-image">{preview?.kind === "image" ? <MediaPreview asset={preview} /> : <><Icon size={34} /><small>{kind === "character" ? "人物参考" : "环境参考"}</small></>}</div>
    <div className="studio-profile-copy"><div className="studio-sheet-eyebrow">{kind === "character" ? "角色设定" : "场景设定"}</div><p>{content || presentation.placeholder}</p><small>{generatedText !== undefined ? resultLabel : '视觉一致性设定'}</small></div>
  </div>;
  if(node.capabilityId==='video.generate'||kind==='image'){
    const asset=preview??firstFrame;
    const pending = ['queued', 'running', 'retrying'].includes(node.status);
    const failed = node.status === 'failed';
    const contents=<>
      {asset ? <MediaPreview asset={asset}/> : <div className="mc-empty">
        <Icon size={32} strokeWidth={1.6} aria-hidden="true"/>
        {!pending && !failed && <strong>{kind === 'video' ? '添加视频描述' : '添加画面描述'}</strong>}
        <span>{content || (kind === 'video' ? '描述镜头运动或接入首帧' : '描述画面或接入参考图')}</span>
      </div>}
      {failed && <span className="mc-state is-error" role="status">生成失败，打开设置核对后重试</span>}
      {pending && kind === 'image' && <span className="mc-state" role="status">
        {node.status === 'queued' ? '排队中' : node.status === 'retrying' ? '正在重试' : '正在生成图片'}
      </span>}
      {kind==='video'&&preview&&firstFrame?.provenance.source==='derived'&&node.params.tailFrameId===firstFrame.id&&
        <span className="mc-input-tail" title="点击节点可核对原片末帧">
          <img loading="lazy" src={previewImageUri(firstFrame.uri)} alt="本次生成的接续输入"/>
          {firstFrame.provenance.params?.selection==='decoded_last_frame'?'上镜末帧':'历史输入'}
        </span>}
      {kind==='video'&&!preview&&firstFrame&&!failed&&!pending&&<small>{node.params.image_mode==='reference_image'?'图片参考':'首帧参考'} · 尚未生成视频</small>}
      {kind==='image'&&!preview&&firstFrame&&!failed&&!pending&&<small>参考图 · 尚未生成图片</small>}
      {!!preview&&node.status==='stale'&&<small>上次结果 · 待更新</small>}
    </>;
    return <div className="mc-stage" aria-label={kind==='video'?'视频生成卡片':'图片生成卡片'}>
      {kind==='video'?<VideoGenerationPreview node={node} poster={firstFrame?.kind==='image'?previewImageUri(firstFrame.uri):undefined}>{contents}</VideoGenerationPreview>:contents}
    </div>;
  }
  return <div className={`studio-media-sheet is-${kind}`} aria-label={kind === "video" ? "视频生成卡片" : "导入素材卡片"}>
    <div className="studio-media-stage">{preview ? <MediaPreview asset={preview} /> : kind === 'video' && firstFrame ? <MediaPreview asset={firstFrame} /> : <div className="studio-media-empty"><Icon size={30} /><strong>{kind === "video" ? "让画面动起来" : "等待你的第一张画面"}</strong><small>{kind === "video" ? "文字描述 / 首帧 / 参考图" : "文字描述 / 参考图片"}</small></div>}</div>
    {kind === 'video' && !preview && firstFrame && <small className="studio-first-frame-caption">{node.params.image_mode === 'reference_image' ? '图片参考' : '首帧参考'} · 尚未生成视频</small>}
    {kind === "video" ? <div className="studio-video-ruler" aria-hidden="true"><i /><i /><i /><i /><i /></div> : null}
    <p>{kind === "asset" ? (content || preview?.name || "导入素材后预览") : content || presentation.placeholder}</p><div className="studio-node-chips"><span>{kind === "video" ? `${Number(node.params.duration ?? 5)}s` : kind === "asset" ? ({image:"图片",video:"视频",audio:"音频",text:"文本",document:"文档",brand:"品牌素材",model:"模型",caption:"字幕"})[preview?.kind??"document"] : String(node.params.size || "默认尺寸")}</span><span>{kind === "video" ? String(node.params.resolution || "默认分辨率") : kind === "asset" && preview?.durationSeconds ? `${preview.durationSeconds.toFixed(1)} 秒` : "参考输入"}</span>{kind === "video" && readShotContinuity(node) ? <span>镜头 {readShotContinuity(node)!.sequence} · {readShotContinuity(node)!.relation === "continuation" ? "接续上一镜" : "连续性"}</span> : null}</div>
  </div>;
}

export function StudioNodePromptEditor({ node, disabled = false, onChange, onCharacterChange }: {
  node:StudioNode; disabled?:boolean; onChange(value:string):void; onCharacterChange?(field:'characterRole'|'prompt',value:string):void;
}) {
  const presentation = nodePresentation(node);
  const kind = studioNodeKind(node.capabilityId);
  const value = String(node.params.prompt ?? "");
  const actor=readCharacter(node);
  if(actor&&onCharacterChange){
    const prefix=actor.name+'：';
    const visual=value.startsWith(prefix)?value.slice(prefix.length):value;
    return <section key={node.id} aria-label={actor.name+' 角色设定'} className="cast-description-editor">
      <label>角色描述<textarea key={actor.description} aria-label="角色描述" disabled={disabled} defaultValue={actor.description}
        rows={3} maxLength={2000} placeholder="身份、性格、人物关系和动机"
        onBlur={e=>{if(!e.target.value.trim())e.target.value=actor.description;else if(!disabled&&e.target.value!==actor.description)onCharacterChange('characterRole',e.target.value.trim());}}/></label>
      <label>外观特征<textarea key={visual} aria-label="外观特征" disabled={disabled} defaultValue={visual}
        rows={3} maxLength={200} placeholder="稳定的脸型、发型、服装、配色和标志物"
        onBlur={e=>{if(!e.target.value.trim())e.target.value=visual;else if(!disabled&&e.target.value!==visual)onCharacterChange('prompt',prefix+e.target.value.trim());}}/></label>
      <small>用于定妆图。每镜动作、环境和光线在分镜表中编辑。</small>
    </section>;
  }
  if (kind === "storyboard") return <ShotTableEditor key={node.id} value={value} disabled={disabled} onChange={onChange} />;
  if (WRITING_NODE_TYPES.has(node.capabilityId)) return <NodeWritingEditor key={node.id} node={node} label={presentation.label} placeholder={presentation.placeholder} disabled={disabled} onChange={onChange}/>;
  return <PromptField key={JSON.stringify([node.id, value])} {...{ presentation, kind, value, disabled, onChange }}/>;
}

function PromptField({ presentation, kind, value, disabled, onChange }: {
  presentation: ReturnType<typeof nodePresentation>; kind: ReturnType<typeof studioNodeKind>;
  value: string; disabled: boolean; onChange(value: string): void;
}) {
  const [length, setLength] = useState(() => Array.from(value).length);
  return <label className={`studio-node-editor editor-${kind}`}><span>{presentation.label}<i aria-hidden="true">{length} 字</i></span>
    <textarea disabled={disabled} onChange={event => setLength(Array.from(event.target.value).length)} aria-label="节点内容" data-editor-kind={kind} defaultValue={value} placeholder={kind==='video'?'描述画面、动作和运镜，输入 @ 选择参考图…':kind==='image'&&presentation.label==='画面描述'?'描述主体、构图和光线，输入 @ 选择参考图…':presentation.placeholder} onBlur={event => { if (!disabled && event.target.value !== value) onChange(event.target.value); }} /><small>{kind === "audio" ? "这里的文字会作为朗读内容，不是画面提示词。" : presentation.hint}</small></label>;
}
