import {LibTVControls} from './providers/LibTVPanel';
import type {VideoStudioBridge} from '../../videoStudioBridge';
import { Sun, AudioLines, Clock3, Film, Image as ImageIcon, MoveHorizontal, Ratio, Volume2 } from 'lucide-react';
import { firstFramePreview } from './firstFrameSources';
import { LIBLIB_IMAGES,liblibRatios, VIDU_IMAGE_SIZES, VIDU_VIDEO_RATIOS, viduDurations, viduResolutions, KLING_IMAGE_SIZES, klingResolutions, storyboardSource, storyboardTable, timeShotTable, JIMENG_IMAGE_MODELS, isSeedance25, readTimedShot, seedreamOptions, shortShotDurations, simpleVideoInput, splitShotSeconds, videoSubmissionDurations, type StudioNode, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { ProviderConnectionSummary } from '../../videoStudioService';

export function NodeGenerationControls({ libtvModel,node, project, providers, disabled, onChange }: { libtvModel?:VideoStudioBridge['libtvModel']; node: StudioNode; project?: VideoProject; providers: ProviderConnectionSummary[]; disabled: boolean; onChange(params: StudioNode['params']): void }) {
  function set(name: string, value: string | number) {
    const params = { ...node.params };
    if (value === '') delete params[name]; else params[name] = value;
    onChange(params);
  }
  const model = node.providerBinding?.modelId ?? '';
  if(node.providerBinding?.connectionId.startsWith('libtv-cli-'))return <LibTVControls node={node} query={libtvModel} disabled={disabled} onChange={onChange}/>;
  if (node.capabilityId === 'video.generate') {
    const seedance = providers.some(provider => provider.id === node.providerBinding?.connectionId && provider.manifestId === 'volcengine-seedance');
    const jimeng = model === 'jimeng_ti2v_v30_pro', v25 = seedance && isSeedance25(model);
    const manifest = providers.find(p => p.id === node.providerBinding?.connectionId)?.manifestId;
    const liblib=manifest==='liblibai';
    const kling = manifest==='kling';
    const preview = kling && model==='kling-4.5-preview';
    const vidu = manifest==='vidu';
    const reference=node.params.image_mode==='reference_image';
    const followsFrame=(vidu || preview || liblib) && !reference && !!(node.params.first_frame_url || node.params.firstFrameAssetId ||
      node.inputs.image?.length || project && firstFramePreview(project,node));
    const resolutions = vidu ? viduResolutions(model) : klingResolutions(model);
    let shot;
    try { shot = readTimedShot(node); } catch { return <small role="alert">分镜关联无效，请核对分镜表。</small>; }
    const seconds = vidu ? viduDurations(model,reference) : videoSubmissionDurations(manifest ?? '',model,!!shot?.direct || !shot);
    const auto = !shot && !liblib && !preview && !vidu && !jimeng && seconds.length > 0 && simpleVideoInput(node,project);
    const duration = Number(node.params.duration ?? (seconds.length === 1 ? seconds[0] : 5));
    let hint = '';
    const board=project?.graph.nodes.find(n=>n.id===node.params.storyboardInput);
    let linked='';
    if(board && project && !shot){
      try{
        const source=storyboardSource(project,board);
        const rows=timeShotTable(storyboardTable(source.text,source.generated));
        linked=`${rows.length} 镜 · ${rows.at(-1)!.end} 秒`;
        hint=seconds.length ? `提交时按分镜切为 ${rows.reduce((sum,row)=>sum+splitShotSeconds(row.duration,shortShotDurations(seconds)).length,0)} 段` : '选择视频模型后按镜头切分';
      }catch(error){return <small role="alert">{(error as Error).message}</small>;}
    }
    if (!linked && auto && duration !== -1 && !(kling && seconds.includes(duration))) {
      try {
        const parts = splitShotSeconds(duration,shortShotDurations(seconds));
        if (parts.length > 1 || parts[0].request !== duration) {
          hint = `提交时切为 ${parts.length} 段 · 请求 ${parts.reduce((n,p) => n+p.request,0)} 秒，使用 ${duration} 秒`;
        }
      } catch { hint = '请填写 0.1–120 秒，最多三位小数'; }
    }
    return <>
      {linked ? <div className="studio-control-pill"><span className="studio-control-icon"><Clock3 size={18}/></span><span><small>分镜表</small><b>{linked}</b></span></div> : shot ? <div className="studio-control-pill"><span className="studio-control-icon"><Clock3 size={20}/></span><span><small>镜 {shot.sequence} · 第 {shot.part} 段</small><small>{shot.request?'请求 '+shot.request+' 秒':'待选模型'} · 使用 {shot.duration} 秒</small>{!seconds.includes(shot.request) && <small role="alert">请回到分镜表重新选择模型分段</small>}</span></div> :
      <label className="studio-control-pill"><span className="studio-control-icon"><Clock3 size={20}/></span><span><small>视频时长</small><span className="studio-control-number"><input aria-label="视频时长" type="number" disabled={disabled} min={auto ? 0.1 : seconds[0] ?? (jimeng ? 5 : 2)} max={auto ? 120 : seconds.at(-1) ?? (jimeng ? 10 : 15)} step={auto ? 0.001 : jimeng || liblib ? 5 : 1} value={duration} onChange={event => set('duration', Number(event.target.value))}/><i>秒</i></span></span></label>}
      {jimeng && !linked && !shot && <small role="status">即梦 3.0 Pro 支持 5 或 10 秒。使用首帧时请将画幅设为模型默认。</small>}
      {hint && <small role="status">{hint}</small>}
      {preview && !linked && !shot && !seconds.includes(duration) && <small role="alert">可灵 4.5 单次支持 3–45 秒，请填写整数。</small>}
      {preview && <label className="studio-control-pill">
        <span><small>提示词模式</small><select aria-label="可灵提示词模式" disabled={disabled} value={String(node.params.prompt_mode??'director')}
          onChange={event=>set('prompt_mode',event.target.value)}>
          <option value="director">导演</option><option value="precision">精准（需白名单）</option>
        </select></span></label>}
      {liblib ? <>
        <label className="studio-control-pill"><span><small>生成模式</small>
          <select aria-label="LiblibAI 视频模式" disabled={disabled}
            value={String(node.params.mode || (['liblib-kling-v2-5-turbo','liblib-kling-video-o1'].includes(model)?'pro':'std'))}
            onChange={e=>set('mode',e.target.value)}>
            <option value="std" disabled={model==='liblib-kling-v2-5-turbo'}>标准</option><option value="pro">专家</option>
          </select></span></label>
        {model==='liblib-kling-v2-6'&&<label><input type="checkbox" disabled={disabled} checked={node.params.generate_audio===true}
          onChange={e=>onChange({...node.params,generate_audio:e.target.checked})}/>同步声音</label>}
        {!linked&&!shot&&<small>单段 5 或 10 秒{model==='liblib-kling-v1-6'?'，指定尾帧需选专家模式':''}</small>}
        {!!(node.params.resolution || node.params.dynamic_range==='hdr') && <button type="button" disabled={disabled} onClick={()=>{
          const {resolution,dynamic_range,...rest}=node.params;onChange(rest);
        }}>清除不兼容的分辨率和 HDR</button>}
      </> : <label className="studio-control-pill"><span className="studio-control-icon"><Film size={20}/></span><span><small>清晰度</small><select aria-label="视频分辨率" disabled={disabled} value={String(node.params.resolution ?? '')} onChange={event => set('resolution', event.target.value)}><option value="">模型默认</option>{kling || vidu ? <>
        {!!node.params.resolution && !resolutions.includes(String(node.params.resolution)) && <option disabled value={String(node.params.resolution)}>请重新选择清晰度</option>}
        {resolutions.map(value=><option key={value} value={value}>{preview && value==='480p'?'480p 样片':value==='4k'?'4K':value}</option>)}
      </> : jimeng ? node.params.resolution ? <option value={String(node.params.resolution)} disabled>请清空分辨率设置</option> : null : <><option>480p</option><option>720p</option>{!seedance && <><option>768P</option><option>1080p</option><option>2K</option></>}{v25 && <option>1080p</option>}{seedance && !v25 && <option value="4k">4K</option>}</>}</select></span></label>}
      {vidu && (!reference || model!=='viduq3-turbo' || node.params.generate_audio===false) && <label className="studio-control-pill">
        <span className="studio-control-icon"><Volume2 size={20}/></span>
        <span><small>声音</small><select aria-label="Vidu 声音" disabled={disabled} value={node.params.generate_audio===false?'off':'on'}
          onChange={e=>onChange({...node.params,generate_audio:e.target.value==='on'})}>
          <option value="on">音画同步</option><option value="off" disabled={reference && model==='viduq3-turbo'}>静音</option>
        </select></span></label>}
      {vidu && reference && !seconds.length && <small role="alert">Q3 Pro 不支持图片参考，请切换至首帧模式。</small>}
      {vidu && seconds.length>0 && !linked && !shot && !seconds.includes(duration) &&
        <small role="alert">当前模式支持 {seconds[0]} 至 {seconds.at(-1)} 秒的整数时长。</small>}
      {vidu && node.params.dynamic_range==='hdr' && <button type="button" disabled={disabled}
        onClick={()=>set('dynamic_range','')}>移除不兼容的 HDR 设置</button>}
      {kling && (model==='kling-4.0'||node.params.dynamic_range==='hdr') && <label className="studio-control-pill">
        <span className="studio-control-icon"><Sun size={20}/></span>
        <span><small>动态范围</small><select aria-label="可灵动态范围" title="HDR 适用于 1080p 或 4K" disabled={disabled} value={String(node.params.dynamic_range??'')}
          onChange={event=>set('dynamic_range',event.target.value)}>
          <option value="">SDR</option><option value="hdr" disabled={model!=='kling-4.0'||node.params.resolution==='720p'}>HDR</option>
        </select></span></label>}
      {kling && node.params.dynamic_range==='hdr' && (model!=='kling-4.0'||node.params.resolution==='720p') &&
        <small role="alert">请切换至 SDR，或选择 Kling 4.0 的 1080p、4K。</small>}
      {followsFrame ? <small>画面比例跟随首帧</small> : <label className="studio-control-pill"><span className="studio-control-icon"><Ratio size={20}/></span><span><small>画面比例</small><select aria-label="视频画幅" disabled={disabled} value={String(node.params.ratio ?? '')} onChange={event => set('ratio', event.target.value)}><option value="">模型默认</option>{vidu && !!node.params.ratio && !VIDU_VIDEO_RATIOS.includes(String(node.params.ratio)) && <option disabled value={String(node.params.ratio)}>请重新选择画幅</option>}{(liblib?['16:9','9:16','1:1']:vidu?VIDU_VIDEO_RATIOS:['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', ...(!jimeng ? ['adaptive'] : [])]).map(ratio => <option key={ratio}>{ratio}</option>)}</select></span></label>}
    </>;
  }
  if (node.capabilityId === 'image.generate' && node.providerBinding?.operationId==='codex.image') {
    return <div className="studio-composer-writing-hint">Codex Image · 按描述生成一张图片，画幅请写入提示词。</div>;
  }
  if(node.capabilityId==='image.generate' && Object.hasOwn(LIBLIB_IMAGES,model)){
    const ratios=liblibRatios(model);
    return <>
      {ratios.length>0 && <label className="studio-control-pill"><span><small>图片比例</small>
        <select aria-label="LiblibAI 图片比例" disabled={disabled} value={String(node.params.aspect_ratio??node.params.ratio??'')}
          onChange={e=>{const {aspect_ratio,ratio,...rest}=node.params;onChange(e.target.value?{...rest,aspect_ratio:e.target.value}:rest);}}>
          <option value="">默认</option>{ratios.map(value=><option key={value} value={value}>{value==='auto'?'自动':value}</option>)}
        </select></span></label>}
      {!!(node.params.size || !ratios.length && (node.params.ratio||node.params.aspect_ratio)) &&
        <button type="button" disabled={disabled} onClick={()=>{const {size,aspect_ratio,ratio,...rest}=node.params;onChange(rest);}}>清除旧尺寸</button>}
      <small>{['liblib-star3','liblib-qwen'].includes(model)?'请填写英文提示词。':'每次生成 1 张。'}</small>
    </>;
  }
  if (node.capabilityId === 'image.generate') {
    const jimeng = (JIMENG_IMAGE_MODELS as readonly string[]).includes(model), sizes = model==='viduq2' ? VIDU_IMAGE_SIZES : model==='kling-image-4.0' ? KLING_IMAGE_SIZES : jimeng ? ['1K', '2K', '4K'] : seedreamOptions(model).sizes, size = String(node.params.size ?? '');
    return <fieldset className="studio-image-sizes" disabled={disabled}>
      <legend><ImageIcon size={15}/>图片尺寸</legend>
      <div>{['', ...sizes].map(value => <label key={value}>
        <input type="radio" name={`size-${node.id}`} value={value} checked={size === value} onChange={() => set('size', value)}/>
        <span>{value || '默认'}</span>
      </label>)}</div>
      {size && !sizes.includes(size) && <small role="alert">当前模型不支持 {size}，请重新选择</small>}
    </fieldset>;
  }
  if (node.capabilityId === 'audio.tts') return <>
    <label className="studio-control-pill"><span className="studio-control-icon"><AudioLines size={20}/></span><span><small>音色</small><input aria-label="音色 ID" disabled={disabled} key={`${node.id}:${node.params.voice_id ?? ''}`} defaultValue={String(node.params.voice_id ?? '')} placeholder="填写音色 ID" onBlur={event => { if (event.target.value.trim() !== String(node.params.voice_id ?? '')) set('voice_id', event.target.value.trim()); }}/></span></label>
    <label className="studio-control-pill"><span className="studio-control-icon"><MoveHorizontal size={20}/></span><span><small>语速</small><span className="studio-control-number"><input aria-label="配音语速" type="number" disabled={disabled} min={.5} max={2} step={.1} value={Number(node.params.speed ?? 1)} onChange={event => set('speed', Number(event.target.value))}/><i>倍速</i></span></span></label>
    <div className="studio-control-pill is-readonly"><span className="studio-control-icon"><Volume2 size={20}/></span><span><small>输出格式</small><b>{/^speech-/i.test(model) ? 'MP3' : '跟随接口'}</b></span></div>
  </>;
  return null;
}
