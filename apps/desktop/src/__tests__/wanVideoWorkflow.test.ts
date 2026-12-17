import { describe, expect, it } from "vitest";
import { wanVideoCanonicalSpec, wanVideoTaskHintFromText } from "../wanVideoWorkflow";

describe("Wan2.2 video workflow policy", () => {
  it("maps user video intent to Wan task hints without relying on templates", () => {
    expect(wanVideoTaskHintFromText("\u8bed\u97f3\u53e3\u64ad\u6570\u5b57\u4eba\u89c6\u9891")).toBe("s2v-14B");
    expect(wanVideoTaskHintFromText("\u53c2\u8003\u56fe\u505a\u56fe\u751f\u89c6\u9891")).toBe("i2v-A14B");
    expect(wanVideoTaskHintFromText("\u89d2\u8272\u52a8\u753b\u548c\u52a8\u4f5c\u8fc1\u79fb")).toBe("animate-14B");
    expect(wanVideoTaskHintFromText("hybrid text-image-to-video on 4090")).toBe("ti2v-5B");
    expect(wanVideoTaskHintFromText("cinematic product launch video")).toBe("t2v-A14B");
  });

  it("exposes Wan model, size, and input requirements as model guidance", () => {
    expect(
      wanVideoCanonicalSpec({
        prompt: "\u53c2\u8003\u56fe\u505a\u56fe\u751f\u89c6\u9891",
        aspectRatio: "9:16",
        wanTaskHint: "i2v-A14B"
      })
    ).toMatchObject({
      family: "Wan2.2",
      task: "i2v-A14B",
      model: "Wan2.2-I2V-A14B",
      sizeHint: "720*1280",
      inputs: {
        requiredByTask: ["image"]
      }
    });
  });
});
