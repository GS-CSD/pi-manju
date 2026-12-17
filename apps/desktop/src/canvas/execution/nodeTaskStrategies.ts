import { createVideoStudioCapabilityRegistry, fullBlenderSceneSchema, type StudioNode } from '@jarvis/runtime/videoStudio/browser';

export type NodeTaskStrategy = {
  execution: 'blender' | 'provider' | 'local' | 'handoff';
  review: 'text' | 'image' | 'manual';
  handoff?: string;
};
const handoffs: Record<string, string> = {
  'asset.import': '请在原素材导入入口选择文件；Agent 不能替你选择或读取用户文件。',
  'document.extract': '请在原文档入口导入并提取正文；当前没有已授权的宿主文档提取工具。',
  'video.style': '请在原画风入口上传视频并抽帧；未见实际帧不能确认画风分析。',
  'subtitle.generate': '请在原字幕入口导入或编辑字幕；当前没有接通自动转写与时间对齐的验收工具。',
  'quality.evaluate': '请在原媒体复核入口选定实际帧与检查模型；仅有报告文本不能作为独立媒体验收。',
  'model.generate': '请打开原 3D 工作台；基础几何计划需浏览器预演/导出，或先审阅完整 Blender 程序。',
  'blender.render': '请在原 3D 渲染入口确认来源工程、参数和执行权限。',
  'blender.video': '请在原 3D 视频入口确认来源工程、运镜、参数和执行权限。',
  'timeline.compose': '请打开原剪辑工作台编排、预览并导出；未导出的时间线不是成片。',
  'preview.local': '请在原预览入口播放时间线；未播放不能确认视听效果。'
};
const localText = new Set(['brief.input', 'script.write', 'storyboard.plan', 'character.design', 'scene.design']);
/** Registry-driven coverage. Local tools and provider operations are not interchangeable. */
export function nodeTaskStrategy(node: StudioNode): NodeTaskStrategy {
  const definition = createVideoStudioCapabilityRegistry().get(node.capabilityId, node.capabilityVersion);
  if (!definition) throw Error('NODE_AGENT_TASK_UNSUPPORTED_CAPABILITY');
  if (node.capabilityId === 'model.generate' && fullBlenderSceneSchema.safeParse(node.params.modelingPlan).success) return { execution: 'blender', review: 'image' };
  if (node.capabilityId === 'storyboard.text') return { execution: 'local', review: 'text' };
  if (node.capabilityId === 'storyboard.shot') return {
    execution: 'handoff', review: 'manual', handoff: '分镜子节点汇集文本和首帧，请在分镜表中检查画面和时长。'
  };
  if (localText.has(node.capabilityId)) return { execution: node.providerBinding ? 'provider' : 'local', review: 'text' };
  if (handoffs[node.capabilityId]) return { execution: 'handoff', review: 'manual', handoff: handoffs[node.capabilityId] };
  if (node.capabilityId === 'code.video') return { execution: 'provider', review: 'manual', handoff: 'HTML 已生成仍不是视频。请在原代码视频沙箱预览、审阅并确认录制；本任务不会绕过浏览器执行确认。' };
  if (!definition.providerOperation) throw Error('NODE_AGENT_TASK_UNSUPPORTED_CAPABILITY');
  const media = definition.outputPorts.flatMap(port => port.assetKinds);
  if (media.includes('video') || media.includes('audio')) return { execution: 'provider', review: 'manual', handoff: media.includes('audio') ? '音频生成结束后请在原结果入口试听。当前会话没有音频工具输入，不能自动听评或接受音频质量。' : '视频生成结束后请在原媒体复核入口解码抽帧、播放并验收；远程链接或输出元数据不是看过视频。' };
  return { execution: 'provider', review: media.includes('image') ? 'image' : 'text' };
}
