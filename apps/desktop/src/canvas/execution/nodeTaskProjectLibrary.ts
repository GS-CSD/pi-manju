import type { LoadProjectLibraryInput, ProjectLibrary } from '../../projectDatabase';

/** Restoring a page must not replay its emergency save over a live Host task.
 * Return the library read and a warning; the browser keeps the unmatched backup.
 */
export async function loadNodeTaskProjectLibrary(
  projects: { load(input?: LoadProjectLibraryInput): Promise<ProjectLibrary> },
  isBusy: (projectId: string) => boolean,
  input?: LoadProjectLibraryInput
): Promise<ProjectLibrary> {
  if (!input?.pending || !isBusy(input.pending.project.id)) return projects.load(input);
  const { pending: _pending, ...readInput } = input;
  const library = await projects.load(readInput);
  return { ...library, warnings: [...library.warnings, '后台节点任务仍在处理此项目；未重放本机待恢复编辑，备份已保留，请待任务收尾后核对。'] };
}
