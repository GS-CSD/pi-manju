import { describe, expect, it } from "vitest";
import { parseCodeVideoHtml } from "../videoStudio/codeVideo";
import { buildTextRequest, supportsNodeCapability } from "../videoStudio/textAdapter";

describe("code video capability", () => {
  it("accepts fenced self-contained canvas HTML and rejects browser escape hatches", () => {
    expect(parseCodeVideoHtml("```html\n<!doctype html><canvas></canvas><script>requestAnimationFrame(()=>{});</script>\n```"))
      .toContain("<canvas>");
    expect(() => parseCodeVideoHtml("<canvas></canvas><script>fetch('https://example.com')</script>"))
      .toThrow("外部资源");
    expect(() => parseCodeVideoHtml('<canvas></canvas><img src="https://example.com/ref.png">'))
      .toThrow("外部资源");
    expect(() => parseCodeVideoHtml('<canvas style="background-image:url(https://example.com/bg.png)"></canvas>'))
      .toThrow("外部资源");
    expect(() => parseCodeVideoHtml("<div>not a canvas</div>"))
      .toThrow("canvas");
  });

  it('allows ordinary function declarations but rejects dynamic constructors', () => {
    expect(parseCodeVideoHtml('<canvas></canvas><script>window.renderFrame=function(t){};</script>')).toContain('function(t)');
    expect(() => parseCodeVideoHtml('<canvas></canvas><script>new Function("return 1")</script>')).toThrow();
  });
  it("maps code video to a verified chat model and sends image references as multimodal content", () => {
    expect(supportsNodeCapability("code.video", "chat.completions")).toBe(true);
    const request = buildTextRequest({
      capabilityId: "code.video",
      modelId: "vision-model",
      prompt: "让产品做粒子化旋转",
      inputs: { image: [{ id: "ref", kind: "image", uri: "https://media.example/ref.png" }] }
    });
    expect(request.max_completion_tokens).toBe(12_000);
    expect(request.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "user", content: expect.arrayContaining([
        expect.objectContaining({ type: "image_url" })
      ]) })
    ]));
  });
});
