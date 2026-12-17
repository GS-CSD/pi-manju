import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { blenderSceneRenderScriptForTest, createBlenderSceneRenderService, detectBlender } from "../blenderSceneRenderService";

const originalExecutable = process.env.JARVIS_BLENDER_EXECUTABLE;
const directories: string[] = [];

afterEach(async () => {
  if (originalExecutable === undefined) delete process.env.JARVIS_BLENDER_EXECUTABLE;
  else process.env.JARVIS_BLENDER_EXECUTABLE = originalExecutable;
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe("Blender scene renderer", () => {
  it('rejects invalid identifiers and scene plans before spawning Blender or writing files', async () => {
    const renderer = createBlenderSceneRenderService('/must-not-be-created');
    const plan = { version: 1 as const, objects: [] };
    await expect(renderer.render({ projectId: '../outside', nodeId: 'n', plan })).rejects.toThrow('ID');
    await expect(renderer.render({ projectId: 'p', nodeId: '../outside', plan })).rejects.toThrow('ID');
    await expect(renderer.render({ projectId: 'p', nodeId: 'n', plan: { ...plan, durationSeconds: 99 } })).rejects.toThrow();
  });
  it("detects a configured Blender executable and caches a usable capability", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-blender-"));
    directories.push(directory);
    const executable = path.join(directory, "blender");
    await writeFile(executable, "#!/bin/sh\ncase \"$*\" in *python-expr*) exit 1;; esac\nprintf 'Blender 4.3.0\\n'\n");
    await chmod(executable, 0o700);
    process.env.JARVIS_BLENDER_EXECUTABLE = executable;

    await expect(detectBlender()).resolves.toEqual(expect.objectContaining({
      available: true,
      executable,
      version: "Blender 4.3.0",
      formats: ["png"]
    }));
  });

  it('does not return success or evidence when a fake renderer produces a corrupt MP4', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'jarvis-blender-'));
    directories.push(directory);
    const executable = path.join(directory, 'blender');
    await writeFile(executable, `#!/bin/sh
case "$*" in
  *--version*) printf 'Blender 4.3 test\\n';;
  *--python-expr*) printf 'JARVIS_VIDEO_OUTPUT_OK\\n';;
  *) for output do :; done; dd if=/dev/zero of="$output" bs=256 count=1 2>/dev/null;;
esac
`);
    await chmod(executable, 0o700);
    process.env.JARVIS_BLENDER_EXECUTABLE = executable;
    const output = path.join(directory, 'outputs');
    await expect(createBlenderSceneRenderService(output).render({ projectId: 'project.with-dots', nodeId: 'n', plan: { version: 1, objects: [] } })).rejects.toThrow('MP4');
    const [job] = await readdir(path.join(output, 'project.with-dots'));
    expect(await readdir(path.join(output, 'project.with-dots', job))).not.toContain('render-evidence.json');
  });

  it("selects video media before probing FFmpeg on Blender 5", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-blender-"));
    directories.push(directory);
    const executable = path.join(directory, "blender");
    await writeFile(executable, `#!/bin/sh
case "$*" in
  *--version*) printf 'Blender 5.2.3\\n';;
  *--python-exit-code*"settings.media_type = 'VIDEO'"*"settings.file_format = 'FFMPEG'"*) printf 'JARVIS_VIDEO_OUTPUT_OK\\n';;
  *) exit 1;;
esac
`);
    await chmod(executable, 0o700);
    process.env.JARVIS_BLENDER_EXECUTABLE = executable;
    await expect(detectBlender()).resolves.toMatchObject({ available: true, formats: ["mp4", "png"] });
  });

  it("requires a success marker even when Blender exits zero after a Python error", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-blender-"));
    directories.push(directory);
    const executable = path.join(directory, "blender");
    await writeFile(executable, "#!/bin/sh\nprintf 'Blender 5.2.3\\n'\n");
    await chmod(executable, 0o700);
    process.env.JARVIS_BLENDER_EXECUTABLE = executable;
    await expect(detectBlender()).resolves.toMatchObject({ available: true, formats: ["png"] });
  });

  it("keeps the safe background render contract in the generated script", () => {
    const script = blenderSceneRenderScriptForTest();
    expect(script).toContain("read_factory_settings(use_empty=True)");
    expect(script).toContain("FFMPEG");
    expect(script).toContain("H264");
    expect(script).toContain("keyframe_insert");
  });
});
