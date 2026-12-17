import { describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createPiStudioTools } from '../agent/pi/tools';
import { createWebSceneReview } from '../canvas/drafts/webSceneReview';

function fixture() {
  const project = createEmptyVideoProject({ id: 'scene_recovery', title: '场景草案修复', prompt: '下楼后直行，身后跟拍', initialRevisionId: 'r', createdAt: '2026-11-17T00:00:00Z' });
  const services = { projects: { get: vi.fn().mockResolvedValue({ project }) }, providers: { listProviderConnections: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]) }, execution: { submitNode: vi.fn() } };
  const tools = createPiStudioTools(services as unknown as Parameters<typeof createPiStudioTools>[0]);
  const context = { project, sourceRequest: '帮我建模一个人从楼梯下来后直走，运镜跟随主人公', requestId: 'scene_repair', signal: new AbortController().signal };
  return { project, services, tools, context };
}

describe('recoverable scene draft validation', () => {
  it('accepts the reported 14-unit corridor without dropping the modeling node', async () => {
    const { project, services, tools, context } = fixture();
    const plan = { version: 1, objects: [{ name: 'corridor_floor', shape: 'cube', location: [0, -4, -1.9], scale: [6, 14, .2], bodyType: 'fixed' }] };
    try {
      const result = await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify(plan) }, context);
      expect(result).toMatchObject({ status: 'completed', result: { reviewOnly: true, applied: false, executed: false, proposal: { operations: expect.arrayContaining([expect.objectContaining({ type: 'addNode', node: expect.objectContaining({ capabilityId: 'model.generate', params: { modelingPlan: expect.objectContaining({ objects: expect.arrayContaining([expect.objectContaining(plan.objects[0])]) }) } }) })]) } } });
      expect(project.graph.nodes).toEqual([]);expect(services.execution.submitNode).not.toHaveBeenCalled();
    } finally { tools.approvals.dispose(); }
  });

  it('keeps a scene title instead of rejecting harmless metadata', async () => {
    const { tools, context } = fixture();
    try {
      expect(await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify({ version: 1, title: '下楼后的连续跟拍', objects: [{ name: 'stage', shape: 'cube', bodyType: 'fixed' }] }) }, context)).toMatchObject({ status: 'completed', result: { proposal: { operations: expect.arrayContaining([expect.objectContaining({ type: 'addNode', node: expect.objectContaining({ title: '下楼后的连续跟拍' }) })]) } } });
    } finally { tools.approvals.dispose(); }
  });

  it('returns actionable field errors so a corrected scene succeeds on the next call', async () => {
    const { tools, context } = fixture();
    const review = createWebSceneReview(context.project, context.sourceRequest);
    try {
      const result = await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify({ version: 1, objects: [{ name: 'hero', shape: 'unsupported-sk-private-shape' }] }) }, context);
      expect(result).toMatchObject({ status: 'failed', code: 'scene_plan_invalid', issues: expect.arrayContaining([expect.objectContaining({ path: 'objects.0.shape', code: 'invalid_enum_value' })]) });
      expect(JSON.stringify(result)).not.toContain('sk-private-shape');
      review.capture('studio_web_scene_draft', result);
      expect(() => review.text()).toThrow('issues');
      const corrected = await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify({ version: 1, objects: [{ name: 'hero', shape: 'sphere', location: [0, 0, 2], bodyGroup: 'hero' }], objectMotions: [{ bodyGroup: 'hero', easing: 'smooth', keyframes: [{ at: 0, location: [0, 0, 2] }, { at: .5, location: [0, 1, 1] }, { at: 1, location: [0, 4, 1] }] }] }) }, context);
      expect(corrected).toMatchObject({ status: 'completed' });
      review.capture('studio_web_scene_draft', corrected);
      expect(review.text()).toContain('model.generate');
    } finally { tools.approvals.dispose(); }
  });

  it('does not apply a request-specific motion rule to an otherwise valid static scene', async () => {
    const { tools, context } = fixture();
    try {
      const result = await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify({ version: 1, objects: [{ name: 'hero', shape: 'cube', bodyGroup: 'hero' }, { name: 'stairs', shape: 'cube', bodyType: 'fixed' }] }) }, context);
      expect(result).toMatchObject({ status: 'completed', result: { reviewOnly: true, applied: false, executed: false } });
    } finally { tools.approvals.dispose(); }
  });

  it('rejects an empty modeling draft instead of creating a blank scene node', async () => {
    const { tools, context } = fixture();
    try {
      const result = await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify({ version: 1, objects: [] }) }, context);
      expect(result).toMatchObject({ status: 'failed', code: 'scene_plan_empty' });
    } finally { tools.approvals.dispose(); }
  });

  it('allows offset framing so the routed Skill can assess composition', async () => {
    const { tools, context } = fixture();
    const camera = { position: [6, -9, 5], target: [0, 0, 0] };
    try {
      const result = await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify({ version: 1, objects: [{ name: 'hero', shape: 'cube', location: [0, 5, 2], bodyGroup: 'hero' }], objectMotions: [{ bodyGroup: 'hero', easing: 'smooth', keyframes: [{ at: 0, location: [0, 5, 2] }, { at: .5, location: [0, 4, 1] }, { at: 1, location: [0, 1, 1] }] }], camera, activeCameraId: 'follow', cameras: [{ ...camera, id: 'follow', name: '身后跟拍', motion: { easing: 'smooth', follow: { objectIndex: 0 }, end: camera, waypoints: [{ at: .5, camera }] } }] }) }, context);
      expect(result).toMatchObject({ status: 'completed' });
    } finally { tools.approvals.dispose(); }
  });

  it('reports JSON errors and rejects executable fields without exposing their contents', async () => {
    const { tools, context } = fixture();
    try {
      expect(await tools.execute('studio_web_scene_draft', { planJson: '{"version":' }, context)).toMatchObject({ status: 'failed', code: 'scene_plan_json_invalid' });
      const unsafe = await tools.execute('studio_web_scene_draft', { planJson: JSON.stringify({ version: 1, objects: [], code: 'Bearer sk-private-script-value' }) }, context);
      expect(unsafe).toMatchObject({ status: 'failed', code: 'scene_plan_invalid' });
      expect(JSON.stringify(unsafe)).not.toContain('sk-private');
    } finally { tools.approvals.dispose(); }
  });

  it('returns the same scene field diagnostics through the whole-canvas draft tool', async () => {
    const { tools, context, project } = fixture();
    const proposal = { baseRevision: project.headRevision, summary: '修正场景', affectedNodeIds: ['scene'], missingInputs: [], operations: [
      { type: 'setBrief', sourceRequest: context.sourceRequest, brief: { ...project.brief, objective: context.sourceRequest, constraints: [], acceptanceCriteria: [], characterCards: [], sceneCards: [] } },
      { type: 'addNode', node: { id: 'scene', title: '3D', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { modelingPlan: { version: 1, objects: [{ name: 'floor', shape: 'cube', scale: [6, -14, .2] }] } }, inputs: {}, approval: 'required', status: 'draft', outputAssetIds: [] } }
    ] };
    try {
      expect(await tools.execute('studio_canvas_draft', { proposalJson: JSON.stringify(proposal) }, context)).toMatchObject({ status: 'failed', code: 'scene_plan_invalid', issues: expect.arrayContaining([expect.objectContaining({ path: 'operations.1.node.params.modelingPlan.objects.0.scale.1', code: 'too_small' })]) });
    } finally { tools.approvals.dispose(); }
  });
});

