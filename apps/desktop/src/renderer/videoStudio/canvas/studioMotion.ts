/** Only explicit camera moves are eased. Pointer/trackpad movement remains native. */
export function studioMotionDuration(duration=240):number {
 return typeof window!=='undefined' && typeof window.matchMedia==='function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:duration;
}
