import { describe, expect, it } from "vitest";
import {
  buildTextRequest, formatShotTable, parseShotTable, SHOT_TABLE_INSTRUCTION, timeShotTable,
  type ShotTable, type ShotTableRow,
} from "../videoStudio/browser";

const row: ShotTableRow = { duration: 0.1, description: "开门", motion: "推进", source: "第一段" };
const table: ShotTable = { shared: "", rows: [row, { ...row, duration: 0.2 }] };
const markdown = `| 镜号 | 起始秒 | 结束秒 | 时长秒 | 画面描述 | 动作与运镜 | 原文依据 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 | 0.1 | 0.1 | 开门 | 推进 | 第一段 |
| 2 | 0.1 | 0.3 | 0.2 | 开门 | 推进 | 第一段 |`;

it('generates six columns, accepts seconds, retains legacy evidence and derives the time range', () => {
  const six = {shared:'冬天',rows:[{...row,framing:'大特写',analysis:'突出手势|呼应开场\n下一镜<br>原文依据：测试'}, {...row,source:''}]};
  const text = formatShotTable(six);
  expect(text.split('\n')[2]).toBe('| 编号 | 时长 | 景别 | 运镜 | 画面 | 镜头分析 |');
  expect(SHOT_TABLE_INSTRUCTION).toContain(text.split('\n')[2]);
  expect(text).not.toContain('起始秒');
  expect(parseShotTable(text.replace('| 1 | 0.1 |','| 01 | 0.1 秒 |'))).toEqual(six);
  expect(timeShotTable(parseShotTable(text)!)[1]).toMatchObject({start:0.1,end:0.2});
  expect(parseShotTable(formatShotTable(parseShotTable(markdown)!))).toEqual(table);
  for (const malformed of [text.replace('景别','视角'),text.replace('大特写 |',''),text.replace('| 2 |','| 3 |'),text.replace('0.1','1.0001')]) {
    expect(()=>parseShotTable(malformed)).toThrow();
  }
});

describe("分镜表草稿", () => {
  it("保留空表、空描述、空白、对白、换行、反斜线和竖线", () => {
    const draft = {
      shared: " 前景|背景\r\n夜晚 ",
      rows: [{ ...row, description: "", motion: "\\|跟拍\\", source: "\t甲：‘走！’\n乙：\\n| " }],
    };
    expect(parseShotTable(formatShotTable(draft))).toEqual(draft);
    expect(parseShotTable(formatShotTable({ shared: "", rows: [] }))).toEqual({ shared: "", rows: [] });
  });

  it("接受独立 Markdown 围栏、对齐分隔行与 CRLF", () => {
    const text = `\`\`\`markdown\n共同设定：傍晚\n${markdown.replace("---", ":---:")}\n\`\`\``;
    expect(parseShotTable(text.replace(/\n/g, "\r\n"))).toEqual({ ...table, shared: "傍晚" });
  });

  it.each(["", "共同设定：夜景\n镜头一：开门", "| 镜号 | 描述 |\n| --- | --- |", "请写镜号 | 起始秒 | 结束秒"])("不接管旧文本 %s", text => {
    expect(parseShotTable(text)).toBeUndefined();
  });

  it.each([
    ["镜号", "序号"], ["起始秒 |", ""], ["画面描述", "场景"], ["---", ""], ["| 2 |", "| 3 |"], ["| 2 |", "| 1 |"],
    ["| 1 |", "| 1.0 |"], ["| 0 |", "| -0 |"], ["| 0 |", "|  |"], ["| 0 |", "| NaN |"],
    ["| 0 |", "| 1 |"], ["| 0.3 |", "| 0.31 |"], ["| 2 | 0.1", "| 2 | 0.2"],
    ["| 0.2 |", "| 2e-1 |"], ["| 0.2 |", "| 0.2001 |"], ["| 0.2 |", "| -0.2 |"],
    ["开门", "开|门"], ["推进 |", ""], ["第一段 |", "第一段 \\|"],
  ])("拒绝损坏的列或时间 %s → %s", (before, after) => {
    expect(() => parseShotTable(markdown.replace(before, after))).toThrow(/[\u4e00-\u9fff]/);
  });

  it("不跳过坏行、解释或第二张表", () => {
    for (const text of [`${markdown}\n漏行`, `说明\n${markdown}`, `${markdown}\n${markdown}`, `\`\`\`md\n${markdown}`]) {
      expect(() => parseShotTable(text)).toThrow();
    }
  });
});

describe("出片时间", () => {
  it("从零按整数毫秒累加，包含时长与镜数边界", () => {
    expect(timeShotTable(table)[1]).toEqual({ ...table.rows[1], sequence: 2, start: 0.1, end: 0.3 });
    const full = { shared: "", rows: [...Array(99).fill({ ...row, duration: 1.001 }), { ...row, duration: 120 }] };
    expect(timeShotTable(full)[99]).toMatchObject({ sequence: 100, start: 99.099, end: 219.099 });
    expect(parseShotTable(formatShotTable(full))).toEqual(full);
  });
  it.each([NaN, Infinity, -1, 0, 0.099, 0.1001, 120.001])("拒绝时长 %s", duration => {
    expect(() => timeShotTable({ shared: "", rows: [{ ...row, duration }] })).toThrow(/时长/);
  });
  it("拒绝空表、超限和空白描述", () => {
    for (const rows of [[], Array(101).fill(row), [{ ...row, description: " \n" }]]) {
      expect(() => timeShotTable({ shared: "", rows })).toThrow();
    }
  });
});

it("仅分镜任务复用分镜表指令，不改模型预算和用户素材", () => {
  const variables = { modelId: "MiniMax-M3", prompt: "旧文本" };
  const request = buildTextRequest({ ...variables, capabilityId: "storyboard.plan" });
  expect(request).toMatchObject({ max_completion_tokens: 8192, messages: [
    { role: "system", content: expect.stringContaining(SHOT_TABLE_INSTRUCTION) },
    { role: "user", content: expect.stringContaining(variables.prompt) },
  ] });
  expect(JSON.stringify(buildTextRequest({ ...variables, capabilityId: "script.write" }))).not.toContain("共同设定");
});

it('never silently drops the fifth image when generating a storyboard',()=>{
  const reference=Array.from({length:5},(_,n)=>({kind:'image',uri:'https://cdn.example/'+n+'.png'}));
  expect(()=>buildTextRequest({capabilityId:'storyboard.plan',modelId:'vision',prompt:'镜头',inputs:{reference}})).toThrow(/4 张参考图/);
});
