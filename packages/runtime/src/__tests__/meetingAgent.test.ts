import { describe, expect, it } from "vitest";
import { createMeetingAgentController } from "../meetingAgent";

describe("meeting agent controller", () => {
  it("answers only after consent and a wake-word transcript", () => {
    let now = 1780054800000;
    let nextId = 0;
    const controller = createMeetingAgentController({
      nowMs: () => now,
      id: prefix => `${prefix}_${++nextId}`,
      responseCooldownMs: 1000
    });

    const session = controller.createSession({
      platform: "tencent_meeting",
      mode: "virtual_member",
      meetingId: "meeting_123",
      joinUrl: "https://meeting.tencent.com/test",
      jarvisParticipantId: "jarvis_bot",
      jarvisDisplayName: "Jarvis AI Assistant"
    });

    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "tr_1",
        speakerId: "u_1",
        speakerName: "Operator",
        text: "Jarvis, summarize the action items",
        final: true
      })
    ).toMatchObject({
      shouldRespond: false,
      reason: "consent_required"
    });

    controller.updateSession(session.id, {
      status: "active",
      consent: {
        status: "granted",
        grantedBy: "host",
        grantedAtMs: now
      },
      windowStatus: {
        status: "in_meeting",
        scannedAtMs: now,
        activeWindowTitle: "Tencent Meeting",
        activeWindowProcess: "TencentMeeting",
        signals: ["platform_window"],
        muted: false,
        candidateCount: 1
      }
    });

    const decision = controller.ingestTranscript({
      sessionId: session.id,
      transcriptId: "tr_2",
      speakerId: "u_1",
      speakerName: "Operator",
      text: "Jarvis, summarize the action items",
      final: true
    });

    expect(decision).toMatchObject({
      shouldRespond: true,
      reason: "wake_word",
      responseRequest: {
        sessionId: session.id,
        question: "summarize the action items",
        responseMode: "voice",
        addressedBy: "u_1"
      }
    });
    expect(controller.snapshot().decisions).toHaveLength(2);

    now += 500;
    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "tr_3",
        speakerId: "u_1",
        speakerName: "Operator",
        text: "@Jarvis should we extend the meeting?",
        final: true
      })
    ).toMatchObject({
      shouldRespond: false,
      reason: "cooldown"
    });

    now += 1000;
    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "tr_4",
        speakerId: "u_1",
        speakerName: "Operator",
        text: "@Jarvis should we extend the meeting?",
        final: true
      })
    ).toMatchObject({
      shouldRespond: true,
      responseRequest: {
        question: "should we extend the meeting?"
      }
    });
  });

  it("ignores self audio, partial transcripts, and non-addressed speech", () => {
    const controller = createMeetingAgentController({
      nowMs: () => 1780054800000,
      id: prefix => `${prefix}_1`
    });
    const session = controller.createSession({
      platform: "feishu_meeting",
      mode: "official_sdk",
      meetingId: "vc_123",
      jarvisParticipantId: "jarvis_bot",
      jarvisDisplayName: "Jarvis AI Assistant",
      status: "active",
      consent: {
        status: "granted",
        grantedBy: "host",
        grantedAtMs: 1780054800000
      }
    });

    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "partial",
        speakerId: "u_1",
        text: "Jarvis, wait",
        final: false
      })
    ).toMatchObject({ shouldRespond: false, reason: "partial_transcript" });

    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "self",
        speakerId: "jarvis_bot",
        text: "Jarvis answered this already.",
        final: true
      })
    ).toMatchObject({ shouldRespond: false, reason: "self_audio" });

    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "ambient",
        speakerId: "u_1",
        text: "Let's continue the roadmap discussion",
        final: true
      })
    ).toMatchObject({ shouldRespond: false, reason: "not_addressed" });
  });

  it("restores sessions and decisions from a snapshot", () => {
    const controller = createMeetingAgentController({
      nowMs: () => 1780054800000,
      id: prefix => `${prefix}_restore`
    });
    const session = controller.createSession({
      platform: "virtual_member",
      mode: "virtual_member",
      meetingId: "manual_room",
      jarvisParticipantId: "jarvis_bot",
      jarvisDisplayName: "Jarvis AI Assistant",
      status: "active",
      consent: {
        status: "granted",
        grantedBy: "operator",
        grantedAtMs: 1780054800000
      },
      windowStatus: {
        status: "in_meeting",
        scannedAtMs: 1780054800000,
        activeWindowTitle: "Manual room",
        activeWindowProcess: "VirtualMember",
        signals: ["platform_window"],
        muted: false,
        candidateCount: 1
      }
    });

    controller.ingestTranscript({
      sessionId: session.id,
      transcriptId: "tr_restore",
      speakerId: "u_1",
      text: "贾维斯，记录一下这个决策",
      final: true
    });

    const restored = createMeetingAgentController({
      snapshot: controller.snapshot(),
      nowMs: () => 1780054800000
    });

    expect(restored.getSession(session.id)).toMatchObject({
      id: session.id,
      platform: "virtual_member",
      status: "active"
    });
    expect(restored.snapshot().decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          shouldRespond: true,
          responseRequest: expect.objectContaining({
            question: "记录一下这个决策"
          })
        })
      ])
    );
  });

  it("stores meeting window status in the session snapshot", () => {
    let now = 1780054800000;
    const controller = createMeetingAgentController({
      nowMs: () => now,
      id: prefix => `${prefix}_window`
    });
    const session = controller.createSession({
      platform: "feishu_meeting",
      mode: "virtual_member",
      meetingId: "vc_window",
      joinUrl: "https://meet.feishu.cn/s/window",
      jarvisParticipantId: "jarvis_bot",
      jarvisDisplayName: "Jarvis AI Assistant"
    });

    now += 250;
    const updated = controller.updateSession(session.id, {
      windowStatus: {
        status: "in_meeting",
        scannedAtMs: now,
        activeWindowTitle: "Product weekly - Feishu Meeting",
        activeWindowProcess: "Feishu",
        signals: ["platform_window", "meeting_title"],
        muted: false,
        candidateCount: 3,
        message: "Meeting window detected."
      }
    });

    expect(updated).toMatchObject({
      windowStatus: {
        status: "in_meeting",
        activeWindowTitle: "Product weekly - Feishu Meeting",
        activeWindowProcess: "Feishu",
        signals: ["platform_window", "meeting_title"],
        muted: false,
        candidateCount: 3
      },
      updatedAtMs: now
    });

    const snapshot = controller.snapshot();
    snapshot.sessions[0].windowStatus?.signals.push("muted");
    expect(controller.getSession(session.id)?.windowStatus?.signals).toEqual(["platform_window", "meeting_title"]);
  });

  it("blocks virtual member responses until the meeting window is confirmed in-meeting", () => {
    let now = 1780054800000;
    let nextId = 0;
    const controller = createMeetingAgentController({
      nowMs: () => now,
      id: prefix => `${prefix}_${++nextId}`,
      responseCooldownMs: 0
    });
    const session = controller.createSession({
      platform: "feishu_meeting",
      mode: "virtual_member",
      meetingId: "vc_window_gate",
      status: "active",
      consent: {
        status: "granted",
        grantedBy: "host",
        grantedAtMs: now
      },
      jarvisParticipantId: "jarvis_bot",
      jarvisDisplayName: "Jarvis AI Assistant",
      wakeWords: ["jarvis"]
    });

    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "window_missing",
        speakerId: "host",
        text: "Jarvis, can you hear us?",
        final: true
      })
    ).toMatchObject({
      shouldRespond: false,
      reason: "meeting_window_not_ready"
    });

    for (const status of ["not_found", "waiting_room", "rejected", "failed"] as const) {
      now += 100;
      controller.updateSession(session.id, {
        windowStatus: {
          status,
          scannedAtMs: now,
          activeWindowTitle: status === "not_found" ? undefined : "Feishu meeting lobby",
          activeWindowProcess: status === "not_found" ? undefined : "Feishu",
          signals: status === "not_found" ? [] : ["platform_window"],
          muted: false,
          candidateCount: status === "not_found" ? 0 : 1,
          message: status
        }
      });

      expect(
        controller.ingestTranscript({
          sessionId: session.id,
          transcriptId: `window_${status}`,
          speakerId: "host",
          text: "Jarvis, can you hear us?",
          final: true,
          timestampMs: now
        })
      ).toMatchObject({
        shouldRespond: false,
        reason: "meeting_window_not_ready"
      });
    }

    now += 100;
    controller.updateSession(session.id, {
      windowStatus: {
        status: "in_meeting",
        scannedAtMs: now,
        activeWindowTitle: "Product weekly - Feishu Meeting",
        activeWindowProcess: "Feishu",
        signals: ["platform_window", "meeting_title"],
        muted: false,
        candidateCount: 1,
        message: "Meeting window detected."
      }
    });

    expect(
      controller.ingestTranscript({
        sessionId: session.id,
        transcriptId: "window_ready",
        speakerId: "host",
        text: "Jarvis, can you hear us?",
        final: true,
        timestampMs: now
      })
    ).toMatchObject({
      shouldRespond: true,
      reason: "wake_word",
      responseRequest: {
        question: "can you hear us?"
      }
    });
  });
});
