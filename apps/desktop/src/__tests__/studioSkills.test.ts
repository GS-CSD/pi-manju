// @vitest-environment node
import {describe,it,expect} from 'vitest';import{createPiStudioTools}from'../agent/pi/tools';import{createEmptyVideoProject}from'@jarvis/runtime/videoStudio/browser';import{studioSkills,studioSkillsPrompt}from'../agent/skills/studioSkills';
describe('bundled goal-oriented Studio Skills',()=>{it('discovers versioned playbooks through real host tools without permissions or side effects',async()=>{const tools=createPiStudioTools({} as Parameters<typeof createPiStudioTools>[0]);const project=createEmptyVideoProject({id:'p',title:'Test',prompt:'Test',createdAt:'2026-10-30T00:00:00Z',initialRevisionId:'r'});const before=JSON.stringify(project),context={project,requestId:'r',signal:new AbortController().signal};const list=await tools.execute('studio_skills_list',{},context);expect(list).toMatchObject({status:'completed'});for(const skill of studioSkills){expect(skill.version).toBe(1);expect(studioSkillsPrompt).toContain(skill.id);const result=await tools.execute('studio_skill_get',{id:skill.id},context);expect(result).toMatchObject({status:'completed',result:{id:skill.id,policy:'instructions_only_no_permission_grant'}})}expect(JSON.stringify(project)).toBe(before);expect(await tools.execute('studio_skill_get',{id:'../../private'},context)).toMatchObject({status:'failed'});tools.approvals.dispose()});it('distinguishes static orbit, world, character mesh and actual battle choreography',()=>{const skill=studioSkills.find(s=>s.id==='script-scene-previsualization')!;expect(skill.instructions).toContain('skeletal binding');expect(skill.instructions).toContain('studio-modeling');expect(skill.instructions).toContain('studio_skill_get');});});

it('describes blank single-session authoring without granting its scoped initial-program tool to ordinary planning',async()=>{
  const tools=createPiStudioTools({} as Parameters<typeof createPiStudioTools>[0]);
  try {
    const project=createEmptyVideoProject({id:'blank',title:'Blank',prompt:'Create a city',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
    const result=await tools.execute('studio_3d_capabilities',{}, {project,requestId:'capabilities',signal:new AbortController().signal});
    expect(result).toMatchObject({status:'completed',result:{fullScene:{defaultAuthoring:'single_native_agent_from_blank_through_render_review_and_revision',automaticTask:{initialNode:'model.generate_without_modelingPlan',toolScope:'only_when_host_supplies_authorized_scoped_tools'}}}});
    expect(tools.list().some(tool=>tool.name==='studio_scene_create_program')).toBe(false);
    expect(studioSkillsPrompt).toContain('没有 modelingPlan');
    expect(studioSkillsPrompt).toContain('用户明确只要源码或设计草案时才用 studio_blender_scene_draft');
  } finally {tools.approvals.dispose();}
});
