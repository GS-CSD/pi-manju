import { describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { importSubtitleOperations, parseSubtitles, serializeSubtitles, subtitleTrackCues } from "../videoStudio/editing/subtitles";

describe("plain text subtitle files", () => {
  const srt = "\uFEFF1\r\n00:00:00,100 --> 00:00:01,200\r\n你好 &amp; 世界\r\n第二行\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\n结束";
  const cues = [{ start: 0.1, end: 1.2, text: "你好 & 世界\n第二行" }, { start: 2, end: 3, text: "结束" }];
  it("reads UTF-8 SRT, BOM/CRLF and entities, then round trips both formats", () => {
    expect(parseSubtitles(srt)).toEqual(cues);
    expect(parseSubtitles(serializeSubtitles(cues, "vtt"))).toEqual(cues);
    expect(parseSubtitles(serializeSubtitles(cues, "srt"))).toEqual(cues);
  });
  it("reads WebVTT identifiers, minute timestamps, optional header and notes", () => {
    expect(parseSubtitles("WEBVTT Example\n\nNOTE ignored\ncomment\n\nidentifier\n00:00.100 --> 00:01.200\n你好 &amp; 世界\n第二行\n\n00:02.000 --> 00:03.000\n结束")).toEqual(cues);
  });
  it.each([
    "1\n00:60:00,000 --> 01:01:00,000\n坏时间",
    "1\n00:00:02,000 --> 00:00:01,000\n倒序",
    "1\n00:00:00,000 --> 00:00:01,000\n",
    "WEBVTT\n\nSTYLE\n::cue {color:red}\n\n00:00.000 --> 00:01.000\n文字",
    "WEBVTT\n\n00:00.000 --> 00:01.000 align:start\n文字",
    "1\n00:00:00,000 --> 00:00:01,000\n<img src=https://example.test/track>",
    "WEBVTT\n00:00.000 --> 00:01.000\n缺少空行",
    "1\n00:00:00,000 --> 00:00:02,000\nA\n\n2\n00:00:01,000 --> 00:00:03,000\nB"
  ])("rejects malformed or unsupported content without partial import: %s", value => { expect(() => parseSubtitles(value)).toThrow(); });
  it("rejects excessive sizes and cue counts, escapes exported text", () => {
    expect(() => parseSubtitles("a".repeat(2097153))).toThrow("2 MB");
    expect(() => serializeSubtitles(Array.from({ length: 2001 }, (_, i) => ({ start: i, end: i + 1, text: "A" })), "vtt")).toThrow("2000");
    expect(parseSubtitles(serializeSubtitles([{ start: 0, end: 1, text: "<script> & test" }], "srt"))[0].text).toBe("<script> & test");
    expect(() => serializeSubtitles([{ start: 0, end: .0001, text: "A" }], "srt")).toThrow("毫秒");
  });
  it("imports as validated caption assets/tracks/clips without a model request", () => {
    const project = createEmptyVideoProject({ id: "p", title: "P", prompt: "字幕测试", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r1" });
    const ops = importSubtitleOperations(project, cues, "字幕.srt", "a", "", "t");
    const next = applyProjectPatch(project, { baseRevision: "r1", operations: ops }, new Map(), { revisionId: "r2", now: project.createdAt }).project;
    expect(next.graph.nodes).toEqual([]); expect(next.timeline.tracks[0].kind).toBe("caption");
    expect(subtitleTrackCues(next, "t")).toEqual(cues);
    expect(project.timeline.clips).toEqual([]);
    expect(() => importSubtitleOperations(next, cues, "字幕.srt", "a2", "missing", "t2")).toThrow("变化");
    const overlapping = importSubtitleOperations(next, cues, "字幕.srt", "a2", "t", "t2");
    expect(() => applyProjectPatch(next, { baseRevision: "r2", operations: overlapping }, new Map(), { revisionId: "r3", now: project.createdAt })).toThrow("overlapping");
    const adjacent = [{ start: .001, end: .009, text: "A" }, { start: .009, end: .019, text: "B" }];
    const adjacentProject = applyProjectPatch(project, { baseRevision: "r1", operations: importSubtitleOperations(project, adjacent, "adjacent.srt", "adjacent", "", "adjacent_track") }, new Map(), { revisionId: "r2", now: project.createdAt }).project;
    expect(parseSubtitles(serializeSubtitles(subtitleTrackCues(adjacentProject, "adjacent_track"), "srt"))).toEqual(adjacent);
  });
});
