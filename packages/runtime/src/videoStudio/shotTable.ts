export {separateCamera} from './cameraCues';
export type ShotTableRow = {
  duration: number; framing?: string; motion: string; action?: string; description: string; analysis?: string;
  /** Original evidence from older storyboards, never a media prompt. */
  source: string;
};
export type ShotTable = { shared: string; rows: ShotTableRow[] };

const columns = ['编号', '时长', '景别', '运镜', '画面', '镜头分析'];
const actionColumns = [...columns.slice(0,5),'动作与对白','镜头分析'];
const legacyColumns = ['镜号', '起始秒', '结束秒', '时长秒', '画面描述', '动作与运镜', '原文依据'];
const header = `| ${columns.join(' | ')} |`;
const divider = `| ${columns.map(() => '---').join(' | ')} |`;
export const SHOT_TABLE_INSTRUCTION = `一次输出完整的 Markdown 分镜表，不加解释或围栏。可在表前用一行“共同设定：...”写统一设定，各镜不重复。使用以下六列，有后续动作或对白时在“画面”和“镜头分析”之间增设“动作与对白”一列：
${header}
${divider}
每镜一行，共 1–100 镜，编号从 1 连续递增。时长用秒数，最多三位小数，每镜 0.1–120 秒，通常 2–5 秒；按动作和情绪变化切镜，若指定总时长则各镜之和必须相符。不另列起止时间。景别写远景、全景、中景、近景或特写等；运镜只写摄影机移动方式、方向和速度，静止写固定机位。画面只写首帧主体姿态、环境、构图与光线，禁止写运镜。后续动作与原对白单独填写。镜头分析简述该景别与运镜的叙事作用、情绪和前后衔接，标明原文依据，不编造。六个基本字段均须填写。单元格内换行写 \\n，竖线写 \\|。`;

