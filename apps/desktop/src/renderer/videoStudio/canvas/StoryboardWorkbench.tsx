import {ReferenceOrder,SceneReferences} from './ReferenceOrder';
import {CastPanel,CastFaces} from './ScriptCast';
import {boardCharacters} from '@jarvis/runtime/videoStudio/browser';
import {useHiddenModels,visibilityKey} from '../providers/cindy/modelVisibility';
import {tailFrameLabel,frameForRow,indexStoryboardFrames} from './storyboardFrames';
import { useMemo, useState } from 'react';
import { Box, Film, GitBranch, ImagePlus, Scissors, Settings2, Unplug, Workflow, Upload, X, Image as Picture } from 'lucide-react';
import { NodeImagePreview } from '../NodeImagePreview';
import { shotHierarchyOperations, formatShotTable, uploadedModelFrame, parseShotTable, parseTimedPrompt, storyboardScenes, storyboardVideo, storyboardTable, type BoardModelEngine, readTimedShot, shotImagePrompt, shotBasis, shotVideoAdapter, storyboardOperations, storyboardSource, supportsNodeCapability, videoDurations,
  type DiscoveredModel, type ProjectOperation, type ProviderBinding, type StoryboardSubmissionRoutes, type StoryboardImages, type ShotTableRow, type StudioNode, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { ProviderConnectionSummary } from '../../../videoStudioService';
import { ShotTableEditor } from './ShotTableEditor';
import './storyboardWorkbench.css';

const routeKey = (b: ProviderBinding) => JSON.stringify([b.connectionId,b.modelId,b.operationId]);
function existingRoute(project: VideoProject, board: StudioNode, role: 'image'|'video') {
  const keys = new Set<string>();
  for (const node of project.graph.nodes) {
    if (!node.providerBinding || node.capabilityId !== `${role}.generate`) continue;
    try { if (readTimedShot(node)?.boardId === board.id) keys.add(routeKey(node.providerBinding)); } catch { /* diagnosed on sync */ }
  }
  return keys.size === 1 ? [...keys][0] : '';
}

export function StoryboardWorkbench({ project, board, models, providers, frameSelection, disabled, createId, apply, submit, submitDirect, copyResult, configure, connectCodex, defaultEngine, openOutput, uploadModelImage, activeTask, recentShots, importShots }: {
  frameSelection?:{key:string;select(key:string):void};
  activeTask?:{busy:boolean;cancel():void;resume?:()=>void};
  uploadModelImage?(row:ShotTableRow,sequence:number,shared:string,file?:File):Promise<void>;
  recentShots?:{count:number;request:string}; importShots?(request:string):void;
  defaultEngine?: BoardModelEngine; openOutput?(id:string):void;
  project: VideoProject; board: StudioNode; models: DiscoveredModel[]; providers: ProviderConnectionSummary[]; disabled: boolean;
  createId(prefix: string): string; apply(operations: ProjectOperation[], summary: string): boolean|void;
  copyResult(text: string): void; configure(): void; connectCodex?():void; submit?(routes: StoryboardSubmissionRoutes): void; submitDirect?(videoId: string): void;
}) {
  const [chain,setChain]=useState(()=>!project.graph.nodes.some(n=>n.capabilityId==='video.generate' &&
    n.params.timedShot && typeof n.params.timedShot==='object' && !Array.isArray(n.params.timedShot) &&
    n.params.timedShot.boardId===board.id && n.params.chainFromTail===false));
  const [imageError,setImageError]=useState('');
  const [syncNotice,setSyncNotice]=useState('');
  const [localKey, setImage] = useState(() => existingRoute(project, board, 'image'));
  const imageKey=frameSelection?.key??localKey;
  const [videoKey, setVideo] = useState(() => existingRoute(project, board, 'video'));
  const [engine,setEngine]=useState<BoardModelEngine>();
  const [scope,setScope]=useState<'all'|number>('all');
  const [outputError,setOutputError]=useState('');
  const [showPrompt, setShowPrompt] = useState(false);
  const hidden=useHiddenModels();
  const options = useMemo(() => models.flatMap(model => {
    if(hidden.has(visibilityKey(model.connectionId,model.remoteId)) && ![imageKey,videoKey].some(key=>model.capabilities.some(cap=>routeKey({connectionId:model.connectionId,modelId:model.remoteId,operationId:cap.operationId})===key)))return [];
    const provider = providers.find(p => p.id === model.connectionId);
    if (!provider) return [];
    return model.capabilities.flatMap(cap => {
      if (!cap.verified || cap.status === 'rejected' || !cap.operationId) return [];
      const video = supportsNodeCapability('video.generate', cap.id);
      if (!video && !supportsNodeCapability('image.generate', cap.id)) return [];
      const adapter = video ? shotVideoAdapter(provider.manifestId,model.remoteId) : undefined;
      if (video && !adapter && provider.manifestId!=='dashscope-wan27-t2v') return [];
      const route = {connectionId:model.connectionId, modelId:model.remoteId, operationId:cap.operationId};
      const seconds = videoDurations(provider.manifestId==='dashscope-wan27-t2v'?'wan27-t2v':adapter,model.remoteId);
      const range = seconds.length <= 2 ? seconds.join('/') : `${seconds[0]}–${seconds.at(-1)}`;
      return [{route, video, adapter, manifestId:provider.manifestId, key:routeKey(route), label:`${provider.name} · ${provider.manifestId==='studio-codex-image' ? model.remoteId : model.displayName}${video ? ` · ${range} 秒` : ''}`}];
    });
  }),[models,providers,hidden,imageKey,videoKey]);
  const image = options.find(item => !item.video && item.key === imageKey);
  const video = options.find(item => item.video && item.key === videoKey);
  const source = useMemo(() => {
    try { return {...storyboardSource(project,board),error:''}; }
    catch (e) { return {text:'',generated:false,error:(e as Error).message}; }
  },[project,board]);
  const continuous=project.graph.nodes.find(n=>n.capabilityId==='video.generate'&&n.params.continuousBoardId===board.id);
  const firstVideo = project.graph.nodes.find(node => {
    const tag = node.params.timedShot;
    return node.capabilityId==='video.generate' && tag && typeof tag === 'object' && !Array.isArray(tag) && tag.boardId === board.id && tag.order === 1;
  });
  const firstTag=firstVideo?.params.timedShot;
  const direct=firstTag && typeof firstTag==='object' && !Array.isArray(firstTag) && firstTag.direct ? firstVideo : undefined;
  const frames = useMemo(()=>indexStoryboardFrames(project).get(board.id),[project,board.id]);
  const canChain=!video || !!video.adapter;
  const chainFromTail=canChain && chain;
  const routes = image && video?.adapter ? {image:image.route,video:video.route,adapter:video.adapter,chainFromTail} : undefined;
  const preview = useMemo(() => {
    if (!image || !video?.adapter || source.error) return;
    let serial = 0;
    try {
      return storyboardOperations(project,board.id,{image:image.route,video:video.route,adapter:video.adapter,chainFromTail},prefix => `${prefix}_preview_${++serial}`);
    } catch (error) { return (error as Error).message; }
  },[project, board.id, image, video, source.error, chainFromTail]);
  const plan = typeof preview === 'object' ? preview : undefined;
  const segments = plan?.drafts.map(d => d.shot).filter(s => s.role === 'video') ?? [];
  const generated = segments.reduce((sum,s) => sum+s.request,0);
  const used = segments.reduce((sum,s) => sum+Math.round(s.duration*1000),0)/1000;
  const changes = plan?.operations.filter(op => op.type === 'bindProvider').length ?? 0;
  const removed = plan?.operations.filter(op => op.type === 'removeNode').length ?? 0;
  const linked = 'linked' in source && source.linked;
  const readOnly = !!linked || (source.generated && !showPrompt);
  const prompt = String(board.params.prompt ?? '');
  function generateImages(selection: StoryboardImages) {
    if (disabled || !image || !submit) return;
    const changed = [...(frames ?? [])].filter(([sequence,{node}]) => sequence === selection && node.providerBinding && routeKey(node.providerBinding) !== image.key);
    if (changed.length && !window.confirm(`将更换 ${changed.length} 个首帧的文生图模型，关联视频可能过期。本次不生成视频。继续核对用量？`)) return;
    submit({image:image.route, imagesOnly:selection});
  }
  const cast=useMemo(()=>boardCharacters(project,board.id),[project,board.id]);
  function renderPrompt(row:ShotTableRow,sequence:number,shared:string){
    if(direct||!row.description.trim())return <CastFaces cards={cast} sequence={sequence}/>;
    const {node}=frameForRow(frames,sequence,shared,row);
    const local=shotImagePrompt(shared,row);
    const tag=node?.capabilityId==="image.generate" ? readTimedShot(node) : undefined;
    const prompt=tag && node && shotBasis(String(node.params.prompt))!==tag.basis ? String(node.params.prompt) : local;
    const portraits=framePortraits(node?.id);
    function framePortraits(id?:string){
      if(!id)return 0;
      const refs=new Set(project.graph.edges.filter(e=>e.targetNodeId===id&&e.targetPortId==='reference').map(e=>e.sourceNodeId));
      return project.graph.nodes.filter(n=>refs.has(n.id)&&n.params.portraitOf).length;
    }
    return <><CastFaces cards={cast} sequence={sequence}/><details className="shot-prompt"><summary aria-label={'第 '+sequence+' 镜文生图提示词'}>提示词</summary>
      <div>{prompt}</div>
      <small>{Array.from(prompt.trim()).length} 字符{portraits>0?' · 角色参考图 '+portraits+' 张':''}{sequence>1?' · 另附上一镜图片':''}</small></details></>;
  }
  function renderImage(row: ShotTableRow, sequence: number, shared: string) {
    const {node:frame,asset,issue} = frameForRow(frames,sequence,shared,row);
    const tail=!!frames?.get(sequence)?.tail;
    const reuse = !tail && asset && (!image || (frame?.providerBinding && routeKey(frame.providerBinding) === image.key));
    let uploaded,problem='';
    try{uploaded=uploadedModelFrame(board,row,sequence,shared,project);}catch(e){problem=(e as Error).message;}
    const change=async(file?:File)=>{
      setImageError('');
      try{await uploadModelImage?.(row,sequence,shared,file);}catch(e){setImageError((e as Error).message);}
    };
    const preview=uploaded??asset;
    const uploadTitle=uploaded?'替换参考图':'上传参考图';
    return <div className="shot-still">
      {preview?<NodeImagePreview compact key={preview.id+preview.uri} title={'第 '+sequence+(uploaded?' 镜建模参考':' 镜首帧')} uri={preview.uri}/>:
        <div className="shot-picture-placeholder" role="img" aria-label={'第 '+sequence+' 镜待生图'}><Picture size={22}/></div>}
      {tail && !uploaded && <small title={tailFrameLabel(asset)}>{tailFrameLabel(asset)}</small>}
      <div className="shot-still-tools">
        {!direct&&!uploaded&&!reuse&&<button type="button" aria-label={'第 '+sequence+' 镜文生图'} disabled={disabled||!submit||!image||!row.description.trim()}
          title={!image?'请先在输出设置选择图片模型':'文生图'} onClick={()=>generateImages(sequence)}><ImagePlus size={15}/></button>}
        {uploadModelImage&&<label title={uploadTitle}><Upload size={15}/>
          <input type="file" accept="image/png,image/jpeg,image/webp" aria-label={'第 '+sequence+' 镜上传建模参考图'}
            disabled={disabled||!row.description.trim()} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void change(file);}}/>
        </label>}
        {(uploaded||problem)&&<button type="button" disabled={disabled} aria-label={'移除第 '+sequence+' 镜建模图'} title="移除建模图" onClick={()=>void change()}><X size={15}/></button>}
      </div>
      {problem&&<small role="alert">{problem}</small>}
      {issue&&!uploaded&&issue!=='待生图'&&<small>{issue}</small>}
    </div>;
  }
  const table=useMemo(()=>{
    try{return storyboardTable(source.text,source.generated);}catch{return {shared:'',rows:[]};}
  },[source.text,source.generated]);
  const rows=table.rows;
  const chosenEngine=engine ?? defaultEngine ?? 'three';
  function deliver(kind:'scene'|'video'){
    if (disabled || !openOutput) return;
    setOutputError('');
    try {
      if(kind==='scene'){
        const result=storyboardScenes(project,board.id,scope,chosenEngine,createId);
        if(result.operations.length && apply(result.operations,'按分镜创建建模节点')===false)return;
        openOutput(result.nodeIds[0]);
      }else{
        const result=storyboardVideo(project,board.id,video ? {binding:video.route,manifestId:video.manifestId}:undefined,createId,chainFromTail);
        if(result.operations.length && apply(result.operations,'将分镜送到视频节点')===false)return;
        openOutput(result.nodeId);
      }
    }catch(error){setOutputError(error instanceof Error?error.message:'无法创建分镜输出');}
  }
  const completed=rows.filter((row,i)=>{
    try{return uploadedModelFrame(board,row,i+1,table.shared,project) || frameForRow(frames,i+1,table.shared,row).asset;}
    catch{return false;}
  }).length;
  function modelSelect(isVideo:boolean){
    const label=isVideo?'视频模型':'首帧模型';
    return <select aria-label={label} disabled={disabled} value={(isVideo ? video : image)?.key ?? ''}
      title={(isVideo ? video : image)?.label ?? label}
      onChange={event => (isVideo ? setVideo : frameSelection?.select??setImage)(event.target.value)}>
      <option value="">{isVideo ? '选择视频模型（可选）' : '选择图片模型'}</option>
      {options.filter(o => o.video === isVideo).map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
    </select>;
  }
  const footer = <aside className="shot-plan" aria-label="分镜输出设置">
    <CastPanel cards={cast} project={project} open={openOutput} createId={createId} apply={apply} disabled={disabled}/>
    {linked && <div className="shot-plan-switch"><span>来自上游文本，随原文更新</span>
      <button type="button" disabled={disabled} onClick={()=>apply([{type:'setNodeParams',nodeId:board.id,params:{...board.params,prompt:source.text}}],'采用上游分镜表')}>转为本地编辑</button></div>}
    {source.generated && <div className="shot-plan-switch"><button type="button" onClick={() => setShowPrompt(!showPrompt)}>{showPrompt ? '返回分镜结果' : '修改生成要求'}</button>
      {readOnly && <button type="button" disabled={disabled} onClick={() => copyResult(source.text)}>复制为可编辑分镜</button>}</div>}
    {source.error && <p role="alert">{source.error}</p>}
    {!readOnly&&!board.providerBinding&&(!!rows.length||!!board.params.shotScriptId)&&<button type="button" className="shot-still-batch" disabled={disabled}
      onClick={()=>{try{
        const table=storyboardTable(String(board.params.prompt??''),false);
        const ops=shotHierarchyOperations(project,board,table,createId);
        if(ops.length&&apply(ops,'展开分镜子节点')===false)return;
        setImageError('');setSyncNotice(ops.length?'分镜子节点已同步。':'所有分镜子节点均已连接。');
      }catch(e){setImageError((e as Error).message);}}}>{board.params.shotScriptId?'同步分镜子节点':'展开分镜子节点'}</button>}
    {!source.error && !direct && <section>
      <h4><ImagePlus/>分镜画面<span>{completed} / {rows.length} 已就绪</span></h4>
      {modelSelect(false)}
      <p>{continuous?'每阶段参考前一张图，上传画面优先。':'仅生图时，逐镜参考上一镜图片。视频接续方式在下方设置。'}</p>
      <button type="button" className="shot-still-batch" disabled={disabled || !submit || !image || !rows.length} onClick={() => generateImages('all')}>批量文生图</button>
      {image?.route.operationId==='codex.image' && <p>每镜单独请求，受 ChatGPT 账号权限和额度限制。</p>}
    </section>}
    {openOutput && !source.error && <section>
      <h4><Box/>三维建模<span>按镜创建</span></h4>
      <div className="shot-scene-options"><select aria-label="建模范围" value={scope} disabled={disabled} onChange={e=>setScope(e.target.value==='all'?'all':Number(e.target.value))}>
          <option value="all">全部镜头 · {rows.length} 镜</option>
          {rows.map((row,i)=><option key={i} value={i+1}>第 {i+1} 镜 · {row.duration} 秒</option>)}
        </select>
        <select aria-label="分镜建模引擎" value={chosenEngine} disabled={disabled} onChange={e=>setEngine(e.target.value as BoardModelEngine)}>
          <option value="three">Three.js</option><option value="blender">Blender</option>
        </select>
      </div>
        <button type="button" disabled={disabled||!rows.length} onClick={()=>deliver('scene')}>转为建模节点</button>
    </section>}
    {!source.error && continuous && <section>
      <h4><Film/>一镜到底<span>{rows.length} 个阶段 · {String(continuous.params.duration)} 秒</span></h4>
      <p>先列角色和场景，再按时间排列分镜图。相同图片复用编号，待生成图片暂占一位。</p>
      <SceneReferences key={continuous.id} video={continuous} project={project} apply={apply} disabled={disabled}/>
      <ReferenceOrder project={project} video={continuous} expanded/>
      <button type="button" disabled={disabled||!submitDirect} onClick={()=>submitDirect?.(continuous.id)}>审阅并运行连续运镜</button>
      {openOutput&&<button type="button" disabled={disabled} onClick={()=>openOutput(continuous.id)}>查看视频节点</button>}
    </section>}
    {!source.error && !continuous && <section>
      <h4><Film/>视频<span>{firstVideo?'已连接':video?'按时长切分':'整表输入'}</span></h4>
      {!direct && modelSelect(true)}
      {!direct && canChain && <label className="shot-tail-mode">
        <input type="checkbox" checked={chain} disabled={disabled} onChange={e=>setChain(e.target.checked)}/>
        自动接续上一段尾帧
      </label>}
      {chainFromTail && !direct && <p>下一段使用上一段完整原视频的最后一帧和本镜描述，分镜时长只影响剪辑。上传图优先，取帧失败即停止。{(video?.adapter==='kling-video'||video?.adapter==='kling-flash')?'可灵同时参考首镜原图。':''}</p>}
      {openOutput && <button type="button" disabled={disabled||!rows.length} onClick={()=>deliver('video')}>{firstVideo?'查看视频节点':'送到视频节点'}</button>}
      {direct?.params.chainFromTail===true && <p>按顺序逐段生成，使用上段原视频末帧接续。</p>}
      {video?.adapter==='liblib-video' && <p>LiblibAI 需要公网 HTTPS 首帧。自动接续本地尾帧需配置公网签名地址。</p>}
      {video && !canChain && <p>该模型只接收文字。要接续上段尾帧，请选择 Wan 2.7 图生视频。</p>}
      {direct && <div className="shot-plan-switch">
      <button type="button" disabled={disabled || !submitDirect} onClick={() => submitDirect?.(direct.id)}><Scissors size={14}/>自动切分并提交</button>
      <button type="button" disabled={disabled} onClick={() => copyResult(source.text)}><ImagePlus size={14}/>复制分镜做文生图</button>
      <p>沿用视频节点的模型和素材，仅提交缺少结果或已过期的片段。</p>
    </div>}
    </section>}
    {outputError && <p role="alert">{outputError}</p>}
    {!source.error && !continuous && !direct && image && video && <section>
      <h4><Workflow/>批量流程</h4>
      {typeof preview === 'string' ? <p role="alert">{preview}</p> : plan ? <details className="shot-plan-breakdown">
        <summary>{chainFromTail ? '首镜起步' : (plan.drafts.length-segments.length)+' 张首帧'} · {segments.length} 段视频　请求 {generated} 秒 / 成片 {used} 秒</summary>
        {segments.map(s => <div key={s.order}>镜 {s.sequence} · 第 {s.part} 段　{s.start}–{Math.round((s.start+s.duration)*1000)/1000} 秒　生成 {s.request} 秒{ s.request !== s.duration && ` → 裁至 ${s.duration} 秒`}</div>)}
        {!chainFromTail && segments.some(s => s.part > 1) && <p>长镜分段共用同一首帧，动作衔接需预览确认。</p>}
      </details> : null}
        <button type="button" disabled={disabled || !plan?.operations.length} onClick={() => {
          if (!routes || !plan?.operations.length) return;
          if ((removed || changes) && !window.confirm(`同步将移除 ${removed} 个多余草稿，更新 ${changes} 个模型绑定。已有结果可能过期，不会执行生成。继续？`)) return;
          apply(storyboardOperations(project,board.id,routes,createId).operations,'按分镜时间同步首帧与视频节点');
        }}><GitBranch size={14}/>{plan && !plan.operations.length ? '节点已同步' : '按时间展开节点'}</button>
        <button type="button" className="shot-plan-apply" disabled={disabled || !plan || !submit} title={submit ? '只运行当前分镜表，按镜头和视频模型时长切分' : '当前服务不支持分段提交'} onClick={() => {
          if (!routes || !plan || !submit) return;
          if ((removed || changes) && !window.confirm(`将移除 ${removed} 个多余草稿，更新 ${changes} 个模型绑定。已有结果可能过期。继续核对提交用量？`)) return;
          submit(routes);
        }}><Scissors size={14}/>自动切分并提交</button>
    </section>}
    {!direct && <div className="shot-plan-links">
      <button type="button" aria-label="配置并验证模型" disabled={disabled} onClick={configure}><Settings2/>模型配置</button>
      {connectCodex && !providers.some(p=>p.manifestId==='studio-codex-image') && <button type="button" disabled={disabled} onClick={connectCodex}><Unplug/>连接 Codex Image</button>}
    </div>}
  </aside>;
  if (board.providerBinding && !readOnly) return <div className="studio-composer-draft">
    <label className="studio-node-editor editor-storyboard"><span>生成要求</span>
      <textarea key={prompt} disabled={disabled} aria-label="分镜生成要求" placeholder="接入文本节点，可连接图片节点作视觉参考。填写镜头数量、总时长和风格要求…" defaultValue={prompt}
        onBlur={event => { if (!disabled && event.target.value !== prompt) apply([{type:'setNodeParams',nodeId:board.id,params:{...board.params,prompt:event.target.value}}],'修改分镜生成要求'); }}/>
    </label>
    {activeTask&&<section>{activeTask.resume&&<button type="button" disabled={activeTask.busy} onClick={activeTask.resume}>继续原任务（可能计费）</button>}
      <button type="button" disabled={activeTask.busy} onClick={activeTask.cancel}>取消任务</button></section>}
    {board.providerBinding&&!source.generated&&!activeTask&&<button type="button" disabled={disabled}
      onClick={()=>apply([{type:'bindProvider',nodeId:board.id}],'解除旧分镜文本模型绑定')}>解除旧绑定，使用本地分镜</button>}
    <small>{board.outputAssetIds.length && !source.generated ? '上次结果已过期。' : ''}生成六列分镜表：编号、时长、景别、运镜、画面、镜头分析。</small>
    {source.generated && <button type="button" onClick={() => setShowPrompt(false)}>返回分镜结果</button>}
  </div>;
  function updateBoard(value:string){
    setImageError('');
    try{
      const parsed=parseShotTable(value)?undefined:parseTimedPrompt(value);
      const params={...board.params,prompt:parsed?formatShotTable(parsed):value};
      const ops:ProjectOperation[]=[{type:'setNodeParams',nodeId:board.id,params}];
      const structured=parsed??parseShotTable(value);
      if(structured && (board.params.shotScriptId||parsed)){
        ops.push(...shotHierarchyOperations(project,{...board,params},structured,createId));
      }
      apply(ops,'编辑分镜表');
    }catch(e){setImageError((e as Error).message);}
  }
  let allowImport=false;
  try{allowImport=!readOnly&&!board.providerBinding&&board.status==='draft'&&!board.outputAssetIds.length&&!parseShotTable(prompt)&&!parseTimedPrompt(prompt);}catch{/* preserve broken tables */}
  return <div className="studio-composer-draft">
    {imageError?<p role="alert">{imageError}</p>:syncNotice&&<p role="status">{syncNotice}</p>}
    {allowImport&&recentShots&&importShots&&<button type="button" className="shot-from-chat" disabled={disabled}
      onClick={()=>{try{importShots(recentShots.request);}catch(e){setImageError((e as Error).message);}}}>从最近提示词导入 {recentShots.count} 镜并展开</button>}
    <ShotTableEditor key={readOnly ? 'result' : 'draft'} value={readOnly ? source.text : prompt} readOnly={readOnly}
    renderPrompt={source.error?undefined:renderPrompt}
    renderImage={source.error ? undefined : renderImage} disabled={disabled} onChange={updateBoard} footer={footer}/></div>;
}
