import { describe, expect, it, vi } from "vitest";
import { createMeetingAsrProvider } from "../meetingAsrProvider";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json"
    }
  });
}

describe("meeting ASR provider", () => {
  it("defaults to Aliyun DashScope ASR with a local audio data URL", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        choices: [
          {
            message: {
              content: "Jarvis is listening"
            }
          }
        ]
      })
    );
    const provider = createMeetingAsrProvider({
      env: {
        DASHSCOPE_API_KEY: "dashscope-asr-key"
      },
      fetchImpl
    });

    const result = await provider.transcribe({
      bridgeId: "bridge_default_aliyun",
      sessionId: "session_default_aliyun",
      audio: new Uint8Array([1, 2, 3]),
      capturedAtMs: 1780054800000
    });

    expect(result).toEqual({
      text: "Jarvis is listening",
      final: true
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer dashscope-asr-key",
          "Content-Type": "application/json"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: "qwen3-asr-flash",
      messages: [
        {
          role: "user"
        }
      ]
    });
    expect(body.messages[0].content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "input_audio",
          input_audio: expect.objectContaining({
            data: "data:audio/wav;base64,AQID"
          })
        })
      ])
    );
    expect(body.asr_options).toMatchObject({
      enable_itn: false
    });
  });

  it("posts meeting audio to an OpenAI-compatible transcription endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        text: "Jarvis, summarize action items",
        language: "en",
        duration: 1.4,
        segments: [
          {
            id: 0,
            avg_logprob: -0.04
          }
        ]
      })
    );
    const provider = createMeetingAsrProvider({
      provider: "openai",
      baseUrl: "https://relay.example.com/v1",
      apiKey: "sk-asr",
      model: "whisper-1",
      language: "en",
      filename: "meeting.wav",
      fetchImpl
    });

    const result = await provider.transcribe({
      bridgeId: "bridge_1",
      sessionId: "session_1",
      audio: new Uint8Array([1, 2, 3]),
      capturedAtMs: 1780054800000
    });

    expect(result).toMatchObject({
      text: "Jarvis, summarize action items",
      final: true,
      language: "en"
    });
    expect(result.confidence).toBeGreaterThan(0.9);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/audio/transcriptions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer sk-asr"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper-1");
    expect(form.get("language")).toBe("en");
    expect(form.get("response_format")).toBe("verbose_json");
    expect(form.get("file")).toBeInstanceOf(Blob);
  });

  it("posts meeting audio to a custom ASR gateway and preserves partial transcripts", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        text: "Jarvis, wait",
        final: false,
        language: "en",
        confidence: 0.72
      })
    );
    const provider = createMeetingAsrProvider({
      provider: "custom",
      endpoint: "https://asr-gateway.example.com/transcribe",
      apiKey: "asr-key",
      model: "streaming-asr",
      fetchImpl
    });

    const result = await provider.transcribe({
      bridgeId: "bridge_2",
      sessionId: "session_2",
      audio: new Uint8Array([4, 5, 6]),
      capturedAtMs: 1780054801000
    });

    expect(result).toEqual({
      text: "Jarvis, wait",
      final: false,
      language: "en",
      confidence: 0.72
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://asr-gateway.example.com/transcribe",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer asr-key"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    const form = init.body as FormData;
    expect(form.get("provider")).toBe("custom");
    expect(form.get("model")).toBe("streaming-asr");
    expect(form.get("sessionId")).toBe("session_2");
    expect(form.get("bridgeId")).toBe("bridge_2");
  });

  it("returns an empty non-final transcript when audio has no bytes", async () => {
    const fetchImpl = vi.fn();
    const provider = createMeetingAsrProvider({
      provider: "openai",
      apiKey: "sk-asr",
      fetchImpl
    });

    await expect(
      provider.transcribe({
        bridgeId: "bridge_empty",
        sessionId: "session_empty",
        audio: new Uint8Array()
      })
    ).resolves.toEqual({
      text: "",
      final: false,
      confidence: 0
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
