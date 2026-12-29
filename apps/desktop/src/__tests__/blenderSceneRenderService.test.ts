import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blenderSceneRenderScriptForTest, createBlenderSceneRenderService, detectBlender } from "../blenderSceneRenderService";

// The fixture is a local Node subprocess. Windows cannot execute shebang files.
// Refuse fallback to any installed Blender if a fixture probe fails.
vi.mock("node:child_process", async importOriginal => {
  const native = await importOriginal<typeof import("node:child_process")>();
  return { ...native, spawn(command:string, args:string[], options:import("node:child_process").SpawnOptions) {
    if (!directories.some(dir => command === path.join(dir, "blender.cjs"))) throw Error("Unexpected executable");
    return process.platform === "win32"
      ? native.spawn(process.execPath, [command,...args], options)
      : native.spawn(command, args, options);
  }};
});

async function rendererFixture(source:string) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-blender-"));
  directories.push(directory);
  const executable = path.join(directory, "blender.cjs");
  await writeFile(executable, "#!/usr/bin/env node\nconst args=process.argv.slice(2);\n"+source);
  await chmod(executable, 0o700);
  process.env.JARVIS_BLENDER_EXECUTABLE = executable;
  return {directory,executable};
}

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
    const {executable} = await rendererFixture(`
      if (args.includes('--python-expr')) process.exit(1);
      console.log('Blender 4.3.0');
    `);

    await expect(detectBlender()).resolves.toEqual(expect.objectContaining({
      available: true,
      executable,
      version: "Blender 4.3.0",
      formats: ["png"]
    }));
  });

  it('does not return success or evidence when a fake renderer produces a corrupt MP4', async () => {
    const {directory} = await rendererFixture(`
      if (args.includes('--version')) console.log('Blender 4.3 test');
      else if (args.includes('--python-expr')) console.log('JARVIS_VIDEO_OUTPUT_OK');
      else require('node:fs').writeFileSync(args.at(-1), Buffer.alloc(256));
    `);
    const output = path.join(directory, 'outputs');
    await expect(createBlenderSceneRenderService(output).render({ projectId: 'project.with-dots', nodeId: 'n', plan: { version: 1, objects: [] } })).rejects.toThrow('MP4');
    const [job] = await readdir(path.join(output, 'project.with-dots'));
    expect(await readdir(path.join(output, 'project.with-dots', job))).not.toContain('render-evidence.json');
  });

  it("selects video media before probing FFmpeg on Blender 5", async () => {
    await rendererFixture(`
      if (args.includes('--version')) console.log('Blender 5.2.3');
      else if (args.includes('--python-exit-code') && args.includes('--python-expr') &&
          /settings[.]media_type = 'VIDEO'[^]*settings[.]file_format = 'FFMPEG'/.test(args.at(-1)))
        console.log('JARVIS_VIDEO_OUTPUT_OK');
      else process.exit(1);
    `);
    await expect(detectBlender()).resolves.toMatchObject({ available: true, formats: ["mp4", "png"] });
  });

  it("requires a success marker even when Blender exits zero after a Python error", async () => {
    await rendererFixture("console.log('Blender 5.2.3');");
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
