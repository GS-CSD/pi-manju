import { z } from 'zod';

// The host owns transport budgets and proposal admission across all three engines.
const sourceDrafts = new Set([
  'studio_canvas_draft', 'studio_code_motion_draft', 'studio_web_scene_draft', 'studio_blender_scene_draft'
]);
const reviewTools = new Set([...sourceDrafts, 'studio_script_workflow', 'studio_director_draft']);
const scopedSources = new Set(['studio_scene_create_program', 'studio_scene_edit_source', 'studio_scene_apply_draft']);

export function isReviewTool(name: string) { return reviewTools.has(name); }
export function carriesSource(name: string) { return sourceDrafts.has(name) || name === 'studio_node_get'; }
export function toolPacketLimit(name: string, scoped: boolean) {
  if (!scoped && name==='studio_skill_cli') return 512 * 1024;
  if (scoped ? scopedSources.has(name) : sourceDrafts.has(name)) return 512 * 1024;
  if (scoped && name === 'studio_node_edit_prompt') return 128 * 1024;
  // UTF-8 text in nested JSON can exceed the character limit on the wire.
  if (!scoped && ['studio_editing_prepare','studio_editing_export','studio_libtv_generate','studio_director_draft','studio_script_workflow','studio_script_validate','studio_workflow_start','studio_autonomous_start'].includes(name)) return 128 * 1024;
  return 16_384;
}

/** Describe exactly the strings the host parses, including optional and refined fields. */
export function describeToolParameters(schema: z.AnyZodObject) {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const [key, raw] of Object.entries<z.ZodTypeAny>(schema.shape)) {
    if (!raw.isOptional()) required.push(key);
    let field = raw;
    while (field instanceof z.ZodOptional || field instanceof z.ZodEffects) {
      field = field instanceof z.ZodOptional ? field.unwrap() : field.innerType();
    }
    if (!(field instanceof z.ZodString)) throw Error('Unsupported Studio tool parameter: ' + key);
    properties[key] = {
      type: 'string', minLength: field.minLength ?? 1, maxLength: field.maxLength ?? 200,
      ...(raw.description ? { description: raw.description } : {})
    };
  }
  return {type:'object', properties, required, additionalProperties:false};
}
