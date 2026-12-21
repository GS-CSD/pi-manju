import { LIBLIB_IMAGES, VIDU_IMAGE_SIZES, VIDU_IMAGE_RATIOS, KLING_IMAGE_SIZES, KLING_IMAGE_RATIOS, JIMENG_IMAGE_MODELS, seedreamOptions, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
export function ImageGenerationParams({ node, onChange, hideSize = false }: { node: StudioNode; hideSize?: boolean; onChange(params: StudioNode['params']): void }) {
  const model = node.providerBinding?.modelId ?? '', jimeng = (JIMENG_IMAGE_MODELS as readonly string[]).includes(model), seedream = /seedream/i.test(model) && !jimeng;
  if(Object.hasOwn(LIBLIB_IMAGES,model))return <section className="studio-node-execution" aria-label="图片参数">
    {model!=='liblib-qwen'&&<label>参考图片地址<input key={node.id} aria-label="图片参考地址" type="url" defaultValue={String(node.params.first_frame_url??'')}
      placeholder="https://…" onBlur={event=>onChange({...node.params,first_frame_url:event.target.value.trim()})}/></label>}
    <small>{model==='liblib-qwen'?'Qwen Image 仅支持英文文生图。':'LiblibAI 参考图需要公网 HTTPS 地址。'}</small>
  </section>;
  const kling=model==='kling-image-4.0', vidu=model==='viduq2';
  const options = seedreamOptions(model), sizes = vidu ? VIDU_IMAGE_SIZES : kling ? KLING_IMAGE_SIZES : jimeng ? ['1K','2K','4K'] : options.sizes;
  const value = String(node.params.size ?? '');
  return <section className="studio-node-execution" aria-label="图片参数">
    {!hideSize && <label>图片尺寸<select aria-label="图片尺寸" value={value} onChange={event => { const params={...node.params}; if(event.target.value)params.size=event.target.value;else delete params.size;onChange(params); }}>
      <option value="">模型默认</option>{value && !sizes.includes(value) && <option value={value} disabled>{value} · 请切换为支持的尺寸</option>}{sizes.map(size=><option key={size}>{size}</option>)}
    </select></label>}
    <label>参考图片地址<input key={node.id} aria-label="图片参考地址" type="url" defaultValue={String(node.params.first_frame_url ?? '')} placeholder="https://…（或连接上游图片）" onBlur={event=>onChange({...node.params,first_frame_url:event.target.value.trim()})}/></label>
    {(kling||vidu) && <label>图片比例<select aria-label={vidu?'Vidu 图片比例':'可灵图片比例'} value={String(node.params.aspect_ratio??node.params.ratio??(vidu?'16:9':'auto'))}
      onChange={event=>onChange({...node.params,aspect_ratio:event.target.value})}>
      {(vidu?VIDU_IMAGE_RATIOS:KLING_IMAGE_RATIOS).map(ratio=><option key={ratio} value={ratio}>{ratio==='auto'?'自动':ratio}</option>)}
    </select></label>}
    {seedream && <>
      <label><input type="checkbox" aria-label="Seedream 添加水印" checked={node.params.watermark !== false} onChange={event=>onChange({...node.params,watermark:event.target.checked})}/>添加水印</label>
      {(options.modern || node.params.output_format) && <label>输出格式<select aria-label="Seedream 图片输出格式" value={String(node.params.output_format??'')} onChange={event=>{const params={...node.params};if(event.target.value)params.output_format=event.target.value;else delete params.output_format;onChange(params);}}><option value="">模型默认</option>{options.modern&&<><option value="png">PNG</option><option value="jpeg">JPEG</option></>}</select></label>}
    </>}
    <small>{vidu ? 'Vidu Q2 支持文字或最多 7 张图片参考，自动比例跟随第一张参考图。' : kling ? '可灵单图输出，可接收 JPG、PNG 参考图。图片宽高均须至少 300 像素。' : jimeng ? '即梦每次生成一张。参考图需使用可访问的 JPEG、PNG 链接，本地图片需要配置公网素材地址。' : seedream ? `Seedream 单图输出 · 最多 ${options.referenceLimit} 张参考图；尺寸随所选模型版本变化。` : '参数以所选模型接口为准；可连接上游参考图片。'}</small>
  </section>;
}
