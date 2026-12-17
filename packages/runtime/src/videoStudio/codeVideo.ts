import { z } from 'zod';
import type { StudioNode, StudioAsset } from './model';

const MAX_CODE_BYTES = 96 * 1024;

const FORBIDDEN_CODE_PATTERNS: RegExp[] = [
  /<script\s+[^>]*src\s*=/i,
  /(?:https?:|file:|data:text\/html)/i,
  /\b(?:(?:window|globalThis)\.)?(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|require)\s*\(/i,
  /\b(?:eval|Function)\s*\(/,
  /\b(?:document\.cookie|localStorage|sessionStorage|indexedDB)\b/i,
  /\b(?:window\.(?:parent|top|opener)|(?:parent|top)\.)/i,
  /<(?:iframe|object|embed|base|portal)\b/i,
  /<script\b[^>]*\bsrc\s*=/i,
  /<(?:script|img|link|video|audio|source|track)\b[^>]+(?:src|href|poster)\s*=\s*["']?(?:https?:|\/\/|file:|data:|javascript:|vbscript:)/i,
  /\burl\s*\(\s*["']?(?:https?:|\/\/|file:|data:(?!image\/|font\/))/i,
  /@import\s+/i,
  /\bon[a-z][a-z0-9:_-]*\s*=/i,
  /\b(?:import\s*\(|navigator\.sendBeacon|location\.(?:assign|replace)|document\.domain)\b/i
];

/**
 * Accept only a self-contained HTML canvas document for the code-video node.
 * The renderer runs the result in an opaque sandbox; this boundary still
 * rejects network access and browser storage before the document is mounted.
 */
export function parseCodeVideoHtml(value: string): string {
  if (typeof value !== "string") throw new Error("代码视频模型没有返回文本。");
  let html = value.trim();
  const fenced = /^```(?:html?|xml)?\s*([\s\S]*?)\s*```$/i.exec(html);
  if (fenced) html = fenced[1].trim();
  if (!html || new TextEncoder().encode(html).byteLength > MAX_CODE_BYTES) {
    throw new Error("代码视频 HTML 为空或超过 96 KB 上限。");
  }
  if (!/<(?:!doctype\s+html|html\b|canvas\b)/i.test(html)) {
    throw new Error("代码视频必须返回包含 canvas 的自包含 HTML 文档。");
  }
  if (!/<canvas\b/i.test(html)) throw new Error("代码视频 HTML 缺少 canvas 渲染目标。");
  const forbidden = FORBIDDEN_CODE_PATTERNS.find(pattern => pattern.test(html));
  if (forbidden) throw new Error("代码视频包含未允许的外部资源、网络或页面访问能力。");
  return html;
}

export const CODE_VIDEO_LIMITS = { maxCodeBytes: MAX_CODE_BYTES, maxReferenceImages: 1 } as const;

/** Authored code is source, never a claimed rendered asset. */
export const motionProgramSchema = z.object({
  version: z.literal(1), kind: z.literal('canvas-motion'),
  title: z.string().trim().min(1).max(100),
  durationSeconds: z.number().finite().min(1).max(8),
  html: z.string().min(1).max(MAX_CODE_BYTES).transform((html, context) => {
    try { return parseCodeVideoHtml(html); }
    catch { context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid self-contained canvas HTML' }); return z.NEVER; }
  })
}).strict();
export type MotionProgram = z.infer<typeof motionProgramSchema>;

export function codeVideoSource(node: StudioNode, assets: Record<string, StudioAsset>): string {
  if (node.params.motionProgram !== undefined) return motionProgramSchema.parse(node.params.motionProgram).html;
  return node.outputAssetIds.map(id => assets[id]).find(asset => asset?.kind === 'text' && asset.text)?.text ?? '';
}
