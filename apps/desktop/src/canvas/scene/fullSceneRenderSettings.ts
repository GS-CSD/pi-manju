import { z } from 'zod';
/** Optional additions preserve readability of version-1 CPU-preview manifests. */
export const fullSceneRenderSettingsSchema = z.object({
  engine: z.string().regex(/^[A-Z0-9_]{1,80}$/), device: z.string().regex(/^[A-Z0-9_]{1,80}$/).optional(),
  samples: z.number().int().positive().max(2147483647).optional(), denoise: z.boolean().optional(),
  frames: z.array(z.number().int().min(-1048574).max(1048574)).length(3),
  width: z.number().int().positive().max(1_048_576), height: z.number().int().positive().max(1_048_576),
  fps: z.number().positive().optional(), fpsBase: z.number().positive().optional(), frameStart: z.number().int().optional(), frameEnd: z.number().int().optional(),
  inputBlendHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), pairedCameraEvidence: z.literal(true).optional(),
  original: z.record(z.union([z.string().max(100), z.number().finite(), z.boolean()])).optional(),
  fileOutputOnly: z.array(z.enum(['filepath','file_format','color_mode','color_depth','use_file_extension','quality'])).optional(),
  samplingOutput: z.object({ format: z.literal('PNG'), colorDepth: z.enum(['8','16']), colorMode: z.enum(['BW','RGB','RGBA']) }).optional(),
});
/** Reads the on-disk author's scene, never sets creative render parameters. */
export function originalSettingsPython(blend: string, output: string, width: number, height: number, fps: number, duration: number) {
  return `import hashlib
r=s.render
width=int(r.resolution_x*r.resolution_percentage/100)
height=int(r.resolution_y*r.resolution_percentage/100)
frames=[s.frame_start,(s.frame_start+s.frame_end)//2,s.frame_end]
original={}
for prefix,owner,fields in [
 ('render',r,['engine','resolution_x','resolution_y','resolution_percentage','fps','fps_base','film_transparent','use_border','use_crop_to_border','use_sequencer','use_compositing','threads_mode','threads','pixel_aspect_x','pixel_aspect_y','compositor_device']),
 ('cycles',s.cycles,['device','samples','use_denoising','use_adaptive_sampling','adaptive_threshold','adaptive_min_samples','seed','use_animated_seed','max_bounces','diffuse_bounces','glossy_bounces','transmission_bounces','transparent_max_bounces']),
 ('view',s.view_settings,['view_transform','look','exposure','gamma','view_settings']),
 ('image',r.image_settings,['file_format','color_mode','color_depth','compression','quality'])]:
 for field in fields:
  value=getattr(owner,field,None)
  if isinstance(value,(str,int,float,bool)): original[prefix+'.'+field]=value
# Include every built-in scalar creative setting, excluding arbitrary strings/paths and RNA pointers.
for prefix,owner in [('render',r),('cycles',s.cycles),('eevee',getattr(s,'eevee',None)),('view',s.view_settings),('image',r.image_settings),('display',s.display_settings)]:
 if owner is None: continue
 for prop in owner.bl_rna.properties:
  if prop.type not in {'BOOLEAN','INT','FLOAT','ENUM'} or getattr(prop,'is_array',False): continue
  value=getattr(owner,prop.identifier,None)
  if isinstance(value,(str,int,float,bool)): original[prefix+'.'+prop.identifier]=value
settings=dict(engine=r.engine,frames=frames,width=width,height=height,fps=r.fps,fpsBase=r.fps_base,frameStart=s.frame_start,frameEnd=s.frame_end,original=original,pairedCameraEvidence=True,fileOutputOnly=['filepath','file_format','color_depth','use_file_extension','quality'],samplingOutput=dict(format='PNG',colorDepth='16' if r.image_settings.color_depth in ['16','32'] else '8',colorMode=r.image_settings.color_mode))
if r.engine=='CYCLES': settings.update(device=s.cycles.device,samples=s.cycles.samples,denoise=s.cycles.use_denoising)
elif hasattr(s,'eevee') and hasattr(s.eevee,'taa_render_samples'): settings['samples']=s.eevee.taa_render_samples
with open(${JSON.stringify(blend)},'rb') as f: settings['inputBlendHash']=hashlib.sha256(f.read()).hexdigest()
with open(os.path.join(${JSON.stringify(output)},'render-settings.json'),'w') as f: json.dump(settings,f)
if width!=${width} or height!=${height} or r.fps/r.fps_base!=${fps} or s.frame_end-s.frame_start+1!=${duration * fps}: raise RuntimeError('FULL_SCENE_SETTINGS_MISMATCH')
# Cropped borders / non-square pixels do not match the plan canvas; never silently disable them.
if (r.use_border and r.use_crop_to_border) or r.pixel_aspect_x!=r.pixel_aspect_y: raise RuntimeError('FULL_SCENE_SETTINGS_MISMATCH')
# Cycles otherwise silently renders on CPU when a GPU request has no enabled compute device.
# Preferences are not part of a .blend; never invent or substitute the author's backend.
if r.engine=='CYCLES' and s.cycles.device=='GPU': raise RuntimeError('FULL_SCENE_DEVICE_UNAVAILABLE')
`;
}
