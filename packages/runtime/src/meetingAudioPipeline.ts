import type {
  MeetingAgentController,
  MeetingAgentDecision,
  MeetingResponseRequest,
  MeetingTranscriptInput
} from "./meetingAgent";
import type { MeetingAudioBridgeController } from "./meetingAudioBridge";

export type MeetingAudioFrame = {
  bridgeId: string;
  sessionId: string;
  audio: Uint8Array;
  transcriptId?: string;
  capturedAtMs?: number;
  source?: "meeting" | "playback";
};

export type MeetingVadResult = {
  speech: boolean;
  confidence?: number;
  reason?: string;
};

export type MeetingAsrResult = {
  text: string;
  final: boolean;
  language?: string;
  confidence?: number;
};

export type MeetingSpeakerResult = {
  speakerId?: string;
  speakerName?: string;
  confidence?: number;
  unknown?: boolean;
};

export type MeetingTranslationResult = {
  text: string;
  sourceLanguage?: string;
  targetLanguage: string;
};

export type MeetingPipelineTranscript = {
  id: string;
  text: string;
  rawText: string;
  final: boolean;
  language?: string;
  confidence?: number;
};

export type MeetingPipelineAudio = {
  audioDataUrl?: string;
  audioUrl?: string;
  audioBytes?: Uint8Array;
};

export type MeetingPipelineResponse = {
  text: string;
};

export type MeetingPipelineResultStatus = "ignored" | "pending" | "responded" | "failed";

export type MeetingPipelineResultReason =
  | "no_speech"
  | "audio_bridge_not_ready"
  | "playback_suppressed"
  | "response_not_available"
  | "tts_not_available"
  | MeetingAgentDecision["reason"];

export type MeetingPipelineResult = {
  status: MeetingPipelineResultStatus;
  reason: MeetingPipelineResultReason;
  transcript?: MeetingPipelineTranscript;
  speaker?: MeetingSpeakerResult;
  decision?: MeetingAgentDecision;
  responseRequest?: MeetingResponseRequest;
  responseText?: string;
  audio?: MeetingPipelineAudio;
};

export type MeetingVadAdapter = {
  detect(frame: MeetingAudioFrame): Promise<MeetingVadResult> | MeetingVadResult;
};

export type MeetingAsrAdapter = {
  transcribe(frame: MeetingAudioFrame): Promise<MeetingAsrResult> | MeetingAsrResult;
};

export type MeetingSpeakerAdapter = {
  identify(
    frame: MeetingAudioFrame,
    transcript: MeetingPipelineTranscript
  ): Promise<MeetingSpeakerResult> | MeetingSpeakerResult;
};

export type MeetingTranslationAdapter = {
  translate(
    transcript: MeetingPipelineTranscript,
    targetLanguage: string
  ): Promise<MeetingTranslationResult> | MeetingTranslationResult;
};

export type MeetingResponderAdapter = {
  respond(context: {
    request: MeetingResponseRequest;
    transcript: MeetingPipelineTranscript;
    speaker?: MeetingSpeakerResult;
  }): Promise<MeetingPipelineResponse> | MeetingPipelineResponse;
};

export type MeetingTtsAdapter = {
  synthesize(context: {
    request: MeetingResponseRequest;
    responseText: string;
    transcript: MeetingPipelineTranscript;
    speaker?: MeetingSpeakerResult;
  }): Promise<MeetingPipelineAudio> | MeetingPipelineAudio;
};

export type MeetingPlaybackAdapter = {
  play(context: {
    audio: MeetingPipelineAudio;
    request: MeetingResponseRequest;
    responseText: string;
    transcript: MeetingPipelineTranscript;
  }): Promise<void> | void;
};

export type MeetingAudioPipeline = {
  processFrame(frame: MeetingAudioFrame): Promise<MeetingPipelineResult>;
};

export type MeetingAudioPipelineOptions = {
  meetingAgent: MeetingAgentController;
  audioBridge: MeetingAudioBridgeController;
  vad: MeetingVadAdapter;
  asr: MeetingAsrAdapter;
  speaker?: MeetingSpeakerAdapter;
  translator?: MeetingTranslationAdapter;
  responder?: MeetingResponderAdapter;
  tts?: MeetingTtsAdapter;
  playback?: MeetingPlaybackAdapter;
  targetLanguage?: string;
  minSpeakerConfidence?: number;
  selfPlaybackWindowMs?: number;
  nowMs?: () => number;
  id?: (prefix: "meeting_transcript") => string;
};

const DEFAULT_MIN_SPEAKER_CONFIDENCE = 0.65;
const DEFAULT_SELF_PLAYBACK_WINDOW_MS = 1200;

