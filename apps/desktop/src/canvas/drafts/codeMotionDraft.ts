import { createHash } from 'node:crypto';
import { z } from 'zod';
import { motionProgramSchema, type VideoProject, type ProjectOperation } from '@jarvis/runtime/videoStudio/browser';
import { buildStudioCanvasDraft } from './studioCanvasDraft';

const planSchema = z.object({
  title: z.string().trim().min(1).max(100),
  scenes: z.array(motionProgramSchema).min(1).max(12),
  durationSeconds: z.number().finite().positive().max(96)
}).strict().refine(plan => Math.abs(plan.scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0) - plan.durationSeconds) < 0.001,
  'Scene durations must exactly cover the requested duration');

/** Compile ordered, individually editable shots; never invent generated media. */
export function buildCodeMotionDraft(project: VideoProject, request: string, json: string, nodeId?: string) {
  const plan = planSchema.parse(JSON.parse(json));
  const existing = nodeId ? project.graph.nodes.find(node => node.id === nodeId && node.capabilityId === 'code.video') : undefined;
  if (nodeId && (!existing || plan.scenes.length !== 1)) throw Error('原位修改需要一个现有代码视频节点和一个镜头');
  const key = createHash('sha256').update(project.id + project.headRevision + json).digest('hex').slice(0, 16);
  let start = 0;
  const ids: string[] = [];
  const operations: ProjectOperation[] = plan.scenes.map((scene, index) => {
    const id = existing?.id ?? `motion_${key}_${index}`;
    ids.push(id);
    const params = { ...(existing?.params ?? {}), motionProgram: scene, durationSeconds: scene.durationSeconds,
      motionSequence: existing?.params.motionSequence ?? { id: key, count: plan.scenes.length, title: plan.title, index, startSeconds: start, durationSeconds: plan.durationSeconds } };
    start += scene.durationSeconds;
    return existing ? { type: 'setNodeParams', nodeId: id, params } : {
      type: 'addNode', node: { id, title: `${index + 1}. ${scene.title}`, capabilityId: 'code.video', capabilityVersion: '1',
        position: { x: Math.max(0, ...project.graph.nodes.map(node => node.position.x + 440)) + index * 440, y: 100 },
        inputs: {}, params, status: 'draft', approval: 'required', outputAssetIds: [] }
    };
  });
  return buildStudioCanvasDraft(project, request, JSON.stringify({ baseRevision: project.headRevision,
    summary: `${plan.title} · ${plan.scenes.length} 个代码动画镜头（尚未渲染）`,
    operations: [{ type: 'setBrief', sourceRequest: request, brief: {...project.brief,objective:project.brief.objective??request,constraints:project.brief.constraints??[],acceptanceCriteria:project.brief.acceptanceCriteria??[],characterCards:project.brief.characterCards??[],sceneCards:project.brief.sceneCards??[]} }, ...operations],
    affectedNodeIds: ids, missingInputs: ['在代码视频工作台点击「后台导出并合成」自动完成全序列；源码不代表已交付视频。']
  }), []);
}
