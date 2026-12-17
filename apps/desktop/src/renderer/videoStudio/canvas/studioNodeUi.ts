import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
export function studioPortLabel(id: string): string {
  return ({ shot:'分镜',shots:'子分镜',prompt: '提示词', brief: '需求', text: '文本', script: '脚本', card: '设定卡', characterCards: '角色', sceneCards: '场景', reference: '参考图', image: '图片', video: '视频', audio: '音频', media: '素材', asset: '素材', storyboard: '分镜', timeline: '剪辑', caption: '字幕', model: '模型', document: '文档', brand: '品牌', code: '代码' } as Record<string,string>)[id] ?? id;
}
export function studioStatusLabel(status: StudioNode['status']): string {
  return ({ draft: '草稿', blocked: '缺少输入', queued: '排队中', running: '生成中', retrying: '重试中', paused: '已暂停', succeeded: '已完成', failed: '失败', cancelled: '已取消', stale: '需更新', cached: '已缓存' })[status];
}
export function studioNodeAction(node: StudioNode): string {
  if(node.capabilityId==='model.generate'&&node.params.modelingPlan)return '查看预览';
  return ({ 'storyboard.text':'编辑本镜文本','storyboard.shot':'编辑本镜','video.style': '提取画风', 'model.generate': '打开 3D 场景', 'code.video': '打开代码视频', 'timeline.compose': '打开剪辑', 'quality.evaluate': '查看质检', 'asset.import': '查看素材', 'script.write': '编辑剧本', 'storyboard.plan': '编辑分镜', 'character.design': '编辑角色', 'scene.design': '编辑场景', 'brief.input': '编辑文本' } as Record<string,string>)[node.capabilityId] ?? '生成设置';
}
export function studioNodeCategory(node: StudioNode): string {
  return ({ 'storyboard.text':'分镜 · 文本','storyboard.shot':'分镜 · 子节点','video.style': '参考 · 视频画风', 'brief.input': '创意 · 文本', 'script.write': '前期 · 剧本', 'storyboard.plan': '前期 · 分镜', 'character.design': '设定 · 角色', 'scene.design': '设定 · 场景', 'image.generate': '视觉 · 图片', 'video.generate': '动态 · 视频', 'code.video': '动态 · 代码视频', 'model.generate': '空间 · 3D 场景', 'blender.render': '空间 · 首帧', 'blender.video': '空间 · 运镜', 'audio.tts': '声音 · 配音', 'audio.music': '声音 · 音乐', 'quality.evaluate': '质检 · 旁路报告', 'timeline.compose': '后期 · 最终剪辑', 'asset.import': '资产 · 素材' } as Record<string,string>)[node.capabilityId] ?? '创作节点';
}
