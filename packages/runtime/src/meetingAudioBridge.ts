export type MeetingAudioDeviceKind = "input" | "output";
export type MeetingAudioBridgeMode = "official_sdk" | "virtual_member";
export type MeetingAudioBridgeStatus = "running" | "failed" | "stopped";
export type MeetingAudioPipelineStage =
  | "capture"
  | "vad"
  | "asr"
  | "speaker"
  | "translation"
  | "agent"
  | "tts"
  | "playback";
export type MeetingAudioBridgeEventKind = "started" | "stage" | "failed" | "stopped";

export type MeetingAudioDevice = {
  id: string;
  label: string;
  kind: MeetingAudioDeviceKind;
  virtual: boolean;
};

export type MeetingAudioBridgeSession = {
  id: string;
  meetingSessionId: string;
  mode: MeetingAudioBridgeMode;
  inputDeviceId: string;
  outputDeviceId: string;
  asrProvider: string;
  ttsProvider: string;
  status: MeetingAudioBridgeStatus;
  activeStage: MeetingAudioPipelineStage;
  startedAtMs: number;
  updatedAtMs: number;
  stoppedAtMs?: number;
  error?: string;
};

export type MeetingAudioBridgeStartInput = {
  meetingSessionId: string;
  mode: MeetingAudioBridgeMode;
  inputDeviceId: string;
  outputDeviceId: string;
  asrProvider: string;
  ttsProvider: string;
};

export type MeetingAudioBridgeEvent = {
  id: string;
  bridgeId: string;
  timestampMs: number;
  kind: MeetingAudioBridgeEventKind;
  stage?: MeetingAudioPipelineStage;
  message?: string;
};

export type MeetingAudioBridgeSnapshot = {
  devices: MeetingAudioDevice[];
  bridges: MeetingAudioBridgeSession[];
  events: MeetingAudioBridgeEvent[];
};

export type MeetingAudioBridgeController = {
  registerDevice(device: MeetingAudioDevice): MeetingAudioDevice;
  devices(): MeetingAudioDevice[];
  startBridge(input: MeetingAudioBridgeStartInput): MeetingAudioBridgeSession;
  updateStage(bridgeId: string, stage: MeetingAudioPipelineStage, message?: string): MeetingAudioBridgeSession | undefined;
  failBridge(bridgeId: string, error: string): MeetingAudioBridgeSession | undefined;
  stopBridge(bridgeId: string, reason?: string): MeetingAudioBridgeSession | undefined;
  getBridge(bridgeId: string): MeetingAudioBridgeSession | undefined;
  snapshot(): MeetingAudioBridgeSnapshot;
};

export type MeetingAudioBridgeControllerOptions = {
  snapshot?: Partial<MeetingAudioBridgeSnapshot>;
  nowMs?: () => number;
  id?: (prefix: "meeting_audio_bridge" | "meeting_audio_event") => string;
  maxEvents?: number;
};

const DEFAULT_MAX_EVENTS = 200;

