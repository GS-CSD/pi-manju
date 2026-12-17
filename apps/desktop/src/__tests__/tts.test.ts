import { describe, expect, it, vi } from "vitest";
import { synthesizeSpeechWithProvider } from "../tts";

function audioResponse(bytes: string, contentType = "audio/mpeg"): Response {
  return new Response(new TextEncoder().encode(bytes), {
    status: 200,
    headers: {
      "content-type": contentType
    }
  });
}

describe("synthesizeSpeechWithProvider", () => {
  it("rejects removed ChatTTS without network calls or switching providers", async () => {
    const fetchImpl = vi.fn();
    for (const [request, env] of [
      [{ provider: "chattts", text: "hello" }, {}],
      [{ text: "hello" }, { JARVIS_TTS_PROVIDER: "chattts" }]
    ] as const) {
      const result = await synthesizeSpeechWithProvider(request, { fetchImpl, env });
      expect(result.ok).toBe(false);
      expect(result.error).toContain("removed");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("defaults to Aliyun DashScope TTS when no provider is specified", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          output: {
            audio: {
              url: "https://dashscope-result.example.com/default.wav"
            }
          }
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      )
    );

    const result = await synthesizeSpeechWithProvider(
      {
        text: "hello",
        locale: "zh",
        packageId: "assistant",
        rate: 1,
        pitch: 1
      },
      {
        fetchImpl,
        env: {
          DASHSCOPE_API_KEY: "dashscope-default-key"
        }
      }
    );

    expect(result).toEqual({
      ok: true,
      audioUrl: "https://dashscope-result.example.com/default.wav"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer dashscope-default-key"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "cosyvoice-v3-flash",
      input: {
        voice: "longanyang",
        format: "mp3",
        sample_rate: 24000
      }
    });
  });

  it("routes OpenAI-compatible TTS through the audio speech endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(audioResponse("mp3-bytes", "audio/mpeg"));

    const result = await synthesizeSpeechWithProvider(
      {
        provider: "openai",
        text: "Hello Jarvis",
        locale: "en",
        packageId: "system",
        rate: 1,
        pitch: 1,
        baseUrl: "https://relay.example.com/v1",
        apiKey: "sk-test",
        model: "tts-model",
        voice: "alloy",
        format: "mp3"
      },
      { fetchImpl }
    );

    expect(result.ok).toBe(true);
    expect(result.audioDataUrl).toContain("data:audio/mpeg;base64");
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/audio/speech",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer sk-test",
          "Content-Type": "application/json"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "tts-model",
      voice: "alloy",
      input: "Hello Jarvis",
      response_format: "mp3"
    });
  });

  it("supports custom vendor gateways that return JSON audio URLs", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          audioUrl: "https://cdn.example.com/jarvis.mp3"
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      )
    );

    const result = await synthesizeSpeechWithProvider(
      {
        provider: "custom",
        text: "你好，会议开始了",
        locale: "zh",
        packageId: "classic",
        rate: 1,
        pitch: 1,
        endpoint: "https://tts-vendor.example.com/speech",
        apiKey: "vendor-key",
        model: "premium-zh",
        voice: "xiaoyi"
      },
      { fetchImpl }
    );

    expect(result).toEqual({
      ok: true,
      audioUrl: "https://cdn.example.com/jarvis.mp3"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://tts-vendor.example.com/speech",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer vendor-key"
        })
      })
    );
  });

  it("routes Aliyun CosyVoice TTS through the DashScope speech synthesizer endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          request_id: "dashscope_request_1",
          output: {
            finish_reason: "stop",
            audio: {
              url: "https://dashscope-result.example.com/result.wav",
              id: "audio_1"
            }
          },
          usage: {
            characters: 5
          }
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      )
    );

    const result = await synthesizeSpeechWithProvider(
      {
        provider: "aliyun",
        text: "你好，贾维斯",
        locale: "zh",
        packageId: "assistant",
        rate: 1.2,
        pitch: 0.95,
        apiKey: "dashscope-key",
        model: "cosyvoice-v3-flash",
        voice: "longanyang",
        format: "wav",
        sampleRate: 24000
      },
      { fetchImpl }
    );

    expect(result).toEqual({
      ok: true,
      audioUrl: "https://dashscope-result.example.com/result.wav"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer dashscope-key",
          "Content-Type": "application/json"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "cosyvoice-v3-flash",
      input: {
        text: "你好，贾维斯",
        voice: "longanyang",
        format: "wav",
        sample_rate: 24000,
        rate: 1.2,
        pitch: 0.95
      }
    });
  });

  it("reads Aliyun DashScope API keys from provider-specific environment variables", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          output: {
            audio: {
              url: "https://dashscope-result.example.com/env.wav"
            }
          }
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      )
    );

    const result = await synthesizeSpeechWithProvider(
      {
        provider: "aliyun",
        text: "你好，贾维斯",
        locale: "zh",
        packageId: "assistant",
        rate: 1,
        pitch: 1,
        format: "wav"
      },
      {
        fetchImpl,
        env: {
          DASHSCOPE_API_KEY: "dashscope-env-key"
        }
      }
    );

    expect(result).toEqual({
      ok: true,
      audioUrl: "https://dashscope-result.example.com/env.wav"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer dashscope-env-key"
        })
      })
    );
  });

  it("routes MiniMax TTS through the T2A endpoint and normalizes hex audio", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            audio: Buffer.from("minimax-audio").toString("hex"),
            status: 2
          },
          extra_info: {
            audio_format: "mp3"
          },
          base_resp: {
            status_code: 0,
            status_msg: "success"
          }
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      )
    );

    const result = await synthesizeSpeechWithProvider(
      {
        provider: "minimax",
        text: "Hello Jarvis",
        locale: "en",
        packageId: "assistant",
        rate: 1.1,
        pitch: 1,
        apiKey: "minimax-key",
        model: "speech-2.8-turbo",
        voice: "Wise_Woman",
        format: "mp3",
        sampleRate: 32000
      },
      { fetchImpl }
    );

    expect(result).toEqual({
      ok: true,
      audioDataUrl: `data:audio/mpeg;base64,${Buffer.from("minimax-audio").toString("base64")}`
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.minimax.io/v1/t2a_v2",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer minimax-key",
          "Content-Type": "application/json"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "speech-2.8-turbo",
      text: "Hello Jarvis",
      stream: false,
      output_format: "hex",
      voice_setting: {
        voice_id: "Wise_Woman",
        speed: 1.1,
        pitch: 0
      },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: "mp3",
        channel: 1
      }
    });
  });

  it("routes Volcengine TTS through the OpenSpeech endpoint and normalizes base64 audio", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 3000,
          data: Buffer.from("volcengine-audio").toString("base64")
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json"
          }
        }
      )
    );

    const result = await synthesizeSpeechWithProvider(
      {
        provider: "volcengine",
        text: "你好，贾维斯",
        locale: "zh",
        packageId: "assistant",
        rate: 1.05,
        pitch: 0.95,
        appId: "volc-app-id",
        apiKey: "volc-token",
        model: "volcano_tts",
        voice: "BV700_streaming",
        format: "mp3",
        sampleRate: 24000
      },
      { fetchImpl }
    );

    expect(result).toEqual({
      ok: true,
      audioDataUrl: `data:audio/mpeg;base64,${Buffer.from("volcengine-audio").toString("base64")}`
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://openspeech.bytedance.com/api/v1/tts",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer;volc-token",
          "Content-Type": "application/json"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      app: {
        appid: "volc-app-id",
        token: "volc-token",
        cluster: "volcano_tts"
      },
      audio: {
        voice_type: "BV700_streaming",
        encoding: "mp3",
        rate: 24000,
        speed_ratio: 1.05,
        pitch_ratio: 0.95
      },
      request: {
        text: "你好，贾维斯",
        text_type: "plain",
        operation: "query"
      }
    });
  });
});
