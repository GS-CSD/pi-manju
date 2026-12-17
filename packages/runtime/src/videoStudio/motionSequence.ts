import { motionProgramSchema } from './codeVideo';
import type {VideoProject} from './model';
export function motionSequence(project: VideoProject, selectedId: string) {
  const selected = project.graph.nodes.find(node => node.id === selectedId && node.capabilityId === 'code.video');
  if (!selected) throw Error('代码视频节点不存在');
  const meta = selected.params.motionSequence as Record<string, unknown> | undefined;
  if (!meta || typeof meta.title !== 'string') throw Error('当前节点没有分镜序列，请让 Agent 提交多镜头代码方案');
  const nodes = project.graph.nodes.filter(node => {
    const value = node.params.motionSequence as Record<string, unknown> | undefined;
    return node.capabilityId === 'code.video' && value && (meta.id ? value.id === meta.id : !value.id && value.title === meta.title && value.durationSeconds === meta.durationSeconds);
  }).sort((a, b) => Number((a.params.motionSequence as any).index) - Number((b.params.motionSequence as any).index));
  if (!nodes.length || nodes.length > 12 || (meta.count !== undefined && meta.count !== nodes.length)) throw Error('镜头序列不完整，请恢复缺失镜头后重试');
  let end = 0;
  const shots = nodes.map((node, index) => {
    const sequence = node.params.motionSequence as any;
    const program = motionProgramSchema.parse(node.params.motionProgram);
    if (sequence.index !== index || !Number.isFinite(sequence.startSeconds) || Math.abs(sequence.startSeconds - end) > .001 || sequence.durationSeconds !== meta.durationSeconds) throw Error('镜头顺序或时长存在缺口/重复，请重新整理序列');
    if (['running', 'queued', 'retrying', 'paused'].includes(node.status) || node.jobId) throw Error('序列中有未结束任务，请先停止任务');
    const shot = { nodeId: node.id, program, startSeconds: end }; end += program.durationSeconds;
    return shot;
  });
  if (end > 96 || !Number.isFinite(meta.durationSeconds) || Math.abs(end - Number(meta.durationSeconds)) > .001) throw Error('镜头总时长与序列不一致，请更新完整分镜方案');
  return { title: meta.title, shots, durationSeconds: end };
}
export type MotionBatch = ReturnType<typeof motionSequence>;
