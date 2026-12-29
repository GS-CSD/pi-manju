import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

/** Use Pi's native discovery for host-supplied Skill files, never global discovery. */
export async function createStudioSkillResources(sdk, input) {
  const allowed = new Set(await Promise.all((input.skillPaths ?? []).map(filename => realpath(filename))));
  const resources = sdk.loadSkills({ cwd: input.cwd, agentDir: input.agentDir, skillPaths: [...allowed], includeDefaults: false });
  if (resources.diagnostics.some(item => item.type === 'error') || resources.skills.length !== allowed.size) throw Error('PI_SKILL_UNAVAILABLE');
  for (const skill of resources.skills) {
    if (!allowed.has(await realpath(skill.filePath))) throw Error('PI_SKILL_UNAVAILABLE');
  }
  return {
    resources,
    async read(filename) {
      // Windows discovery returns native drive paths. Reject network/device paths,
      // alternate data streams and traversal before resolving any supplied name.
      const windows = process.platform === 'win32';
      if (typeof filename !== 'string' || !filename || filename.includes('\0') ||
          (!windows && filename.includes('\\')) || /(^|[\\/])\.\.([\\/]|$)/.test(filename) ||
          (windows && (/^[\\/]/.test(filename) || filename.replace(/^[a-z]:[\\/]/i, '').includes(':')))) {
        throw Error('Only registered Studio Skill Markdown and its references may be read');
      }
      const requested = path.isAbsolute(filename)
        ? path.resolve(filename)
        : path.resolve(resources.skills[0]?.baseDir ?? input.cwd, filename);
      // Check the lexical path before touching the filesystem; then check its real target.
      const isSkill = resources.skills.some(skill => path.resolve(skill.filePath) === requested);
      const parentSkill = resources.skills.find(skill => {
        const root = path.dirname(path.resolve(skill.filePath));
        const relative = path.relative(root, requested);
        return relative.startsWith(`references${path.sep}`) && !relative.startsWith(`..${path.sep}`) && path.extname(relative).toLowerCase() === '.md';
      });
      if (!isSkill && !parentSkill) throw Error('Only registered Studio Skill Markdown and its references may be read');
      const resolved = await realpath(requested);
      if (isSkill) {
        if (!allowed.has(resolved)) throw Error('Only registered Studio Skill files may be read');
      } else {
        const root = await realpath(path.dirname(parentSkill.filePath));
        const relative = path.relative(root, resolved);
        if (!relative.startsWith(`references${path.sep}`) || relative.startsWith(`..${path.sep}`) || path.extname(resolved).toLowerCase() !== '.md') throw Error('Only Markdown references inside the registered Skill may be read');
      }
      return readFile(resolved, 'utf8');
    }
  };
}
