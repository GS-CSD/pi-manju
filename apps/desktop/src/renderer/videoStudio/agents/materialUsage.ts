import type {StudioNode} from '@jarvis/runtime/videoStudio/browser';

export function mediaUsage(nodes:StudioNode[]){
  const groups=new Map<string,{count:number;seconds:number;unknown:number}>();
  for(const n of nodes){
    const kind=n.capabilityId.startsWith('image.')?'图片':n.capabilityId==='video.generate'?'视频':
      n.capabilityId.startsWith('audio.')?'音频':undefined;
    if(!kind)continue;
    const model=n.providerBinding?.modelId||'未指定型号';
    const key=kind+' · '+model;
    const row=groups.get(key)??{count:0,seconds:0,unknown:0};
    row.count++;
    if(kind==='视频'){
      const duration=Number(n.params.duration??n.params.durationSeconds);
      if(Number.isFinite(duration)&&duration>0)row.seconds+=duration;else row.unknown++;
    }
    groups.set(key,row);
  }
  return [...groups].map(([key,row])=>key+' × '+row.count+' 次'+
    (row.seconds?' · '+row.seconds+' 秒':'')+(row.unknown?' · '+row.unknown+' 次时长由模型决定':''));
}
