import { readTimedShot, videoSubmissionDurations, type StudioNode, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { ProviderConnectionSummary } from '../../../videoStudioService';

/** Only at the existing submission boundary, before any uploads. Never called by the table editor. */
export function confirmTimedGeneration(project: VideoProject, nodes: StudioNode[], providers: ProviderConnectionSummary[], report: (message: string) => void) {
  let images = 0, videos = 0, seconds = 0, usedMs = 0;
  const models = new Set<string>();
  const frames: number[] = [];
  const cuts: string[] = [];
  try {
    for (const node of nodes) {
      const shot = readTimedShot(node);
      if (!shot) continue;
      const provider = providers.find(p => p.id === node.providerBinding?.connectionId);
      const model = node.providerBinding?.modelId;
      if (!model || !provider) throw Error(`「${node.title}」缺少模型连接。`);
      models.add(`${provider.name} · ${model}`);
      if (shot.role === 'image') { images++; frames.push(shot.sequence); continue; }
      cuts.push(`镜 ${shot.sequence} · 第 ${shot.part} 段：${shot.start}–${Math.round((shot.start+shot.duration)*1000)/1000} 秒 → 请求 ${shot.request} 秒`);
      const hasFrame = node.params.firstFrameAssetId !== undefined ? !!node.params.firstFrameAssetId : !!node.params.first_frame_url || !!node.inputs.image?.length ||
        project.graph.edges.some(edge => edge.targetNodeId === node.id && edge.targetPortId === 'image');
      if (shot.direct && ['dashscope-wan27-i2v','minimax-hailuo'].includes(provider.manifestId) && !hasFrame) throw Error('当前图生视频模型需要首帧，请先选定一张图片。');
      if (shot.direct && provider.manifestId === 'dashscope-wan27-t2v' && hasFrame) throw Error('当前文生视频模型不支持首帧，请选择图生视频模型。');
      if (!videoSubmissionDurations(provider.manifestId,model,!!shot.direct).includes(shot.request)) throw Error(`「${node.title}」的模型不支持当前首帧或时长，请回分镜表重新分段。`);
      videos++; seconds += shot.request; usedMs += Math.round(shot.duration * 1000);
    }
  } catch (error) { report((error as Error).message); return false; }
  if (!images && !videos) return true;
  const other = nodes.length-images-videos;
  if (!videos && !other) return window.confirm(`本次文生图：${images} 张首帧，不生成视频。\n分镜编号：${frames.sort((a,b) => a-b).join('、')}\n${[...models].join('、')}\n逐镜生成，从第 2 镜起会将上一镜首帧（含上传图）和本镜提示词发给图片模型，可能按生成量计费。批准运行？`);
  return window.confirm(`本次提交 ${images} 张首帧、${videos} 段视频${other ? `，另有 ${other} 个流程节点` : ''}。\n${videos ? `视频请求 ${seconds} 秒，剪辑使用 ${usedMs/1000} 秒。\n` : ''}${cuts.length ? cuts.slice(0,6).join('\n') + (cuts.length > 6 ? `\n…另有 ${cuts.length-6} 段` : '') + '\n' : ''}${[...models].join('、')}\n将向模型发送对应提示词、设定和参考素材，连续生图时包含上一镜首帧，可能按完整生成用量计费。批准运行？`);
}
