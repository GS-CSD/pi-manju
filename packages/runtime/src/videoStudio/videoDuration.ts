import {LIBTV_CLI,cliVideoSeconds} from './libtvCli';
import {LIBLIB_VIDEOS,liblibEndFrame} from './liblib';
import { viduDurations } from './vidu';
import type { ProviderOperation } from './providerModel';

// Adapters that accept the actual starting frame, inline or via a media URL.
// A separately specified end image is a different, optional capability.
const frameAdapters = [
  'vidu-video', 'kling-video', 'kling-flash', 'kling-preview', 'seedance-video', 'jimeng-video',
  'minimax-hailuo', 'minimax-h3', 'wan27-i2v', 'liblib-video', 'libtv-video'
] as const satisfies readonly ProviderOperation['requestAdapter'][];
export type ShotVideoAdapter = typeof frameAdapters[number];

export function acceptsShotFrame(adapter?: string): adapter is ShotVideoAdapter {
  return frameAdapters.some(value => value === adapter);
}

export function acceptsEndFrame(adapter?: string,model?:string) {
  if(adapter==='libtv-video')return !!cliVideoSeconds(model??'').length;
  if(adapter==='liblib-video')return liblibEndFrame(model);
  return adapter === 'seedance-video' || adapter === 'kling-video' || adapter === 'kling-preview' ||
    adapter === 'vidu-video' || adapter === 'wan27-i2v';
}

export function isSeedance25(model: string) { return /seedance[-_.]?2[-_.]?5/i.test(model); }

/** Durations accepted by the existing generation adapters, not an account entitlement. */
export function videoDurations(adapter: ProviderOperation['requestAdapter'], model: string): number[] {
  const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
  switch (adapter) {
    case 'vidu-video': return viduDurations(model);
    case 'kling-video': return range(3,30);
    case 'kling-preview': return range(3,45);
    case 'kling-flash': return range(3,20);
    case 'seedance-video': return range(2, isSeedance25(model) ? 30 : 15);
    case 'libtv-video':return cliVideoSeconds(model);
    case 'liblib-video': case 'jimeng-video': return [5, 10];
    case 'minimax-hailuo': return [6];
    case 'minimax-h3': return range(/h3-max/i.test(model) ? 5 : 4, 15);
    case 'wan27-i2v': case 'wan27-t2v': return range(2, 15);
    default: return [];
  }
}

export function videoSubmissionDurations(manifestId: string, model: string, direct: boolean) {
  return videoDurations(direct && manifestId === 'dashscope-wan27-t2v' ? 'wan27-t2v' : shotVideoAdapter(manifestId,model),model);
}

export function shotVideoAdapter(manifestId: string, model: string): ShotVideoAdapter | undefined {
  switch (manifestId) {
    case LIBTV_CLI:return cliVideoSeconds(model).length?'libtv-video':undefined;
    case 'liblibai': return Object.hasOwn(LIBLIB_VIDEOS,model)?'liblib-video':undefined;
    case 'vidu': return viduDurations(model).length?'vidu-video':undefined;
    case 'kling': return model==='kling-4.5-preview'?'kling-preview':model==='kling-4.0-flash'?'kling-flash':model==='kling-4.0'?'kling-video':undefined;
    case 'volcengine-seedance': return 'seedance-video';
    case 'volcengine-jimeng': return model==='jimeng_ti2v_v30_pro'?'jimeng-video':undefined;
    case 'volcengine-jimeng-video': return 'jimeng-video';
    case 'minimax-h3': return 'minimax-h3';
    case 'dashscope-wan27-i2v': return 'wan27-i2v';
    case 'minimax-hailuo': return model === 'MiniMax-Hailuo-2.3-Fast' ? 'minimax-hailuo' : undefined;
    default: return undefined;
  }
}

/** Use short cuts even when a provider also accepts 15 or 30 seconds. Keep fixed-length routes valid. */
export function shortShotDurations(options: number[]) {
  return options.filter(seconds => seconds <= 5 || seconds === options[0]);
}

/** Minimize generated seconds, then request count. Avoid a tiny tail if the preceding segment can give it time. */
export function splitShotSeconds(seconds: number, options: number[]) {
  const ms = Math.round(seconds * 1000);
  if (!Number.isFinite(ms) || ms < 100 || ms > 120000 || ms / 1000 !== seconds) throw Error('镜头时长无效。');
  const min = options[0], max = options.at(-1)!;
  if (!min || options.some((n, i) => !Number.isInteger(n) || n < 1 || (i > 0 && n <= options[i - 1]))) throw Error('尚未确认该视频模型的时长范围。');
  const count = Math.ceil(ms / (1000 * max));
  let remaining = ms;
  return Array.from({length: count}, (_, i) => {
    const rest = count - i - 1;
    const desired = Math.min(max, Math.max(min, Math.ceil(remaining / 1000) - rest * min));
    const request = options.find(n => n >= desired)!;
    // Leave at least the editor's 100 ms minimum per remaining clip, even on fixed routes.
    const duration = Math.min(request * 1000, remaining - rest * 100);
    remaining -= duration;
    return { duration: duration / 1000, request };
  });
}
