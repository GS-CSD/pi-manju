export type MeetingPlatform = "tencent_meeting" | "feishu_meeting" | "virtual_member";
export type MeetingAgentMode = "official_sdk" | "virtual_member";
export type MeetingSessionStatus = "joining" | "active" | "ended";
export type MeetingConsentStatus = "pending" | "granted" | "denied";
export type MeetingResponseMode = "voice" | "chat" | "silent";
export type MeetingWindowStatusKind = "not_found" | "in_meeting" | "waiting_room" | "rejected" | "failed";
export type MeetingWindowStatusSignal =
  | "platform_window"
  | "meeting_title"
  | "waiting_room"
  | "rejected"
  | "muted"
  | "meeting_id"
  | "join_url";

export type MeetingConsent = {
  status: MeetingConsentStatus;
  grantedBy?: string;
  grantedAtMs?: number;
  reason?: string;
};

export type MeetingAudioBridge = {
  input: "sdk_audio" | "virtual_speaker" | "recording_stream" | "manual";
  output: "sdk_audio" | "virtual_microphone" | "chat_only" | "manual";
};

export type MeetingWindowStatusSnapshot = {
  status: MeetingWindowStatusKind;
  scannedAtMs: number;
  activeWindowTitle?: string;
  activeWindowProcess?: string;
  signals: MeetingWindowStatusSignal[];
  muted: boolean;
  candidateCount: number;
  message?: string;
  error?: string;
};

export type MeetingSession = {
  id: string;
  platform: MeetingPlatform;
  mode: MeetingAgentMode;
  meetingId: string;
  joinUrl?: string;
  status: MeetingSessionStatus;
  consent: MeetingConsent;
  jarvisParticipantId: string;
  jarvisDisplayName: string;
  wakeWords: string[];
  responseMode: MeetingResponseMode;
  audioBridge: MeetingAudioBridge;
  windowStatus?: MeetingWindowStatusSnapshot;
  createdAtMs: number;
  updatedAtMs: number;
  lastResponseAtMs?: number;
};

export type MeetingSessionInput = {
  platform: MeetingPlatform;
  mode: MeetingAgentMode;
  meetingId: string;
  joinUrl?: string;
  status?: MeetingSessionStatus;
  consent?: MeetingConsent;
  jarvisParticipantId: string;
  jarvisDisplayName: string;
  wakeWords?: string[];
  responseMode?: MeetingResponseMode;
  audioBridge?: Partial<MeetingAudioBridge>;
  windowStatus?: MeetingWindowStatusSnapshot;
};

export type MeetingTranscriptInput = {
  sessionId: string;
  transcriptId: string;
  speakerId?: string;
  speakerName?: string;
  text: string;
  final: boolean;
  timestampMs?: number;
};

export type MeetingResponseRequest = {
  id: string;
  sessionId: string;
  transcriptId: string;
  addressedBy?: string;
  speakerName?: string;
  question: string;
  responseMode: MeetingResponseMode;
  createdAtMs: number;
};

export type MeetingAgentDecisionReason =
  | "wake_word"
  | "consent_required"
  | "consent_denied"
  | "session_not_found"
  | "session_not_active"
  | "meeting_window_not_ready"
  | "partial_transcript"
  | "self_audio"
  | "not_addressed"
  | "empty_transcript"
  | "cooldown";

export type MeetingAgentDecision = {
  id: string;
  sessionId: string;
  transcriptId: string;
  timestampMs: number;
  shouldRespond: boolean;
  reason: MeetingAgentDecisionReason;
  responseRequest?: MeetingResponseRequest;
};

export type MeetingAgentSnapshot = {
  sessions: MeetingSession[];
  decisions: MeetingAgentDecision[];
};

export type MeetingAgentController = {
  createSession(input: MeetingSessionInput): MeetingSession;
  updateSession(sessionId: string, updates: Partial<Omit<MeetingSession, "id" | "createdAtMs">>): MeetingSession | undefined;
  getSession(sessionId: string): MeetingSession | undefined;
  ingestTranscript(input: MeetingTranscriptInput): MeetingAgentDecision;
  snapshot(): MeetingAgentSnapshot;
};