function defaultId(prefix: "meeting_transcript"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeSpeaker(speaker: MeetingSpeakerResult | undefined, minConfidence: number): MeetingSpeakerResult | undefined {
  if (!speaker) {
    return undefined;
  }

  const confidence = typeof speaker.confidence === "number" ? speaker.confidence : undefined;
  if (typeof confidence === "number" && confidence < minConfidence) {
    return {
      confidence,
      speakerName: "Unknown speaker",
      unknown: true
    };
  }

  return {
    ...speaker,
    unknown: Boolean(speaker.unknown)
  };
}

function shouldTranslate(transcript: MeetingPipelineTranscript, targetLanguage: string | undefined): targetLanguage is string {
  return Boolean(targetLanguage && transcript.language && transcript.language !== targetLanguage && transcript.text.trim());
}

function decisionStatus(decision: MeetingAgentDecision): MeetingPipelineResultStatus {
  return decision.reason === "partial_transcript" ? "pending" : "ignored";
}

export function createMeetingAudioPipeline(options: MeetingAudioPipelineOptions): MeetingAudioPipeline {
  const nowMs = options.nowMs ?? Date.now;
  const id = options.id ?? defaultId;
  const minSpeakerConfidence = Math.max(0, options.minSpeakerConfidence ?? DEFAULT_MIN_SPEAKER_CONFIDENCE);
  const selfPlaybackWindowMs = Math.max(0, options.selfPlaybackWindowMs ?? DEFAULT_SELF_PLAYBACK_WINDOW_MS);
  const playbackSuppressedUntilByBridge = new Map<string, number>();

  return {
    async processFrame(frame) {
      const capturedAtMs = frame.capturedAtMs ?? nowMs();
      const bridge = options.audioBridge.getBridge(frame.bridgeId);
      if (!bridge || bridge.status !== "running" || bridge.meetingSessionId !== frame.sessionId) {
        return {
          status: "ignored",
          reason: "audio_bridge_not_ready"
        };
      }

      options.audioBridge.updateStage(frame.bridgeId, "capture", "Captured audio frame.");

      const suppressUntil = playbackSuppressedUntilByBridge.get(frame.bridgeId) ?? 0;
      if (frame.source === "playback" || capturedAtMs <= suppressUntil) {
        options.audioBridge.updateStage(frame.bridgeId, "capture", "Suppressed Jarvis playback echo.");
        return {
          status: "ignored",
          reason: "playback_suppressed"
        };
      }

      options.audioBridge.updateStage(frame.bridgeId, "vad", "Detecting speech activity.");
      const vad = await options.vad.detect(frame);
      if (!vad.speech) {
        return {
          status: "ignored",
          reason: "no_speech"
        };
      }

      options.audioBridge.updateStage(frame.bridgeId, "asr", "Transcribing meeting audio.");
      const asr = await options.asr.transcribe(frame);
      let transcript: MeetingPipelineTranscript = {
        id: frame.transcriptId ?? id("meeting_transcript"),
        text: asr.text,
        rawText: asr.text,
        final: asr.final,
        ...(asr.language ? { language: asr.language } : {}),
        ...(typeof asr.confidence === "number" ? { confidence: asr.confidence } : {})
      };

      let speaker: MeetingSpeakerResult | undefined;
      if (options.speaker) {
        options.audioBridge.updateStage(frame.bridgeId, "speaker", "Identifying meeting speaker.");
        speaker = normalizeSpeaker(await options.speaker.identify(frame, transcript), minSpeakerConfidence);
      }

      if (options.translator && shouldTranslate(transcript, options.targetLanguage)) {
        options.audioBridge.updateStage(frame.bridgeId, "translation", "Translating meeting transcript.");
        const translated = await options.translator.translate(transcript, options.targetLanguage);
        transcript = {
          ...transcript,
          text: translated.text,
          language: translated.targetLanguage
        };
      }

      options.audioBridge.updateStage(frame.bridgeId, "agent", "Routing transcript to meeting agent.");
      const meetingTranscript: MeetingTranscriptInput = {
        sessionId: frame.sessionId,
        transcriptId: transcript.id,
        ...(speaker?.speakerId && !speaker.unknown ? { speakerId: speaker.speakerId } : {}),
        ...(speaker?.speakerName && !speaker.unknown ? { speakerName: speaker.speakerName } : {}),
        text: transcript.text,
        final: transcript.final,
        timestampMs: capturedAtMs
      };
      const decision = options.meetingAgent.ingestTranscript(meetingTranscript);
      if (!decision.shouldRespond || !decision.responseRequest) {
        return {
          status: decisionStatus(decision),
          reason: decision.reason,
          transcript,
          ...(speaker ? { speaker } : {}),
          decision
        };
      }

      if (!options.responder) {
        return {
          status: "pending",
          reason: "response_not_available",
          transcript,
          ...(speaker ? { speaker } : {}),
          decision,
          responseRequest: decision.responseRequest
        };
      }

      const response = await options.responder.respond({
        request: decision.responseRequest,
        transcript,
        ...(speaker ? { speaker } : {})
      });
      if (!response.text.trim()) {
        return {
          status: "pending",
          reason: "response_not_available",
          transcript,
          ...(speaker ? { speaker } : {}),
          decision,
          responseRequest: decision.responseRequest
        };
      }

      if (decision.responseRequest.responseMode !== "voice") {
        return {
          status: "responded",
          reason: decision.reason,
          transcript,
          ...(speaker ? { speaker } : {}),
          decision,
          responseRequest: decision.responseRequest,
          responseText: response.text
        };
      }

      if (!options.tts || !options.playback) {
        return {
          status: "pending",
          reason: "tts_not_available",
          transcript,
          ...(speaker ? { speaker } : {}),
          decision,
          responseRequest: decision.responseRequest,
          responseText: response.text
        };
      }

      options.audioBridge.updateStage(frame.bridgeId, "tts", "Synthesizing Jarvis voice.");
      const audio = await options.tts.synthesize({
        request: decision.responseRequest,
        responseText: response.text,
        transcript,
        ...(speaker ? { speaker } : {})
      });

      options.audioBridge.updateStage(frame.bridgeId, "playback", "Playing Jarvis response into meeting.");
      await options.playback.play({
        audio,
        request: decision.responseRequest,
        responseText: response.text,
        transcript
      });
      playbackSuppressedUntilByBridge.set(frame.bridgeId, capturedAtMs + selfPlaybackWindowMs);

      return {
        status: "responded",
        reason: decision.reason,
        transcript,
        ...(speaker ? { speaker } : {}),
        decision,
        responseRequest: decision.responseRequest,
        responseText: response.text,
        audio
      };
    }
  };
}
