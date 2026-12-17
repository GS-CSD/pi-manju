import { describe, expect, it } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { modelingPromptForVideo } from '../videoStudio/modeling/modelingPromptReuse';

describe('3D object prompt reuse', () => {
  it('collects saved object prompts with their bound character labels', () => {
    const project = createEmptyVideoProject({ id: 'p', title: 'Prompt reuse', prompt: 'test', createdAt: '2026-11-27T00:00:00Z', initialRevisionId: 'r' });
    project.brief.characterCards = [{ id: 'hero-main', label: '通勤主角', description: '主角', visualAnchors: ['短黑发'] }];
    project.graph.nodes.push({ id: 'scene', title: '场景', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [
      { name: '主人公', shape: 'sphere', characterCardId: 'hero-main', prompt: '短黑发，米色风衣，背红色通勤包' },
      { name: '地面', shape: 'cube' }
    ] } }, approval: 'required', status: 'draft', outputAssetIds: [] });
    expect(modelingPromptForVideo(project)).toBe('通勤主角 · 主人公：短黑发，米色风衣，背红色通勤包');
  });
});