function defaultId(prefix: "meeting_audio_bridge" | "meeting_audio_event"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cloneDevice(device: MeetingAudioDevice): MeetingAudioDevice {
  return { ...device };
}

function cloneBridge(bridge: MeetingAudioBridgeSession): MeetingAudioBridgeSession {
  return { ...bridge };
}

function cloneEvent(event: MeetingAudioBridgeEvent): MeetingAudioBridgeEvent {
  return { ...event };
}

function assertDevice(
  devices: Map<string, MeetingAudioDevice>,
  deviceId: string,
  kind: MeetingAudioDeviceKind
): MeetingAudioDevice {
  const device = devices.get(deviceId);
  if (!device) {
    throw new Error(`Audio ${kind} device ${deviceId} is not registered.`);
  }
  if (device.kind !== kind) {
    throw new Error(`Audio device ${deviceId} is registered as ${device.kind}, not ${kind}.`);
  }
  return device;
}

export function createMeetingAudioBridgeController(
  options: MeetingAudioBridgeControllerOptions = {}
): MeetingAudioBridgeController {
  const nowMs = options.nowMs ?? Date.now;
  const id = options.id ?? defaultId;
  const maxEvents = Math.max(1, Math.floor(options.maxEvents ?? DEFAULT_MAX_EVENTS));
  const devices = new Map<string, MeetingAudioDevice>();
  const bridges = new Map<string, MeetingAudioBridgeSession>();
  const events: MeetingAudioBridgeEvent[] = [];

  for (const device of options.snapshot?.devices ?? []) {
    devices.set(device.id, cloneDevice(device));
  }
  for (const bridge of options.snapshot?.bridges ?? []) {
    bridges.set(bridge.id, cloneBridge(bridge));
  }
  for (const event of options.snapshot?.events ?? []) {
    events.push(cloneEvent(event));
  }

  function recordEvent(
    bridgeId: string,
    kind: MeetingAudioBridgeEventKind,
    stage?: MeetingAudioPipelineStage,
    message?: string
  ): void {
    events.unshift({
      id: id("meeting_audio_event"),
      bridgeId,
      timestampMs: nowMs(),
      kind,
      ...(stage ? { stage } : {}),
      ...(message ? { message } : {})
    });

    if (events.length > maxEvents) {
      events.splice(maxEvents);
    }
  }

  return {
    registerDevice(device) {
      const normalized: MeetingAudioDevice = {
        id: device.id.trim(),
        label: device.label.trim() || device.id.trim(),
        kind: device.kind,
        virtual: Boolean(device.virtual)
      };
      devices.set(normalized.id, normalized);
      return cloneDevice(normalized);
    },

    devices() {
      return Array.from(devices.values()).map(cloneDevice);
    },

    startBridge(input) {
      assertDevice(devices, input.inputDeviceId, "input");
      assertDevice(devices, input.outputDeviceId, "output");

      const startedAtMs = nowMs();
      const bridge: MeetingAudioBridgeSession = {
        id: id("meeting_audio_bridge"),
        meetingSessionId: input.meetingSessionId,
        mode: input.mode,
        inputDeviceId: input.inputDeviceId,
        outputDeviceId: input.outputDeviceId,
        asrProvider: input.asrProvider,
        ttsProvider: input.ttsProvider,
        status: "running",
        activeStage: "capture",
        startedAtMs,
        updatedAtMs: startedAtMs
      };
      bridges.set(bridge.id, bridge);
      recordEvent(bridge.id, "started", "capture", "Audio bridge started.");
      return cloneBridge(bridge);
    },

    updateStage(bridgeId, stage, message) {
      const bridge = bridges.get(bridgeId);
      if (!bridge || bridge.status !== "running") {
        return undefined;
      }

      bridge.activeStage = stage;
      bridge.updatedAtMs = nowMs();
      bridges.set(bridge.id, bridge);
      recordEvent(bridge.id, "stage", stage, message);
      return cloneBridge(bridge);
    },

    failBridge(bridgeId, error) {
      const bridge = bridges.get(bridgeId);
      if (!bridge) {
        return undefined;
      }

      bridge.status = "failed";
      bridge.error = error;
      bridge.updatedAtMs = nowMs();
      bridges.set(bridge.id, bridge);
      recordEvent(bridge.id, "failed", bridge.activeStage, error);
      return cloneBridge(bridge);
    },

    stopBridge(bridgeId, reason) {
      const bridge = bridges.get(bridgeId);
      if (!bridge) {
        return undefined;
      }

      bridge.status = "stopped";
      bridge.stoppedAtMs = nowMs();
      bridge.updatedAtMs = bridge.stoppedAtMs;
      bridges.set(bridge.id, bridge);
      recordEvent(bridge.id, "stopped", bridge.activeStage, reason ?? "Audio bridge stopped.");
      return cloneBridge(bridge);
    },

    getBridge(bridgeId) {
      const bridge = bridges.get(bridgeId);
      return bridge ? cloneBridge(bridge) : undefined;
    },

    snapshot() {
      return {
        devices: Array.from(devices.values()).map(cloneDevice),
        bridges: Array.from(bridges.values()).map(cloneBridge),
        events: events.map(cloneEvent)
      };
    }
  };
}
