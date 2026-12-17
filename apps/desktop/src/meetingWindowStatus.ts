import type { MeetingPlatform } from "@jarvis/runtime/meetingAgent";
import type { TerminalCommandRequest, TerminalCommandResult } from "./terminalRunner";

export type MeetingWindowRuntimeStatus = "not_found" | "in_meeting" | "waiting_room" | "rejected" | "failed";

export type MeetingWindowSignal =
  | "platform_window"
  | "meeting_title"
  | "waiting_room"
  | "rejected"
  | "muted"
  | "meeting_id"
  | "join_url";

export type MeetingWindowInfo = {
  id: string;
  title: string;
  processName: string;
  matched: boolean;
};

export type MeetingWindowStatusInput = {
  platform: MeetingPlatform;
  meetingId?: string;
  joinUrl?: string;
};

export type MeetingWindowStatusResult = {
  ok: boolean;
  status: MeetingWindowRuntimeStatus;
  platform: MeetingPlatform;
  windows: MeetingWindowInfo[];
  signals: MeetingWindowSignal[];
  muted: boolean;
  message: string;
  activeWindow?: MeetingWindowInfo;
  error?: string;
  rawOutput?: string;
};

export type MeetingWindowStatusCommandRunner = (request: TerminalCommandRequest) => Promise<TerminalCommandResult>;

type RawWindowInfo = {
  Id?: unknown;
  id?: unknown;
  ProcessName?: unknown;
  processName?: unknown;
  MainWindowTitle?: unknown;
  mainWindowTitle?: unknown;
};

function normalizeText(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function normalizeComparable(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, " ").trim();
}

function parseRawWindows(rawOutput: string): RawWindowInfo[] {
  const parsed = JSON.parse(rawOutput.trim() || "[]") as unknown;
  if (Array.isArray(parsed)) {
    return parsed.filter(item => item && typeof item === "object") as RawWindowInfo[];
  }
  if (parsed && typeof parsed === "object") {
    return [parsed as RawWindowInfo];
  }
  return [];
}

function platformKeywords(platform: MeetingPlatform): string[] {
  if (platform === "feishu_meeting") {
    return ["feishu", "lark", "飞书", "飞书会议", "vc"];
  }
  if (platform === "tencent_meeting") {
    return ["tencent", "voov", "腾讯会议", "wemeet"];
  }
  return ["meeting", "会议"];
}

function titleHasAny(source: string, keywords: string[]): boolean {
  const comparable = normalizeComparable(source);
  return keywords.some(keyword => comparable.includes(normalizeComparable(keyword)));
}

function signalFromWindow(window: MeetingWindowInfo, input: MeetingWindowStatusInput): MeetingWindowSignal[] {
  const source = `${window.title} ${window.processName}`;
  const signals = new Set<MeetingWindowSignal>();
  if (titleHasAny(source, platformKeywords(input.platform))) {
    signals.add("platform_window");
  }
  if (titleHasAny(source, ["meeting", "会议", "room", "vc"])) {
    signals.add("meeting_title");
  }
  if (input.meetingId && titleHasAny(source, [input.meetingId])) {
    signals.add("meeting_id");
  }
  if (input.joinUrl && titleHasAny(source, [input.joinUrl])) {
    signals.add("join_url");
  }
  if (titleHasAny(source, ["waiting room", "waiting", "lobby", "等候室", "等待", "等候"])) {
    signals.add("waiting_room");
  }
  if (titleHasAny(source, ["rejected", "denied", "declined", "refused", "host rejected", "被拒", "拒绝", "未允许"])) {
    signals.add("rejected");
  }
  if (titleHasAny(source, ["muted", "mute", "mic off", "microphone off", "静音", "已静音"])) {
    signals.add("muted");
  }
  return Array.from(signals);
}

function createWindowFromRaw(raw: RawWindowInfo, input: MeetingWindowStatusInput): MeetingWindowInfo | null {
  const title = normalizeText(raw.MainWindowTitle ?? raw.mainWindowTitle);
  const processName = normalizeText(raw.ProcessName ?? raw.processName);
  if (!title && !processName) {
    return null;
  }

  const id = normalizeText(raw.Id ?? raw.id) || `${processName}_${title}`;
  const provisionalWindow: MeetingWindowInfo = {
    id,
    title,
    processName,
    matched: false
  };
  const signals = signalFromWindow(provisionalWindow, input);
  return {
    ...provisionalWindow,
    matched: signals.includes("platform_window") || signals.includes("meeting_id") || signals.includes("join_url")
  };
}

function classifyStatus(signals: MeetingWindowSignal[], activeWindow?: MeetingWindowInfo): MeetingWindowRuntimeStatus {
  if (!activeWindow) {
    return "not_found";
  }
  if (signals.includes("rejected")) {
    return "rejected";
  }
  if (signals.includes("waiting_room")) {
    return "waiting_room";
  }
  return "in_meeting";
}

function messageForStatus(status: MeetingWindowRuntimeStatus): string {
  if (status === "in_meeting") {
    return "Meeting window detected.";
  }
  if (status === "waiting_room") {
    return "Meeting client appears to be in the waiting room.";
  }
  if (status === "rejected") {
    return "Meeting client appears to have been rejected or denied by the host.";
  }
  if (status === "failed") {
    return "Meeting window scan failed.";
  }
  return "No matching meeting window was found.";
}

export function createMeetingWindowStatusScanCommand(): string {
  return [
    "$windows = Get-Process |",
    "Where-Object { $_.MainWindowTitle } |",
    "Select-Object Id, ProcessName, MainWindowTitle;",
    "$windows | ConvertTo-Json -Depth 3 -Compress"
  ].join(" ");
}

export async function scanMeetingWindowStatusWithRunner(
  input: MeetingWindowStatusInput,
  runTerminalCommand: MeetingWindowStatusCommandRunner
): Promise<MeetingWindowStatusResult> {
  const result = await runTerminalCommand({
    command: createMeetingWindowStatusScanCommand()
  });

  if (!result.ok) {
    return {
      ok: false,
      status: "failed",
      platform: input.platform,
      windows: [],
      signals: [],
      muted: false,
      message: messageForStatus("failed"),
      error: result.stderr || result.error || "Unknown window scan error.",
      rawOutput: result.stdout
    };
  }

  try {
    const windows = parseRawWindows(result.stdout)
      .map(raw => createWindowFromRaw(raw, input))
      .filter((window): window is MeetingWindowInfo => Boolean(window));
    const activeWindow = windows.find(window => window.matched);
    const signals = activeWindow ? signalFromWindow(activeWindow, input) : [];
    const status = classifyStatus(signals, activeWindow);

    return {
      ok: status === "in_meeting",
      status,
      platform: input.platform,
      windows,
      signals,
      muted: signals.includes("muted"),
      message: messageForStatus(status),
      ...(activeWindow ? { activeWindow } : {}),
      rawOutput: result.stdout
    };
  } catch (error) {
    return {
      ok: false,
      status: "failed",
      platform: input.platform,
      windows: [],
      signals: [],
      muted: false,
      message: "Meeting window scan returned invalid JSON.",
      error: error instanceof Error ? error.message : String(error),
      rawOutput: result.stdout
    };
  }
}
