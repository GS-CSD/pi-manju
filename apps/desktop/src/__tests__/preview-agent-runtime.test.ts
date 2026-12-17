import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const previewScriptPath = path.resolve(__dirname, "..", "..", "scripts", "preview-with-ai.mjs");

describe("preview agent runtime source contract", () => {
  it("initializes the runtime and shared string helper before configured-model requests", () => {
    const script = readFileSync(previewScriptPath, "utf8");
    const runner = script.slice(
      script.indexOf("async function runPreviewAgentLoop"),
      script.indexOf("function parseProviderTextFromBody")
    );

    expect(script).toContain("function getPreviewAgentRuntime");
    expect(script).toContain("previewAgentRuntime = createJarvisRuntime()");
    expect(script).toContain("function stringFromUnknown");
    expect(runner).toContain("const runtime = getPreviewAgentRuntime()");
  });
});
