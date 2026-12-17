import type { TerminalCommandRequest, TerminalCommandResult } from "./terminalRunner";

export type SystemAudioDeviceKind = "input" | "output" | "unknown";

export type SystemAudioDevice = {
  id: string;
  label: string;
  kind: SystemAudioDeviceKind;
  virtual: boolean;
  matched: boolean;
  rawKind?: string;
  status?: string;
};

export type SystemAudioDeviceScanInput = {
  inputDeviceId: string;
  inputLabel?: string;
  outputDeviceId: string;
  outputLabel?: string;
};

export type SystemAudioDeviceScanResult = {
  ok: boolean;
  status: "detected" | "missing" | "failed";
  devices: SystemAudioDevice[];
  missing: Array<"input" | "output">;
  message: string;
  matchedInput?: SystemAudioDevice;
  matchedOutput?: SystemAudioDevice;
  error?: string;
  rawOutput?: string;
};

export type SystemAudioDeviceCommandRunner = (request: TerminalCommandRequest) => Promise<TerminalCommandResult>;

type RawWindowsAudioDevice = {
  Name?: unknown;
  name?: unknown;
  PNPClass?: unknown;
  pnpClass?: unknown;
  Status?: unknown;
  status?: unknown;
  DeviceID?: unknown;
  deviceId?: unknown;
};

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeComparable(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function includesComparable(source: string, target: string): boolean {
  const normalizedSource = normalizeComparable(source);
  const normalizedTarget = normalizeComparable(target);
  return Boolean(normalizedSource && normalizedTarget && normalizedSource.includes(normalizedTarget));
}

function slugFromLabel(label: string): string {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return slug || `audio_device_${Date.now()}`;
}

function inferKind(label: string, rawKind: string): SystemAudioDeviceKind {
  const source = normalizeComparable(`${label} ${rawKind}`);
  if (/\b(mic|microphone|input|capture|record)\b/.test(source)) {
    return "input";
  }
  if (/\b(speaker|output|render|headphone|headset|playback)\b/.test(source)) {
    return "output";
  }
  return "unknown";
}

function inferVirtual(label: string): boolean {
  return /\b(jarvis|virtual|vb audio|voicemeeter|cable)\b/i.test(label);
}

function parseRawDevices(rawOutput: string): RawWindowsAudioDevice[] {
  const parsed = JSON.parse(rawOutput.trim() || "[]") as unknown;
  if (Array.isArray(parsed)) {
    return parsed.filter(item => item && typeof item === "object") as RawWindowsAudioDevice[];
  }
  if (parsed && typeof parsed === "object") {
    return [parsed as RawWindowsAudioDevice];
  }
  return [];
}

function createDeviceFromRaw(raw: RawWindowsAudioDevice, input: SystemAudioDeviceScanInput): SystemAudioDevice | null {
  const label = normalizeText(raw.Name ?? raw.name);
  if (!label) {
    return null;
  }

  const rawKind = normalizeText(raw.PNPClass ?? raw.pnpClass);
  const status = normalizeText(raw.Status ?? raw.status);
  const deviceId = normalizeText(raw.DeviceID ?? raw.deviceId);
  const matchesInput = Boolean(input.inputLabel && includesComparable(label, input.inputLabel));
  const matchesOutput = Boolean(input.outputLabel && includesComparable(label, input.outputLabel));
  const kind = matchesInput ? "input" : matchesOutput ? "output" : inferKind(label, rawKind);

  return {
    id: matchesInput ? input.inputDeviceId : matchesOutput ? input.outputDeviceId : slugFromLabel(deviceId || label),
    label,
    kind,
    virtual: matchesInput || matchesOutput || inferVirtual(label),
    matched: matchesInput || matchesOutput,
    ...(rawKind ? { rawKind } : {}),
    ...(status ? { status } : {})
  };
}

export function createSystemAudioDeviceScanCommand(): string {
  return [
    "$devices = Get-CimInstance Win32_PnPEntity |",
    "Where-Object { $_.PNPClass -match 'Audio' -or $_.Name -match 'Audio|Microphone|Speaker|Virtual|VB-Audio|Cable|VoiceMeeter' } |",
    "Select-Object Name, PNPClass, Status, DeviceID;",
    "$devices | ConvertTo-Json -Depth 3 -Compress"
  ].join(" ");
}

export async function scanSystemAudioDevicesWithRunner(
  input: SystemAudioDeviceScanInput,
  runTerminalCommand: SystemAudioDeviceCommandRunner
): Promise<SystemAudioDeviceScanResult> {
  const result = await runTerminalCommand({
    command: createSystemAudioDeviceScanCommand()
  });

  if (!result.ok) {
    return {
      ok: false,
      status: "failed",
      devices: [],
      missing: ["input", "output"],
      message: "System audio scan failed.",
      error: result.stderr || result.error || "Unknown scan error.",
      rawOutput: result.stdout
    };
  }

  try {
    const devices = parseRawDevices(result.stdout)
      .map(raw => createDeviceFromRaw(raw, input))
      .filter((device): device is SystemAudioDevice => Boolean(device));
    const matchedInput = devices.find(device => device.kind === "input" && device.matched);
    const matchedOutput = devices.find(device => device.kind === "output" && device.matched);
    const missing: Array<"input" | "output"> = [
      ...(matchedInput ? [] : (["input"] as const)),
      ...(matchedOutput ? [] : (["output"] as const))
    ];

    if (missing.length > 0) {
      return {
        ok: false,
        status: "missing",
        devices,
        missing,
        message: `Missing system audio devices: ${missing.join(", ")}.`,
        ...(matchedInput ? { matchedInput } : {}),
        ...(matchedOutput ? { matchedOutput } : {}),
        rawOutput: result.stdout
      };
    }

    return {
      ok: true,
      status: "detected",
      devices,
      missing,
      message: "System virtual audio devices detected.",
      matchedInput,
      matchedOutput,
      rawOutput: result.stdout
    };
  } catch (error) {
    return {
      ok: false,
      status: "failed",
      devices: [],
      missing: ["input", "output"],
      message: "System audio scan returned invalid JSON.",
      error: error instanceof Error ? error.message : String(error),
      rawOutput: result.stdout
    };
  }
}
