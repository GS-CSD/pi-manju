import { saveLocalAssetFiles, type LocalAssetFile } from './localAssetStore';
import { z } from 'zod';
import type { SampledVideoFrame } from './sampleVideoFrames';

const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
export const styleProfileSchema = z.object({
  source: z.string(), duration: z.number().positive(), palette: z.array(hex).min(1).max(5),
  notes: z.string(), frames: z.array(z.object({ seconds: z.number(), assetId: z.string().regex(/^style-frame-[a-f0-9]{64}$/) })).length(3),
  visualNotes: z.string().optional()
});
export type StyleProfile = z.infer<typeof styleProfileSchema>;
export function styleDirections(profile: StyleProfile) {
  return [profile.notes, '主色：' + profile.palette.join('、'), profile.visualNotes].filter(Boolean).join('\n');
}

export async function measureStyle(projectId: string, source: string, duration: number, frames: SampledVideoFrame[]): Promise<StyleProfile> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw Error('无法读取关键帧颜色。');
  const bins = new Map<number, { count: number; r: number; g: number; b: number }>();
  const brightness: number[] = [];
  let saturation = 0;
  const samples = [];
  const files: LocalAssetFile[] = [];
  for (const frame of frames) {
    const img = new Image(); img.src = frame.dataUrl; await img.decode();
    const scale = Math.min(1, 176 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const file = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('无法编码参考帧。')),'image/jpeg',.8));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()));
    const assetId = 'style-frame-' + Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
    files.push({projectId,assetId,file}); samples.push({seconds:frame.seconds,assetId});
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
      const bin = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      bin.count++; bin.r += r; bin.g += g; bin.b += b; bins.set(key, bin);
      brightness.push(.2126*r + .7152*g + .0722*b);
      const max = Math.max(r,g,b); saturation += max ? (max-Math.min(r,g,b))/max : 0;
    }
  }
  brightness.sort((a,b)=>a-b);
  const quantile = (p:number) => brightness[Math.floor((brightness.length-1)*p)];
  // Keep the dominant tone, then retain contrasting accents that occupy enough pixels.
  const candidates = [...bins.values()].sort((a,b)=>b.count-a.count).map(bin => ({
    rgb:[bin.r,bin.g,bin.b].map(sum=>Math.round(sum/bin.count)), count:bin.count
  }));
  const chosen = [candidates.shift()!];
  while (chosen.length < 5 && candidates.length) {
    const scores = candidates.map(c => Math.sqrt(c.count) * Math.min(...chosen.map(stop =>
      c.rgb.reduce((sum,value,i)=>sum+(value-stop.rgb[i])**2,0))));
    chosen.push(candidates.splice(scores.indexOf(Math.max(...scores)),1)[0]);
  }
  const palette = chosen.map(c=>'#'+c.rgb.map(v=>v.toString(16).padStart(2,'0')).join(''));
  const mid = quantile(.5), spread = quantile(.9)-quantile(.1), sat = saturation/brightness.length;
  await saveLocalAssetFiles(files);
  return {source,duration,palette,frames:samples,notes:[mid<82?'整体偏暗':mid>170?'整体明亮':'以中间调为主',
    spread>145?'明暗对比强':spread<60?'明暗对比柔和':'明暗对比适中',sat<.18?'低饱和配色':sat>.56?'高饱和配色':'中等饱和度'].join('，')+'。'};
}

/** Map a scene's darkest through lightest materials to the reference tonal range. */
export function matchScenePalette(colors: string[], palette: string[]): string[] {
  const channels = (hex: string) => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
  const luma = ([r,g,b]: number[]) => .2126*r + .7152*g + .0722*b;
  const stops = palette.map(channels).sort((a,b)=>luma(a)-luma(b));
  const tones = colors.map(c=>luma(channels(c)));
  const low = Math.min(...tones), high = Math.max(...tones);
  return tones.map(tone => {
    const at = (high>low ? (tone-low)/(high-low) : .5)*(stops.length-1);
    const left = Math.floor(at), right = Math.ceil(at);
    return '#' + stops[left].map((v,i)=>Math.round(v+(stops[right][i]-v)*(at-left)).toString(16).padStart(2,'0')).join('');
  });
}
