import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadLocalEnvFiles, parseEnvFileContent } from "../localEnv";

describe("local env loader", () => {
  it("parses dotenv-style values without exposing comments or invalid keys", () => {
    expect(
      parseEnvFileContent(`
        # comment
        DASHSCOPE_API_KEY=dashscope-key
        export JARVIS_TTS_MODEL="cosyvoice-v3-flash"
        JARVIS_TTS_VOICE='longanyang'
        1INVALID=ignored
        EMPTY_LINE
      `)
    ).toEqual({
      DASHSCOPE_API_KEY: "dashscope-key",
      JARVIS_TTS_MODEL: "cosyvoice-v3-flash",
      JARVIS_TTS_VOICE: "longanyang"
    });
  });

  it("loads .env.local before .env without overriding existing environment values", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "jarvis-env-"));
    try {
      writeFileSync(path.join(root, ".env.local"), "DASHSCOPE_API_KEY=local-key\nJARVIS_TTS_MODEL=local-model\n");
      writeFileSync(path.join(root, ".env"), "DASHSCOPE_API_KEY=env-key\nJARVIS_TTS_VOICE=env-voice\n");
      const target: Record<string, string | undefined> = {
        JARVIS_TTS_MODEL: "system-model"
      };

      const loaded = loadLocalEnvFiles(root, target);

      expect(loaded).toEqual({
        DASHSCOPE_API_KEY: "local-key",
        JARVIS_TTS_VOICE: "env-voice"
      });
      expect(target).toEqual({
        DASHSCOPE_API_KEY: "local-key",
        JARVIS_TTS_MODEL: "system-model",
        JARVIS_TTS_VOICE: "env-voice"
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("prefers config files while preserving exported values and legacy fallbacks in both loaders", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "jarvis-env-layout-"));
    try {
      mkdirSync(path.join(root, "config"));
      writeFileSync(path.join(root, "config/.env.local"), "DASHSCOPE_API_KEY=config-local\nJARVIS_TTS_MODEL=config-model\n");
      writeFileSync(path.join(root, "config/.env"), "DASHSCOPE_API_KEY=config-base\nJARVIS_TTS_VOICE=config-voice\n");
      writeFileSync(path.join(root, ".env.local"), "DASHSCOPE_API_KEY=legacy-local\nLEGACY_FALLBACK=still-supported\n");
      writeFileSync(path.join(root, ".env"), "JARVIS_TTS_VOICE=legacy-voice\n");
      const expected = { JARVIS_TTS_MODEL: "exported-model", DASHSCOPE_API_KEY: "config-local", JARVIS_TTS_VOICE: "config-voice", LEGACY_FALLBACK: "still-supported" };
      const target = { JARVIS_TTS_MODEL: "exported-model" };
      loadLocalEnvFiles(root, target);
      expect(target).toEqual(expected);

      const scriptUrl = pathToFileURL(path.resolve(__dirname, "../../scripts/load-local-env.mjs")).href;
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import { loadLocalEnvFiles } from ${JSON.stringify(scriptUrl)};
        const target = { JARVIS_TTS_MODEL: 'exported-model' };
        loadLocalEnvFiles(${JSON.stringify(root)}, target);
        console.log(JSON.stringify(target));
      `], { encoding: "utf8", timeout: 5000 });
      expect(child.status).toBe(0);
      expect(JSON.parse(child.stdout)).toEqual(expected);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
