import { describe, expect, it } from "vitest";
import { createMeetingAudioBridgeController } from "../meetingAudioBridge";

describe("meeting audio bridge controller", () => {
  it("registers virtual devices, starts a bridge, and records audio pipeline stages", () => {
    let now = 1780054800000;
    let nextId = 0;
    const controller = createMeetingAudioBridgeController({
      nowMs: () => now,
      id: prefix => `${prefix}_${++nextId}`
    });

    controller.registerDevice({
      id: "virtual_speaker",
      label: "VB-Cable Output",
      kind: "input",
      virtual: true
    });
    controller.registerDevice({
      id: "virtual_microphone",
      label: "VB-Cable Input",
      kind: "output",
      virtual: true
    });

    const bridge = controller.startBridge({
      meetingSessionId: "meeting_session_1",
      inputDeviceId: "virtual_speaker",
      outputDeviceId: "virtual_microphone",
      asrProvider: "whisper_streaming",
      ttsProvider: "chattts",
      mode: "virtual_member"
    });

    expect(bridge).toMatchObject({
      meetingSessionId: "meeting_session_1",
      status: "running",
      activeStage: "capture"
    });

    now += 100;
    controller.updateStage(bridge.id, "asr", "Streaming transcript chunks.");
    now += 100;
    controller.updateStage(bridge.id, "tts", "Speaking through virtual microphone.");

    expect(controller.snapshot().bridges[0]).toMatchObject({
      id: bridge.id,
      activeStage: "tts",
      status: "running"
    });
    expect(controller.snapshot().events.map(event => event.stage)).toEqual(
      expect.arrayContaining(["capture", "asr", "tts"])
    );
  });

  it("blocks bridge startup when selected devices are missing", () => {
    const controller = createMeetingAudioBridgeController({
      nowMs: () => 1780054800000,
      id: prefix => `${prefix}_missing`
    });

    expect(() =>
      controller.startBridge({
        meetingSessionId: "meeting_session_1",
        inputDeviceId: "missing_input",
        outputDeviceId: "missing_output",
        asrProvider: "browser_speech",
        ttsProvider: "chattts",
        mode: "virtual_member"
      })
    ).toThrow("Audio input device missing_input is not registered.");
  });

  it("restores devices, bridges, and events from a snapshot", () => {
    const controller = createMeetingAudioBridgeController({
      nowMs: () => 1780054800000,
      id: prefix => `${prefix}_restore`
    });
    controller.registerDevice({
      id: "sdk_audio_in",
      label: "Tencent SDK audio input",
      kind: "input",
      virtual: false
    });
    controller.registerDevice({
      id: "sdk_audio_out",
      label: "Tencent SDK audio output",
      kind: "output",
      virtual: false
    });
    const bridge = controller.startBridge({
      meetingSessionId: "meeting_session_2",
      inputDeviceId: "sdk_audio_in",
      outputDeviceId: "sdk_audio_out",
      asrProvider: "sdk_transcript",
      ttsProvider: "sdk_audio",
      mode: "official_sdk"
    });
    controller.failBridge(bridge.id, "ASR provider disconnected.");

    const restored = createMeetingAudioBridgeController({
      snapshot: controller.snapshot()
    });

    expect(restored.devices()).toHaveLength(2);
    expect(restored.getBridge(bridge.id)).toMatchObject({
      id: bridge.id,
      status: "failed",
      error: "ASR provider disconnected."
    });
    expect(restored.snapshot().events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "failed",
          message: "ASR provider disconnected."
        })
      ])
    );
  });
});