export type MeetingAgentControllerOptions = {
  snapshot?: Partial<MeetingAgentSnapshot>;
  nowMs?: () => number;
  id?: (prefix: "meeting_session" | "meeting_decision" | "meeting_response") => string;
  responseCooldownMs?: number;
};

const DEFAULT_WAKE_WORDS = ["jarvis", "j.a.r.v.i.s", "贾维斯", "小贾"];
const DEFAULT_RESPONSE_COOLDOWN_MS = 1500;

function defaultId(prefix: "meeting_session" | "meeting_decision" | "meeting_response"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cloneSession(session: MeetingSession): MeetingSession {
  return {
    ...session,
    consent: { ...session.consent },
    wakeWords: [...session.wakeWords],
    audioBridge: { ...session.audioBridge },
    ...(session.windowStatus ? { windowStatus: cloneWindowStatus(session.windowStatus) } : {})
  };
}

function cloneWindowStatus(windowStatus: MeetingWindowStatusSnapshot): MeetingWindowStatusSnapshot {
  return {
    ...windowStatus,
    signals: [...windowStatus.signals]
  };
}

function cloneDecision(decision: MeetingAgentDecision): MeetingAgentDecision {
  return {
    ...decision,
    ...(decision.responseRequest ? { responseRequest: { ...decision.responseRequest } } : {})
  };
}

function defaultAudioBridge(mode: MeetingAgentMode): MeetingAudioBridge {
  if (mode === "official_sdk") {
    return {
      input: "sdk_audio",
      output: "sdk_audio"
    };
  }

  return {
    input: "virtual_speaker",
    output: "virtual_microphone"
  };
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function stripLeadingPunctuation(text: string): string {
  return text.replace(/^[\s,，。.:：;；!！?？、-]+/, "").trim();
}

function wakeWordPattern(wakeWord: string): RegExp {
  const escaped = wakeWord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*(?:@\\s*)?${escaped}(?=\\s|[,，。.:：;；!！?？、-]|$)[\\s,，。.:：;；!！?？、-]*`, "i");
}

function detectWakeWord(text: string, wakeWords: string[]): { matched: boolean; question: string } {
  const normalized = normalizeText(text);

  for (const wakeWord of wakeWords) {
    const pattern = wakeWordPattern(wakeWord);
    if (!pattern.test(normalized)) {
      continue;
    }

    return {
      matched: true,
      question: stripLeadingPunctuation(normalized.replace(pattern, ""))
    };
  }

  return {
    matched: false,
    question: normalized
  };
}

function canVirtualMemberUseMeetingWindow(session: MeetingSession): boolean {
  if (session.mode !== "virtual_member") {
    return true;
  }

  return session.windowStatus?.status === "in_meeting";
}

export function createMeetingAgentController(options: MeetingAgentControllerOptions = {}): MeetingAgentController {
  const nowMs = options.nowMs ?? Date.now;
  const id = options.id ?? defaultId;
  const responseCooldownMs = Math.max(0, options.responseCooldownMs ?? DEFAULT_RESPONSE_COOLDOWN_MS);
  const sessions = new Map<string, MeetingSession>();
  const decisions: MeetingAgentDecision[] = [];

  for (const session of options.snapshot?.sessions ?? []) {
    sessions.set(session.id, cloneSession(session));
  }
  for (const decision of options.snapshot?.decisions ?? []) {
    decisions.push(cloneDecision(decision));
  }

  function recordDecision(
    input: MeetingTranscriptInput,
    reason: MeetingAgentDecisionReason,
    shouldRespond: boolean,
    responseRequest?: MeetingResponseRequest
  ): MeetingAgentDecision {
    const decision: MeetingAgentDecision = {
      id: id("meeting_decision"),
      sessionId: input.sessionId,
      transcriptId: input.transcriptId,
      timestampMs: input.timestampMs ?? nowMs(),
      shouldRespond,
      reason,
      ...(responseRequest ? { responseRequest } : {})
    };
    decisions.unshift(decision);
    return cloneDecision(decision);
  }

  return {
    createSession(input) {
      const createdAtMs = nowMs();
      const session: MeetingSession = {
        id: id("meeting_session"),
        platform: input.platform,
        mode: input.mode,
        meetingId: input.meetingId,
        ...(input.joinUrl ? { joinUrl: input.joinUrl } : {}),
        status: input.status ?? "joining",
        consent: input.consent ? { ...input.consent } : { status: "pending" },
        jarvisParticipantId: input.jarvisParticipantId,
        jarvisDisplayName: input.jarvisDisplayName,
        wakeWords: input.wakeWords?.length ? [...input.wakeWords] : [...DEFAULT_WAKE_WORDS],
        responseMode: input.responseMode ?? "voice",
        audioBridge: {
          ...defaultAudioBridge(input.mode),
          ...input.audioBridge
        },
        ...(input.windowStatus ? { windowStatus: cloneWindowStatus(input.windowStatus) } : {}),
        createdAtMs,
        updatedAtMs: createdAtMs
      };
      sessions.set(session.id, session);
      return cloneSession(session);
    },

    updateSession(sessionId, updates) {
      const current = sessions.get(sessionId);
      if (!current) {
        return undefined;
      }

      const updated: MeetingSession = {
        ...current,
        ...updates,
        consent: updates.consent ? { ...updates.consent } : current.consent,
        wakeWords: updates.wakeWords ? [...updates.wakeWords] : current.wakeWords,
        audioBridge: updates.audioBridge ? { ...current.audioBridge, ...updates.audioBridge } : current.audioBridge,
        ...(updates.windowStatus
          ? { windowStatus: cloneWindowStatus(updates.windowStatus) }
          : current.windowStatus
            ? { windowStatus: cloneWindowStatus(current.windowStatus) }
            : {}),
        updatedAtMs: nowMs()
      };
      sessions.set(sessionId, updated);
      return cloneSession(updated);
    },

    getSession(sessionId) {
      const session = sessions.get(sessionId);
      return session ? cloneSession(session) : undefined;
    },

    ingestTranscript(input) {
      const session = sessions.get(input.sessionId);
      const timestampMs = input.timestampMs ?? nowMs();

      if (!session) {
        return recordDecision(input, "session_not_found", false);
      }
      if (session.consent.status === "denied") {
        return recordDecision(input, "consent_denied", false);
      }
      if (session.consent.status !== "granted") {
        return recordDecision(input, "consent_required", false);
      }
      if (session.status !== "active") {
        return recordDecision(input, "session_not_active", false);
      }
      if (!canVirtualMemberUseMeetingWindow(session)) {
        return recordDecision(input, "meeting_window_not_ready", false);
      }
      if (!input.final) {
        return recordDecision(input, "partial_transcript", false);
      }
      if (input.speakerId && input.speakerId === session.jarvisParticipantId) {
        return recordDecision(input, "self_audio", false);
      }

      const text = normalizeText(input.text);
      if (!text) {
        return recordDecision(input, "empty_transcript", false);
      }

      const wakeWord = detectWakeWord(text, session.wakeWords);
      if (!wakeWord.matched) {
        return recordDecision(input, "not_addressed", false);
      }
      if (typeof session.lastResponseAtMs === "number" && timestampMs - session.lastResponseAtMs < responseCooldownMs) {
        return recordDecision(input, "cooldown", false);
      }

      const question = wakeWord.question || text;
      const responseRequest: MeetingResponseRequest = {
        id: id("meeting_response"),
        sessionId: session.id,
        transcriptId: input.transcriptId,
        ...(input.speakerId ? { addressedBy: input.speakerId } : {}),
        ...(input.speakerName ? { speakerName: input.speakerName } : {}),
        question,
        responseMode: session.responseMode,
        createdAtMs: timestampMs
      };
      session.lastResponseAtMs = timestampMs;
      session.updatedAtMs = timestampMs;
      sessions.set(session.id, session);
      return recordDecision(input, "wake_word", true, responseRequest);
    },

    snapshot() {
      return {
        sessions: Array.from(sessions.values()).map(cloneSession),
        decisions: decisions.map(cloneDecision)
      };
    }
  };
}
