import { describe, expect, it } from "vitest";
import { parseCanvasCommand } from "../videoStudio/canvas/canvasCommand";
describe("explicit local canvas commands", () => {
  it.each(["帮我整理画布", "请帮我整理一下当前画布。", "自动整理节点", "重新排列画布节点", "整理节点布局吧", "arrange the canvas", "auto-layout nodes", "tidy nodes"])("recognizes arrangement: %s", request => {
    expect(parseCanvasCommand(request)).toBe("arrange");
  });
  it.each(["撤销整理", "帮我撤销上次自动整理", "撤销节点布局", "undo layout", "undo canvas arrangement"])("recognizes undo: %s", request => {
    expect(parseCanvasCommand(request)).toBe("undo_arrange");
  });
  it.each(["你好", "如何整理画布？", "帮我整理画布好吗？", "不要整理画布", "帮我整理画布并删除失败节点", "整理画布，重新生成所有图片", "修改画布节点的提示词", "撤销", "撤销上一步时间线编辑", "帮我整理画布的故事内容", "有人说帮我整理画布", "整理画布吗？", '"帮我整理画布"', "安排15秒的广告"])("leaves discussion or mixed edits to the model: %s", request => {
    expect(parseCanvasCommand(request)).toBeUndefined();
  });
});
