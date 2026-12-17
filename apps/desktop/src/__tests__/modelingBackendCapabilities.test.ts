import { describe, expect, it, vi } from 'vitest';
import { createPiStudioTools } from '../agent/pi/tools';
import { createEmptyVideoProject, webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { blenderSceneRenderScriptForTest } from '../blenderSceneRenderService';

const project = () => createEmptyVideoProject({ id: 'p', title: 'Test', prompt: 'Test', createdAt: '2026-12-01T00:00:00Z', initialRevisionId: 'r' });

describe('shared Pi/DSH modeling capability discovery', () => {
  it('reports the installed Blender backend without leaking its executable or claiming a live connection', async () => {
    const modelingCapabilities = vi.fn().mockResolvedValue({ available: true, formats: ['mp4', 'png'], version: 'Blender test', executable: '/private/blender' });
    const tools = createPiStudioTools({ modelingCapabilities } as unknown as Parameters<typeof createPiStudioTools>[0]);
    try {
      const result = await tools.execute('studio_3d_capabilities', {}, { project: project(), requestId: 'r', signal: new AbortController().signal });
      expect(result).toMatchObject({ status: 'completed', result: {
        renderBackends: { blender: { available: true, detected: true, formats: ['mp4', 'png'], arbitraryPython: false }, realtime: { connected: false, execution: 'not_connected' } },
        evidence: { metadataIsVisualReview: false },
        appearance: {
          configurable: ['objects[].color', 'objects[].roughness', 'background'],
          objectPromptExecution: 'intent_only_not_shader_or_mesh',
          lighting: { mode: 'renderer_preset', customLights: false },
          unsupported: expect.arrayContaining(['textures', 'metallic', 'emission', 'customLights', 'volumetrics']),
          delivery: { draftIsRendered: false, renderExecution: 'explicit_page_action', reference: 'references/render-delivery.md' }
        }
      } });
      expect(JSON.stringify(result)).not.toContain('/private/blender');
      expect(modelingCapabilities).toHaveBeenCalledOnce();
    } finally { tools.approvals.dispose(); }
  });
  it('keeps the advertised appearance boundary aligned with validated parameters and the actual Blender template', () => {
    const plan = { version: 1, background: '#061322', objects: [{ name: '结构', shape: 'cube', color: '#526674', roughness: .72, prompt: '设计意图，不是 shader' }] };
    expect(webModelingPlanSchema.parse(plan).objects[0]).toMatchObject({ color: '#526674', roughness: .72 });
    for (const field of ['texture', 'metallic', 'emission', 'opacity']) {
      expect(webModelingPlanSchema.safeParse({ ...plan, objects: [{ ...plan.objects[0], [field]: 1 }] }).success).toBe(false);
    }
    expect(webModelingPlanSchema.safeParse({ ...plan, lights: [] }).success).toBe(false);
    const script = blenderSceneRenderScriptForTest();
    expect(script).toContain("shader.inputs['Base Color']");
    expect(script).toContain("shader.inputs['Roughness']");
    expect(script).toContain("bpy.ops.object.light_add(type='AREA'");
    expect(script).toContain("bpy.ops.render.render(animation=True)");
    expect(script).not.toContain("item.get('prompt'");
  });

  it.each([
    { available: false, formats: [], expectedDetected: false },
    { available: true, formats: ['png'], expectedDetected: true }
  ])('does not advertise MP4 rendering for $formats', async ({ available, formats, expectedDetected }) => {
    const tools = createPiStudioTools({ modelingCapabilities: async () => ({ available, formats }) } as unknown as Parameters<typeof createPiStudioTools>[0]);
    try {
      const result = await tools.execute('studio_3d_capabilities', {}, { project: project(), requestId: 'r', signal: new AbortController().signal });
      expect(result).toMatchObject({ status: 'completed', result: { renderBackends: { blender: { available: false, detected: expectedDetected, formats } } } });
    } finally { tools.approvals.dispose(); }
  });
  it('shares an explicit read-only probe between Pi and DSH without probing during capability lookup', async () => {
    const probe = vi.fn().mockResolvedValue({ configured: true, connected: true, captureAvailable: true, arbitraryPython: false, mode: 'read_only', message: 'ready' });
    const tools = createPiStudioTools({ blenderGatewayStatus: probe } as unknown as Parameters<typeof createPiStudioTools>[0]);
    try {
      const context = { project: project(), requestId: 'r', signal: new AbortController().signal };
      await tools.execute('studio_3d_capabilities', {}, context);
      expect(probe).not.toHaveBeenCalled();
      expect(tools.list().find(tool => tool.name === 'studio_blender_gateway_status')).toMatchObject({ policy: 'read', availability: 'ready' });
      expect(await tools.execute('studio_blender_gateway_status', {}, context)).toMatchObject({ status: 'completed', result: { mode: 'read_only', arbitraryPython: false } });
      expect(probe).toHaveBeenCalledOnce();
    } finally { tools.approvals.dispose(); }
  });
  it('keeps browser capabilities available if backend detection fails', async () => {
    const tools = createPiStudioTools({ modelingCapabilities: async () => { throw Error('private path'); } } as unknown as Parameters<typeof createPiStudioTools>[0]);
    try {
      const result = await tools.execute('studio_3d_capabilities', {}, { project: project(), requestId: 'r', signal: new AbortController().signal });
      expect(result).toMatchObject({ status: 'completed', result: { renderBackends: { browser: { available: true }, blender: { available: false, detected: false } } } });
      expect(JSON.stringify(result)).not.toContain('private path');
    } finally { tools.approvals.dispose(); }
  });
});

it('reuses the sandbox probe within one request only',async()=>{
  const probe=vi.fn().mockResolvedValue({available:true});
  const tools=createPiStudioTools({fullSceneCapabilities:probe} as unknown as Parameters<typeof createPiStudioTools>[0]);
  const context={project:project(),requestId:'one',signal:new AbortController().signal};
  try{
    await tools.execute('studio_3d_capabilities',{},context);
    await tools.execute('studio_3d_capabilities',{},context);
    expect(probe).toHaveBeenCalledOnce();
    await tools.execute('studio_3d_capabilities',{},{...context,requestId:'two',signal:new AbortController().signal});
    expect(probe).toHaveBeenCalledTimes(2);
  }finally{tools.approvals.dispose();}
});
