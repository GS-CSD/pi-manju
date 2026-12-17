import { describe, expect, it } from "vitest";
import { compressedContextPrompt, createCompressedContext } from "../contextCompression";

describe("context compression", () => {
  it("creates a compact summary from recent chat messages", () => {
    const summary = createCompressedContext(
      [
        { speaker: "operator", text: "我要一个能查天气的 Jarvis。" },
        { speaker: "jarvis", text: "我会加入天气工具。" },
        { speaker: "operator", text: "再增加命令行运行能力。" }
      ],
      "zh"
    );

    expect(summary).toContain("压缩上下文");
    expect(summary).toContain("operator: 我要一个能查天气的 Jarvis。");
    expect(summary).toContain("jarvis: 我会加入天气工具。");
    expect(summary.length).toBeLessThan(700);
  });

  it("wraps the next user request with the compressed context", () => {
    const prompt = compressedContextPrompt("继续", "压缩上下文\noperator: 做 Jarvis", "zh");

    expect(prompt).toContain("以下是已压缩的对话上下文");
    expect(prompt).toContain("压缩上下文");
    expect(prompt).toContain("用户当前问题：继续");
  });
});
