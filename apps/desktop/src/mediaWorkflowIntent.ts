import { wanVideoTaskHintFromText, type WanVideoTask } from "./wanVideoWorkflow";

const VIDEO_WORKFLOW_RE =
  /(?:video|movie|film|clip|short|reel|media)\b.{0,80}\b(?:workflow|pipeline|plan|generate|create)|(?:workflow|pipeline)\b.{0,80}\b(?:video|movie|film|clip|short|reel|media)|(?:视频|短片|影片|媒体).{0,40}(?:工作流|流程|生成|创作|编排)|(?:工作流|流程).{0,40}(?:视频|短片|影片|媒体)|(?:生成|创建|设计|编排).{0,20}(?:工作流|流程)/i;

export type MediaWorkflowRequirement = {
  prompt: string;
  durationSeconds: number;
  aspectRatio: "16:9" | "9:16" | "1:1";
  style?: string;
  maxAttempts: number;
  budgetCents: number;
  wanTaskHint: WanVideoTask;
};

export function isMediaWorkflowRequest(value: string): boolean {
  return VIDEO_WORKFLOW_RE.test(value.trim());
}

function durationSecondsFromText(value: string): number {
  const match =
    /\b(\d{1,3})\s*(?:s|sec|second|seconds)\b/i.exec(value) ?? /(\d{1,3})\s*(?:秒|秒钟)/u.exec(value);
  if (!match) {
    return 6;
  }

  const duration = Number(match[1]);
  return Number.isFinite(duration) && duration > 0 ? Math.floor(duration) : 6;
}

function aspectRatioFromText(value: string): MediaWorkflowRequirement["aspectRatio"] {
  if (/(?:9\s*:\s*16|竖屏|垂直|vertical|shorts|reels|抖音|快手|小红书)/i.test(value)) {
    return "9:16";
  }

  if (/(?:1\s*:\s*1|square|方形)/i.test(value)) {
    return "1:1";
  }

  return "16:9";
}

export function mediaWorkflowGoalFromText(value: string): MediaWorkflowRequirement | null {
  const prompt = value.trim();
  if (!prompt || !isMediaWorkflowRequest(prompt)) {
    return null;
  }

  return {
    prompt,
    durationSeconds: durationSecondsFromText(prompt),
    aspectRatio: aspectRatioFromText(prompt),
    maxAttempts: 2,
    budgetCents: 200,
    wanTaskHint: wanVideoTaskHintFromText(prompt)
  };
}
