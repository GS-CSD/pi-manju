import { describe, expect, it, vi } from "vitest";
import { createMeetingAgentController } from "../meetingAgent";
import { createMeetingAudioBridgeController } from "../meetingAudioBridge";
import { createMeetingAudioPipeline } from "../meetingAudioPipeline";

function createActiveMeetingRuntime() {
  let now = 1780054800000;
  let nextId = 0;
  const meetingAgent = createMeetingAgentController({
    nowMs: () => now,
    id: prefix => `${prefix}_${++nextId}`,
    responseCooldownMs: 0
  });
  const audioBridge = createMeetingAudioBridgeController({
    nowMs: () => now,
    id: prefix => `${prefix}_${++nextId}`
  });
  const session = meetingAgent.createSession({
    platform: "tencent_meeting",
    mode: "virtual_member",
    meetingId: "room_1",
    status: "active",
    consent: {
      status: "granted",
      grantedBy: "host",
      grantedAtMs: now
    },
    windowStatus: {
      status: "in_meeting",
      scannedAtMs: now,
      activeWindowTitle: "Room 1 - Tencent Meeting",
      activeWindowProcess: "TencentMeeting",
      signals: ["platform_window", "meeting_title"],
      muted: false,
      candidateCount: 1
    },
    jarvisParticipantId: "jarvis_bot",
    jarvisDisplayName: "Jarvis AI Assistant",
    wakeWords: ["jarvis"],
    responseMode: "voice"
  });
  audioBridge.registerDevice({
    id: "virtual_speaker",
    label: "Virtual speaker monitor",
    kind: "input",
    virtual: true
  });
  audioBridge.registerDevice({
    id: "virtual_microphone",
    label: "Virtual microphone",
    kind: "output",
    virtual: true
  });
  const bridge = audioBridge.startBridge({
    meetingSessionId: session.id,
    mode: "virtual_member",
    inputDeviceId: "virtual_speaker",
    outputDeviceId: "virtual_microphone",
    asrProvider: "whisper",
    ttsProvider: "chattts"
  });

  return {
    get now() {
      return now;
    },
    set now(value: number) {
      now = value;
    },
    meetingAgent,
    audioBridge,
    session,
    bridge
  };
}

