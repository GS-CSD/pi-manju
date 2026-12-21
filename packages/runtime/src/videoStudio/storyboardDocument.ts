import {parseShotTable, timeShotTable, type ShotTable} from './shotTable';
import {parseTimedPrompt} from './timedPrompt';

// Extract a single authored table from a larger document without relaxing the
// strict parser for generated model output. Keep the source node intact.
export function parseStoryboardDocument(source: string): ShotTable | undefined {
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/).map(line => line.trim());
  const headers = lines.flatMap((line, index) =>
    /^\|\s*(?:编号\s*\|\s*时长|镜号\s*\|\s*起始秒|(?:时间|时段|时间段|时间轴)\s*\|\s*(?:画面(?:描述)?|镜头描述)\s*\|\s*(?:运镜|镜头运动))\s*\|/.test(line) ? [index] : []);
  if (!headers.length) return parseShotTable(source) ?? parseTimedPrompt(source);
  if (headers.length > 1) throw Error('文档中有多张分镜表，请每次导入一张，避免遗漏或混合不同时间轴。');
  const start = headers[0];
  let end = start + 1;
  while (end < lines.length && lines[end].startsWith('|')) end++;
  const body = lines.slice(start, end).join('\n');
  const setting = lines.slice(0, start).find(line => /^共同设定[:：]/.test(line));
  const table = parseShotTable(setting ? setting + '\n' + body : body) ?? parseTimedPrompt(body);
  if (!table) throw Error('分镜表的表头无法识别，请核对列名。');
  if (!table.shared && setting) table.shared = setting.slice(5).trim();
  timeShotTable(table);
  return table;
}
