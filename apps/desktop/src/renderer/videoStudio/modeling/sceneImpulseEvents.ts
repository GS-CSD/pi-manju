import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
/** Simulation-time scheduler. Event identity is its array index, not value equality. */
export function createSceneImpulseEvents(events: WebModelingPlan['events'] = []) {
 const fired = new Set<number>();
 const ordered = events.map((event,index)=>({event,index})).sort((a,b)=>a.event.time-b.event.time||a.index-b.index);
 return {
  reset() { fired.clear(); },
  advance(time: number, apply: (event: NonNullable<WebModelingPlan['events']>[number]) => void) {
   if (!Number.isFinite(time) || time < 0) throw Error('Invalid simulation time');
   ordered.forEach(({event,index}) => {
    if (event.time > time || fired.has(index)) return;
    apply(event); fired.add(index);
   });
  }
 };
}
