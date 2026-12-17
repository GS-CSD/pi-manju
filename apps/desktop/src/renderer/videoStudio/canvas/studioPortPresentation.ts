import type {AssetKind,CapabilityDefinition,CapabilityPort,createVideoStudioCapabilityRegistry} from '@jarvis/runtime/videoStudio/browser';
import {studioNodeOptions} from './StudioAddMenu';

export function studioAssetKindLabel(kind:AssetKind):string {
 return {image:'图片',video:'视频',audio:'音频',text:'文本',caption:'字幕',document:'文档',model:'模型',brand:'品牌素材'}[kind];
}
export function studioPortTypeLabel(port:Pick<CapabilityPort,'assetKinds'>):string {
 return port.assetKinds.map(studioAssetKindLabel).join(' / ');
}
export function visibleStudioOutputPorts(capability:CapabilityDefinition|undefined,capabilityId:string,legacyTimelineOutput:boolean):CapabilityPort[] {
 return capability?.outputPorts.filter(port=>capabilityId!=='timeline.compose'||port.id!=='timeline'||legacyTimelineOutput)??[];
}
export function studioAcceptedInputKinds(registry:ReturnType<typeof createVideoStudioCapabilityRegistry>):Set<AssetKind> {
 return new Set(studioNodeOptions.flatMap(option=>registry.get(option.id)?.inputPorts.flatMap(port=>port.assetKinds)??[]));
}

/** Keep occupied legacy handles addressable without advertising five text ports. */
export function visibleStudioInputs(capability: CapabilityDefinition | undefined, used: string[]) {
  const ports = capability?.inputPorts ?? [];
  if (capability?.id === 'model.generate')return ports.filter(p=>p.id!=='storyboard' || used.includes(p.id));
  if (capability?.id !== 'storyboard.plan') return ports;
  if(used.includes('shots'))return ports.filter(port=>used.includes(port.id));
  return ports.filter(port => port.id === 'brief' || port.id === 'reference' || used.includes(port.id));
}
