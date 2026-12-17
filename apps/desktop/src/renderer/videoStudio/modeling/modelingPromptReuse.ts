import { webModelingPlanSchema, type VideoProject } from '@jarvis/runtime/videoStudio/browser';

/** Collect saved 3D object prompts for explicit reuse in a video node. */
export function modelingPromptForVideo(project: VideoProject): string {
  const cards = new Map((project.brief.characterCards ?? []).map(card => [card.id, card] as const));
  return project.graph.nodes
    .filter(node => node.capabilityId === 'model.generate')
    .flatMap(node => {
      const parsed = webModelingPlanSchema.safeParse(node.params.modelingPlan);
      if (!parsed.success) return [];
      return parsed.data.objects.filter(object => object.prompt?.trim()).map(object => {
        const card = object.characterCardId ? cards.get(object.characterCardId) : undefined;
        const subject = card ? `${card.label} · ${object.name}` : object.name;
        return `${subject}：${object.prompt!.trim()}`;
      });
    })
    .join('\n\n');
}