describe("meeting audio pipeline", () => {
  it("runs VAD, ASR, speaker identification, translation, agent decision, TTS, and playback", async () => {
    const runtime = createActiveMeetingRuntime();
    const playback = vi.fn().mockResolvedValue(undefined);
    const pipeline = createMeetingAudioPipeline({
      meetingAgent: runtime.meetingAgent,
      audioBridge: runtime.audioBridge,
      targetLanguage: "en",
      vad: {
        detect: vi.fn().mockResolvedValue({
          speech: true,
          confidence: 0.94
        })
      },
      asr: {
        transcribe: vi.fn().mockResolvedValue({
          text: "Jarvis，总结一下行动项",
          final: true,
          language: "zh",
          confidence: 0.91
        })
      },
      speaker: {
        identify: vi.fn().mockResolvedValue({
          speakerId: "host_1",
          speakerName: "Host",
          confidence: 0.88
        })
      },
      translator: {
        translate: vi.fn().mockResolvedValue({
          text: "Jarvis, summarize action items",
          sourceLanguage: "zh",
          targetLanguage: "en"
        })
      },
      responder: {
        respond: vi.fn().mockResolvedValue({
          text: "Action items are captured."
        })
      },
      tts: {
        synthesize: vi.fn().mockResolvedValue({
          audioDataUrl: "data:audio/mpeg;base64,YXVkaW8="
        })
      },
      playback: {
        play: playback
      }
    });

    const result = await pipeline.processFrame({
      bridgeId: runtime.bridge.id,
      sessionId: runtime.session.id,
      audio: new Uint8Array([1, 2, 3]),
      capturedAtMs: runtime.now
    });

    expect(result).toMatchObject({
      status: "responded",
      reason: "wake_word",
      transcript: {
        text: "Jarvis, summarize action items",
        rawText: "Jarvis，总结一下行动项",
        language: "en"
      },
      speaker: {
        speakerId: "host_1",
        speakerName: "Host",
        confidence: 0.88,
        unknown: false
      },
      responseText: "Action items are captured."
    });
    expect(playback).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: {
          audioDataUrl: "data:audio/mpeg;base64,YXVkaW8="
        },
        responseText: "Action items are captured."
      })
    );
    expect(runtime.meetingAgent.snapshot().decisions[0].responseRequest).toMatchObject({
      question: "summarize action items",
      speakerName: "Host"
    });
    expect(runtime.audioBridge.snapshot().events.map(event => event.stage)).toEqual(
      expect.arrayContaining(["capture", "vad", "asr", "speaker", "translation", "agent", "tts", "playback"])
    );
  });

  it("suppresses captured audio during the Jarvis playback window", async () => {
    const runtime = createActiveMeetingRuntime();
    const vad = vi.fn().mockResolvedValue({
      speech: true,
      confidence: 0.9
    });
    const pipeline = createMeetingAudioPipeline({
      meetingAgent: runtime.meetingAgent,
      audioBridge: runtime.audioBridge,
      selfPlaybackWindowMs: 1500,
      vad: {
        detect: vad
      },
      asr: {
        transcribe: vi.fn().mockResolvedValue({
          text: "Jarvis, answer this",
          final: true,
          language: "en",
          confidence: 0.9
        })
      },
      responder: {
        respond: vi.fn().mockResolvedValue({
          text: "First answer."
        })
      },
      tts: {
        synthesize: vi.fn().mockResolvedValue({
          audioDataUrl: "data:audio/mpeg;base64,Zmlyc3Q="
        })
      },
      playback: {
        play: vi.fn().mockResolvedValue(undefined)
      }
    });

    const first = await pipeline.processFrame({
      bridgeId: runtime.bridge.id,
      sessionId: runtime.session.id,
      audio: new Uint8Array([1]),
      capturedAtMs: runtime.now
    });
    expect(first.status).toBe("responded");

    runtime.now += 500;
    const suppressed = await pipeline.processFrame({
      bridgeId: runtime.bridge.id,
      sessionId: runtime.session.id,
      audio: new Uint8Array([2]),
      capturedAtMs: runtime.now
    });

    expect(suppressed).toMatchObject({
      status: "ignored",
      reason: "playback_suppressed"
    });
    expect(vad).toHaveBeenCalledTimes(1);
    expect(runtime.audioBridge.snapshot().events[0]).toMatchObject({
      stage: "capture",
      message: "Suppressed Jarvis playback echo."
    });
  });

  it("ignores frames when the meeting audio bridge is not running", async () => {
    const runtime = createActiveMeetingRuntime();
    const vad = vi.fn().mockResolvedValue({
      speech: true,
      confidence: 0.9
    });
    const asr = vi.fn().mockResolvedValue({
      text: "Jarvis, answer this",
      final: true,
      language: "en",
      confidence: 0.9
    });
    const pipeline = createMeetingAudioPipeline({
      meetingAgent: runtime.meetingAgent,
      audioBridge: runtime.audioBridge,
      vad: {
        detect: vad
      },
      asr: {
        transcribe: asr
      }
    });

    runtime.audioBridge.stopBridge(runtime.bridge.id, "Operator stopped the bridge.");
    const result = await pipeline.processFrame({
      bridgeId: runtime.bridge.id,
      sessionId: runtime.session.id,
      audio: new Uint8Array([1]),
      capturedAtMs: runtime.now
    });

    expect(result).toMatchObject({
      status: "ignored",
      reason: "audio_bridge_not_ready"
    });
    expect(vad).not.toHaveBeenCalled();
    expect(asr).not.toHaveBeenCalled();
  });
});
