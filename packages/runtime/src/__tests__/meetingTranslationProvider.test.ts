import { describe, expect, it, vi } from "vitest";
import { createMeetingTranslationProvider } from "../meetingTranslationProvider";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json"
    }
  });
}

describe("meeting translation provider", () => {
  it("translates meeting transcripts through an OpenAI-compatible chat endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        choices: [
          {
            message: {
              content: "Jarvis, summarize action items"
            }
          }
        ]
      })
    );
    const provider = createMeetingTranslationProvider({
      provider: "openai",
      baseUrl: "https://relay.example.com/v1",
      apiKey: "sk-translate",
      model: "gpt-4o-mini",
      fetchImpl
    });

    const result = await provider.translate(
      {
        id: "meeting_transcript_1",
        text: "Jarvis，总结一下行动项",
        rawText: "Jarvis，总结一下行动项",
        final: true,
        language: "zh",
        confidence: 0.91
      },
      "en"
    );

    expect(result).toEqual({
      text: "Jarvis, summarize action items",
      sourceLanguage: "zh",
      targetLanguage: "en"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer sk-translate",
          "Content-Type": "application/json"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "gpt-4o-mini",
      temperature: 0,
      messages: [
        expect.objectContaining({
          role: "system"
        }),
        expect.objectContaining({
          role: "user",
          content: expect.stringContaining("Jarvis，总结一下行动项")
        })
      ]
    });
  });

  it("translates meeting transcripts through a custom JSON gateway", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        translatedText: "Jarvis, please answer in voice",
        sourceLanguage: "zh",
        targetLanguage: "en"
      })
    );
    const provider = createMeetingTranslationProvider({
      provider: "custom",
      endpoint: "https://translate.example.com/meeting",
      apiKey: "translate-key",
      model: "enterprise-translate",
      fetchImpl
    });

    const result = await provider.translate(
      {
        id: "meeting_transcript_2",
        text: "Jarvis，请用语音回答",
        rawText: "Jarvis，请用语音回答",
        final: true,
        language: "zh"
      },
      "en"
    );

    expect(result).toEqual({
      text: "Jarvis, please answer in voice",
      sourceLanguage: "zh",
      targetLanguage: "en"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://translate.example.com/meeting",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer translate-key",
          "Content-Type": "application/json"
        })
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      provider: "custom",
      model: "enterprise-translate",
      text: "Jarvis，请用语音回答",
      sourceLanguage: "zh",
      targetLanguage: "en",
      transcriptId: "meeting_transcript_2"
    });
  });

  it("skips provider calls when text is empty or already in the target language", async () => {
    const fetchImpl = vi.fn();
    const provider = createMeetingTranslationProvider({
      provider: "openai",
      apiKey: "sk-translate",
      fetchImpl
    });

    await expect(
      provider.translate(
        {
          id: "meeting_transcript_empty",
          text: "",
          rawText: "",
          final: true,
          language: "zh"
        },
        "en"
      )
    ).resolves.toEqual({
      text: "",
      sourceLanguage: "zh",
      targetLanguage: "en"
    });
    await expect(
      provider.translate(
        {
          id: "meeting_transcript_en",
          text: "Jarvis, summarize this",
          rawText: "Jarvis, summarize this",
          final: true,
          language: "en"
        },
        "en"
      )
    ).resolves.toEqual({
      text: "Jarvis, summarize this",
      sourceLanguage: "en",
      targetLanguage: "en"
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
