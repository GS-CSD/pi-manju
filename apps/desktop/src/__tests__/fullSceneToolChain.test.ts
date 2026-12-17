import { describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createPiStudioTools } from '../agent/pi/tools';
import { createWebSceneReview } from '../canvas/drafts/webSceneReview';

const project = () => createEmptyVideoProject({ id: 'native_scene_project', title: 'Full scene', prompt: '完整场景', createdAt: '2026-12-07T00:00:00Z', initialRevisionId: 'revision_native' });
const program = () => ({ version: 2, kind: 'blender-program', title: '完整场景', script: 'import bpy\n# https://example.invalid/not-a-request\n' + '# authored scene detail\n'.repeat(750), durationSeconds: 8, fps: 24, output: { aspectRatio: '16:9', resolution: '720p' } });

describe('full scene through the original modeling draft chain', () => {
  it('preserves the complete reviewed source and current request without executing it', async () => {
    const p = project(), before = JSON.stringify(p), plan = program(), request = '生成完整材质灯光和相机场景';
    const services = { projects: { get: vi.fn().mockResolvedValue({ project: p }) } };
    const tools = createPiStudioTools(services as unknown as Parameters<typeof createPiStudioTools>[0]);
    try {
      const result = await tools.execute('studio_blender_scene_draft', { planJson: JSON.stringify(plan) }, { project: p, requestId: 'full_scene', sourceRequest: request, signal: new AbortController().signal });
      expect(result).toMatchObject({ status: 'completed', result: { reviewOnly: true, applied: false, executed: false, proposal: { operations: [expect.objectContaining({ type: 'setBrief', sourceRequest: request }), expect.objectContaining({ type: 'addNode', node: expect.objectContaining({ capabilityId: 'model.generate', params: { modelingPlan: plan }, outputAssetIds: [] }) })] } } });
      expect(JSON.stringify(p)).toBe(before);
      const review = createWebSceneReview(p, request); review.capture('studio_blender_scene_draft', result);
      expect(review.text()).toContain('blender-program');
      expect(JSON.parse(review.text()!).operations[1].node.params.modelingPlan.script).toBe(plan.script);
      expect(services.projects.get).toHaveBeenCalledWith(p.id);
    } finally { tools.approvals.dispose(); }
  });

  it('reports full-source capability with its real preview mode, without a contradictory unavailable reason',async()=>{
    const tools=createPiStudioTools({fullSceneCapabilities:async()=>({available:true})} as Parameters<typeof createPiStudioTools>[0]);
    try{
      const result=await tools.execute('studio_3d_capabilities',{}, {project:project(),requestId:'cap',signal:new AbortController().signal});
      expect(result).toMatchObject({status:'completed',result:{fullScene:{available:true,version:2,kind:'blender-program',hostPreview:{settingsPolicy:'preserve_authored_blend',enginePolicy:'no_fallback',samplesPolicy:'no_silent_reduction'},budgets:{stageTimeoutSeconds:300},acceptance:'not_assessed'}}});
      expect((result as any).result.fullScene.reason).toBeUndefined();
    }finally{tools.approvals.dispose();}
  });
  it('advertises larger source limits only for scene-bearing draft tools', () => {
    const tools = createPiStudioTools({} as Parameters<typeof createPiStudioTools>[0]);
    try {
      const catalog = tools.list();
      expect((catalog.find(tool => tool.name === 'studio_blender_scene_draft')!.parameters.properties as any).planJson.maxLength).toBeGreaterThan(96000);
      expect((catalog.find(tool => tool.name === 'studio_canvas_draft')!.parameters.properties as any).proposalJson.maxLength).toBeGreaterThan(96000);
      expect((catalog.find(tool => tool.name === 'studio_web_scene_draft')!.parameters.properties as any).planJson.maxLength).toBeGreaterThan(96000);
      expect(catalog.find(tool => tool.name === 'system_terminal_run')?.availability).toBe('approval_not_connected');
    } finally { tools.approvals.dispose(); }
  });
});