function encode(text: string): string {
  return text.replace(/[\\|]/g, '\\$&').replace(/\r/g, '\\r').replace(/\n/g, '\\n')
    .replace(/^\s|\s$/gu, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function decode(text: string): string {
  return text.trim().replace(/\\([\\|nr]|u[\da-f]{4})/g, (_, code: string) => {
    if (code.length === 5) return String.fromCharCode(parseInt(code.slice(1), 16));
    return code === 'n' ? '\n' : code === 'r' ? '\r' : code;
  });
}

function cells(line: string, count: number): string[] {
  const result: string[] = [];
  let start = 1;
  for (let i = 1; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '|') {
      result.push(line.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (!line.startsWith('|') || start !== line.length || result.length !== count) {
    throw new Error(`分镜表每行必须以竖线开头和结尾，且恰好 ${count} 列。请转义内容中的竖线。`);
  }
  return result;
}

function durationMs(duration: number, sequence: number): number {
  const ms = Math.round(duration * 1000);
  if (ms < 100 || ms > 120000 || ms / 1000 !== duration) {
    throw new Error(`第 ${sequence} 镜时长须为 0.1–120 秒，最多三位小数。`);
  }
  return ms;
}

function timedRows(table: ShotTable) {
  let elapsed = 0;
  return table.rows.map((row, index) => {
    const sequence = index + 1;
    const start = elapsed / 1000;
    elapsed += durationMs(row.duration, sequence);
    return { ...row, sequence, start, end: elapsed / 1000 };
  });
}

export function timeShotTable(table: ShotTable, singleImage?: number): Array<ShotTableRow & { start: number; end: number; sequence: number }> {
  if (table.rows.length < 1 || table.rows.length > 100) throw new Error('分镜表须有 1–100 镜。');
  if (singleImage !== undefined && (!Number.isInteger(singleImage) || !table.rows[singleImage-1])) throw Error('请指定有效的分镜编号。');
  for (const [index, row] of table.rows.entries()) {
    // A standalone still can be reviewed while the other visual descriptions are still drafts.
    if (singleImage !== undefined && index+1 !== singleImage) continue;
    if (!row?.description?.trim()) throw new Error(`第 ${index + 1} 镜缺少画面描述。`);
  }
  return timedRows(table);
}

// Preserve the old source separately when rewriting a seven-column project in the new format.
const evidence = '<br>原文依据：';
export function formatShotTable(table: ShotTable): string {
  const lines = table.shared ? [`共同设定：${encode(table.shared)}`, ''] : [];
  const action=table.rows.some(row=>row.action);
  if(action)lines.push('| '+actionColumns.join(' | ')+' |','| '+actionColumns.map(()=>'---').join(' | ')+' |');
  else lines.push(header, divider);
  for (const row of timedRows(table)) {
    const analysis = encode(row.analysis ?? '').replaceAll(evidence, '\\u003cbr>原文依据：') + (row.source ? evidence + encode(row.source) : '');
    lines.push(`| ${row.sequence} | ${row.duration} | ${encode(row.framing ?? '')} | ${encode(row.motion)} | ${encode(row.description)} |${action?' '+encode(row.action??'')+' |':''} ${analysis} |`);
  }
  return lines.join('\n');
}

export function parseShotTable(text: string): ShotTable | undefined {
  const lines = text.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const layout = [actionColumns, columns, legacyColumns].find(names => lines.some(line => {
    if (!line.startsWith('|') && !line.startsWith(names[0])) return false;
    const labels = new Set(line.split('|').map(label => label.trim()));
    if(names===actionColumns && !(labels.has('动作与对白') && labels.has('编号')))return false;
    return names.filter(column => labels.has(column)).length >= 4;
  }));
  if (!layout) return undefined;
  const legacy = layout === legacyColumns;
  const fence = lines[0].match(/^(```|~~~)\s*(?:markdown|md)?$/i);
  if (fence) {
    lines.shift();
    if (lines.pop() !== fence[1]) throw new Error('分镜表的 Markdown 围栏不匹配。');
  }
  const setting = lines[0]?.match(/^共同设定[:：](.*)$/);
  if (setting) lines.shift();
  const read = (line = '') => cells(line,layout.length);
  if (read(lines.shift()).some((cell, index) => cell !== layout[index])) throw new Error(`分镜表表头应为：| ${layout.join(' | ')} |`);
  if (!read(lines.shift()).every(cell => /^:?-{3,}:?$/.test(cell))) throw new Error('分镜表缺少有效的分隔行。');

  let elapsed = 0;
  const rows = lines.map((line, index) => {
    const values = read(line);
    const sequence = index + 1;
    if (!/^\d+$/.test(values[0]) || Number(values[0]) !== sequence) throw new Error(`分镜表编号不连续，应为第 ${sequence} 镜。`);
    const times = legacy ? values.slice(1,4) : [values[1].replace(/\s*(秒|s)$/i, '')];
    if (!times.every(value => /^\d+(?:\.\d{1,3})?$/.test(value))) throw new Error(`第 ${sequence} 镜时间须为非负数字，最多三位小数。`);
    const duration = Number(times.at(-1));
    const next = elapsed + durationMs(duration, sequence);
    if (legacy && (Number(times[0]) !== elapsed / 1000 || Number(times[1]) !== next / 1000)) {
      throw new Error(`第 ${sequence} 镜时间不连续或与时长不符。`);
    }
    elapsed = next;
    if (legacy) return { duration, description:decode(values[4]), motion:decode(values[5]), source:decode(values[6]) };
    const framing = decode(values[2]);
    const action=layout===actionColumns?decode(values[5]):'';
    const [note,...refs] = values.at(-1)!.split(evidence);
    const analysis = decode(note);
    return { duration, ...(framing && {framing}), motion:decode(values[3]), description:decode(values[4]),
      ...(action && {action}), ...(analysis && {analysis}), source:decode(refs.join(evidence)) };
  });
  return { shared: decode(setting?.[1] ?? ''), rows };
}
