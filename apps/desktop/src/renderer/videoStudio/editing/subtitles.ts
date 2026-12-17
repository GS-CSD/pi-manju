import type { ProjectOperation, VideoProject } from "@jarvis/runtime/videoStudio/browser";

export type SubtitleCue = { start: number; end: number; text: string };
export const SUBTITLE_BYTE_LIMIT = 2 * 1024 * 1024;

function timestamp(value: string, vtt: boolean): number {
  const match = (vtt ? /^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{3})$/ : /^(\d{2,}):(\d{2}):(\d{2}),(\d{3})$/).exec(value);
  if (!match || Number(match[2]) > 59 || Number(match[3]) > 59) throw new Error(`无效的字幕时间：${value.slice(0, 40)}`);
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

function plainText(value: string): string {
  if (/<[^>]+>/.test(value)) throw new Error("暂不支持字幕标签、逐字时间戳或富文本，请先转换为纯文本字幕。");
  return value.replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, entity: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[entity]!);
}

export function validateSubtitleCues(cues: SubtitleCue[]): void {
  if (!cues.length || cues.length > 2000) throw new Error("字幕文件需要包含 1–2000 条字幕。");
  for (let index = 0; index < cues.length; index++) {
    const cue = cues[index];
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.end <= cue.start || cue.end > 86400) throw new Error(`第 ${index + 1} 条字幕时间无效，支持 24 小时以内的字幕。`);
    if (!cue.text.trim() || cue.text.length > 10000 || /\u0000/.test(cue.text)) throw new Error(`第 ${index + 1} 条字幕文字为空或超过限制。`);
    if (index && cue.start < cues[index - 1].end - 1e-8) throw new Error("当前字幕工具不支持乱序或重叠字幕，请先按时间排序并消除重叠。");
  }
}

export function parseSubtitles(source: string): SubtitleCue[] {
  if (new TextEncoder().encode(source).length > SUBTITLE_BYTE_LIMIT) throw new Error("字幕文件超过 2 MB。");
  const blocks = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim().split(/\n[\t ]*\n+/);
  const vtt = /^WEBVTT(?:[\t ]|$)/.test(blocks[0] ?? "");
  if (vtt) {
    const header = blocks.shift()!;
    if (header.includes("\n") || header.includes("-->")) throw new Error("WEBVTT 文件头后需要空行。");
  }
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    if (vtt && /^NOTE(?:[\t \n]|$)/.test(block)) continue;
    if (vtt && /^(STYLE|REGION)(?:[\t \n]|$)/.test(block)) throw new Error("暂不支持 WebVTT 样式和区域，请先转换为纯文本字幕。");
    const lines = block.split("\n");
    if (!lines[0].includes("-->")) {
      if (!vtt && !/^\d+$/.test(lines[0].trim())) throw new Error("SRT 字幕序号或时间行无效。");
      lines.shift();
    }
    const timing = /^(\S+)[\t ]+-->[\t ]+(\S+)[\t ]*$/.exec(lines.shift() ?? "");
    if (!timing) throw new Error("字幕时间行无效，暂不支持定位等 WebVTT cue 设置。");
    cues.push({ start: timestamp(timing[1], vtt), end: timestamp(timing[2], vtt), text: plainText(lines.join("\n").trim()) });
  }
  validateSubtitleCues(cues);
  return cues;
}

function formatTime(seconds: number, format: "srt" | "vtt"): string {
  const ms = Math.round(seconds * 1000);
  return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}${format === "srt" ? "," : "."}${String(ms % 1000).padStart(3, "0")}`;
}

export function serializeSubtitles(cues: SubtitleCue[], format: "srt" | "vtt"): string {
  validateSubtitleCues(cues);
  const text = cues.map((cue, index) => {
    if (Math.round(cue.end * 1000) <= Math.round(cue.start * 1000)) throw new Error("字幕片段短于毫秒精度，无法导出。");
    const escaped = cue.text.trim().replace(/\r\n?/g, "\n").replace(/\n[\t ]*\n+/g, "\n").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `${index + 1}\n${formatTime(cue.start, format)} --> ${formatTime(cue.end, format)}\n${escaped}`;
  }).join("\n\n");
  return `${format === "vtt" ? "WEBVTT\n\n" : ""}${text}\n`;
}

export function subtitleTrackCues(project: VideoProject, trackId: string): SubtitleCue[] {
  if (!project.timeline.tracks.some(track => track.id === trackId && track.kind === "caption")) throw new Error("请选择字幕轨道。");
  const cues = project.timeline.clips.filter(clip => clip.trackId === trackId).sort((a, b) => a.startSeconds - b.startSeconds).map(clip => {
    if (!clip.captionText?.trim()) throw new Error("轨道存在没有字幕文字的片段，请先补齐内容。");
    return { start: clip.startSeconds, end: clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds, text: clip.captionText };
  });
  validateSubtitleCues(cues); return cues;
}

export function importSubtitleOperations(project: VideoProject, cues: SubtitleCue[], name: string, assetId: string, trackId: string, newTrackId: string): ProjectOperation[] {
  validateSubtitleCues(cues);
  const track = trackId ? project.timeline.tracks.find(item => item.id === trackId && item.kind === "caption") : undefined;
  if (trackId && !track) throw new Error("目标字幕轨道已变化。");
  if (track?.locked) throw new Error("字幕轨道已锁定，请先解锁后导入。");
  const destination = track?.id ?? newTrackId;
  return [
    { type: "upsertAsset", asset: { id: assetId, kind: "caption", name, uri: `blob:subtitle-${assetId}`, mimeType: "text/vtt", createdAt: new Date().toISOString(), provenance: { source: "upload", parentAssetIds: [] } } },
    ...(!track ? [{ type: "addTrack" as const, track: { id: destination, kind: "caption" as const, title: name.slice(0, 80) || "字幕", exclusive: true } }] : []),
    ...cues.map((cue, index) => {
      let duration = cue.end - cue.start;
      // Do not turn an adjacent millisecond cue into an overlap through binary rounding.
      if (cue.start + duration > cue.end) duration -= Number.EPSILON * Math.max(1, cue.end);
      return { type: "addClip" as const, clip: { id: `${assetId}_cue_${index}`, assetId, trackId: destination, startSeconds: cue.start, sourceInSeconds: 0, sourceOutSeconds: duration, captionText: cue.text } };
    })
  ];
}