it.each([true,false])('reviews all 22 edits including a blank Blender node (legacy identity %s)',async legacy=>{
  const {project,services,tools,context}=fixture();
  const before=structuredClone(project);
  const ids=Array.from({length:9},(_,i)=>'n'+i);
  const operations=[
    {type:'setBrief',sourceRequest:context.sourceRequest,brief:{...project.brief,objective:context.sourceRequest,constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]}},
    ...ids.map((id,i)=>({type:'addNode',node:{id,...(legacy?{agentId:id}:{}),capabilityId:i===0?'model.generate':i===8?'timeline.compose':'video.generate',
      capabilityVersion:'1',title:id,position:{x:i*240,y:0},params:{prompt:context.sourceRequest},inputs:{},approval:'required',status:'draft',outputAssetIds:[]}})),
    ...ids.slice(1,8).map(id=>({type:'connectPorts',edge:{id:'edge_'+id,sourceNodeId:id,sourcePortId:'video',targetNodeId:'n8',targetPortId:'media'}})),
    ...ids.slice(0,4).map((nodeId,i)=>({type:'moveNode',nodeId,position:{x:i*240,y:80}})),
    {type:'addTrack',track:{id:'film',title:'成片',kind:'video',exclusive:true}}
  ];
  const proposalJson=JSON.stringify({baseRevision:project.headRevision,summary:'Blender 机甲与连续跟拍',operations,affectedNodeIds:ids,missingInputs:[]});
  try{
    const result=await tools.execute('studio_canvas_draft',{proposalJson},context);
    expect(result,JSON.stringify(result)).toMatchObject({status:'completed',result:{reviewOnly:true,applied:false,executed:false}});
    const review=createWebSceneReview(project,context.sourceRequest);
    review.capture('studio_canvas_draft',result);
    const draft=JSON.parse(review.text()!);
    expect(draft.operations).toHaveLength(22);
    expect(draft.operations[1].node.params).toEqual({prompt:context.sourceRequest});
    expect(draft.operations.filter((op:any)=>op.node && 'agentId' in op.node)).toEqual([]);
    expect(project).toEqual(before);
    expect(services.execution.submitNode).not.toHaveBeenCalled();
  }finally{tools.approvals.dispose();}
});
