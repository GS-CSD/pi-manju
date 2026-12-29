// @vitest-environment node
import { mkdtemp, writeFile, rm, mkdir, symlink, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { describe, it, expect, vi } from 'vitest';
import { getStudioSkill, studioModelingSkillPath } from '../agent/skills/studioSkills';

const modulePath = path.resolve('apps/desktop/scripts/agent/shared/studio-skills.mjs');
const { createStudioSkillResources } = await import(pathToFileURL(modulePath).href);

describe('Pi native Studio Skill resources', () => {
  it('discovers only supplied Skills and permits reading only the Skill and contained Markdown references', async () => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'studio-skill-test-')));
    const filename = path.join(root, 'SKILL.md');
    try {
      await writeFile(filename, 'first instructions');
      await mkdir(path.join(root, 'references'));
      const reference = path.join(root, 'references', 'scene-design.md');
      await writeFile(reference, 'design reference');
      const loadSkills = vi.fn().mockReturnValue({ skills: [{ name: 'studio-modeling', filePath: filename, baseDir: root, description: 'Modeling' }], diagnostics: [] });
      const scoped = await createStudioSkillResources({ loadSkills }, { cwd: root, agentDir: path.join(root, 'agent'), skillPaths: [filename] });
      expect(loadSkills).toHaveBeenCalledWith(expect.objectContaining({ includeDefaults: false, skillPaths: [filename] }));
      expect(await scoped.read(filename)).toBe('first instructions');
      expect(await scoped.read('references/scene-design.md')).toBe('design reference');
      if (process.platform === 'win32') {
        expect(await scoped.read('references\\scene-design.md')).toBe('design reference');
        for (const invalid of ['references\\..\\SKILL.md', 'references\\scene-design.md:stream.md', '\\\\server\\share\\file.md'])
          await expect(scoped.read(invalid)).rejects.toThrow(/registered Studio Skill/);
      }
      await writeFile(filename, 'revised instructions');
      expect(await scoped.read(filename)).toBe('revised instructions');
      await expect(scoped.read('../auth.json')).rejects.toThrow(/registered Studio Skill/);
      await expect(scoped.read('references/../../auth.json')).rejects.toThrow(/registered Studio Skill/);
      await expect(scoped.read(path.join(root, 'other.md'))).rejects.toThrow(/registered Studio Skill/);
      await expect(scoped.read(path.join(root, 'references', 'missing.md'))).rejects.toThrow();
      await writeFile(path.join(root, 'other.md'), 'outside reference scope');
      await symlink(path.join(root, 'other.md'), path.join(root, 'references', 'escaped.md'));
      await expect(scoped.read('references/escaped.md')).rejects.toThrow(/inside the registered Skill/);
      await expect(scoped.read('references/design.json')).rejects.toThrow(/registered Studio Skill/);
      await mkdir(path.join(root, 'other'));
      await symlink(filename, path.join(root, 'other', 'SKILL.md'));
      await expect(scoped.read(path.join(root, 'other', 'SKILL.md'))).rejects.toThrow(/registered Studio Skill/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('makes render-delivery guidance readable through the same scoped native Skill resource', async () => {
    const filename = await realpath(studioModelingSkillPath()), root = path.dirname(filename);
    const loadSkills = vi.fn().mockReturnValue({ skills: [{ name: 'studio-modeling', filePath: filename, baseDir: root }], diagnostics: [] });
    const scoped = await createStudioSkillResources({ loadSkills }, { cwd: root, agentDir: root, skillPaths: [filename] });
    const instructions = await scoped.read(filename);
    expect(instructions).toContain('references/render-delivery.md');
    expect(instructions).toContain('**外观**');
    const reference = await scoped.read('references/render-delivery.md');
    expect(reference).toContain('objects[].prompt');
    expect(reference).toContain('尚未渲染');
    expect(reference).toContain('导出场景MP4到画布');
    expect(reference).toContain('本轮只有后台草案工具');
    expect(reference).toContain('不自动重复渲染');
    expect(reference).toContain('用户明确仅做白模');
    expect(reference).toContain('shader');
    expect(reference).toContain('原节点');
  });

  it('fails when Pi cannot discover a requested Skill rather than silently falling back', async () => {
    const loadSkills = vi.fn().mockReturnValue({ skills: [], diagnostics: [] });
    await expect(createStudioSkillResources({ loadSkills }, { cwd: '.', agentDir: '.', skillPaths: [studioModelingSkillPath()] })).rejects.toThrow('PI_SKILL_UNAVAILABLE');
  });

  it('serves the same file through native and compatibility Skill names', () => {
    const first = getStudioSkill('studio-modeling', []);
    expect(first.instructions).toBe(getStudioSkill('object-to-3d', []).instructions);
    expect(first.instructions).toContain('name: studio-modeling');
    expect(first.instructions).toContain('提交前质量底线');
    expect(first.instructions).toContain('characterCardId');
  });
});
