import { describe, expect, it, vi } from "vitest";
import { askConfiguredModel } from "../llm";

describe("askConfiguredModel", () => {
  it("returns a setup message when no model is configured", async () => {
    const fetchImpl = vi.fn();

    const response = await askConfiguredModel(
      { message: "你好", locale: "zh" },
      { env: {}, fetchImpl }
    );

    expect(response.configured).toBe(false);
    expect(response.text).toContain("JARVIS_LLM_MODEL");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("calls an OpenAI-compatible chat completions endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "真实 AI 回复"
            }
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      { message: "你是谁", locale: "zh" },
      {
        env: {
          JARVIS_LLM_BASE_URL: "http://127.0.0.1:11434/v1",
          JARVIS_LLM_MODEL: "qwen-local"
        },
        fetchImpl
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "qwen-local",
      text: "真实 AI 回复"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:11434/v1/chat/completions",
      expect.objectContaining({
        method: "POST"
      })
    );

    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "qwen-local",
      messages: expect.arrayContaining([
        expect.objectContaining({ role: "user", content: "你是谁" })
      ])
    });
  });

  it("skips automatic tool context collection for planner requests", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: () => "application/json"
      },
      json: async () => ({
        choices: [
          {
            message: {
              content: "{\"steps\":[{\"toolName\":\"web_search\",\"input\":{\"query\":\"AI\"}}]}"
            }
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "Available tools: web_search\nUser request: today AI news",
        locale: "en",
        skipToolContexts: true,
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "planner-model"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.configured).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST"
      })
    );
  });

  it("routes official OpenAI Responses API models through the responses endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: () => "application/json"
      },
      json: async () => ({
        output: [
          {
            content: [
              {
                type: "output_text",
                text: "pong"
              }
            ]
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "ping",
        locale: "en",
        config: {
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-5.5",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-5.5",
      text: "pong"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.openai.com/v1/responses",
      expect.objectContaining({
        method: "POST"
      })
    );

    const [, init] = fetchImpl.mock.calls[0];
    const payload = JSON.parse(String(init.body));
    expect(payload).toMatchObject({
      model: "gpt-5.5",
      input: "ping"
    });
    expect(payload.instructions).toBeUndefined();
    expect(payload.messages).toBeUndefined();
  });

  it("defaults third-party OpenAI-compatible GPT-5 models to chat completions", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: () => "application/json"
      },
      json: async () => ({
        choices: [{ message: { content: "pong" } }]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "ping",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5",
          apiKey: "relay-key"
        }
      },
      { env: {}, fetchImpl: fetchImpl as never }
    );

    expect(response.text).toBe("pong");
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/chat/completions",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("keeps an explicitly configured Responses endpoint for third-party relays", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: () => "application/json"
      },
      json: async () => ({ output_text: "pong" })
    });

    await askConfiguredModel(
      {
        message: "ping",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1/responses",
          model: "gpt-5.5"
        }
      },
      { env: {}, fetchImpl: fetchImpl as never }
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/responses",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("summarizes Cloudflare 524 HTML without rendering the error page", async () => {
    const html = "<!DOCTYPE html><html><head><title>relay.example.com | 524: A timeout occurred</title></head><body>Cloudflare Ray ID</body></html>";
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 524,
      statusText: "",
      headers: { get: () => "text/html" },
      text: async () => html
    });

    const response = await askConfiguredModel(
      {
        message: "ping",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5"
        }
      },
      { env: {}, fetchImpl: fetchImpl as never }
    );

    expect(response).toMatchObject({ error: "provider_error" });
    expect(response.text).toContain("524");
    expect(response.text).toContain("中转站源站响应超时");
    expect(response.text).not.toContain("<!DOCTYPE html>");
    expect(response.text).not.toContain("<body>");
  });

  it("uses the Responses API image generation tool for multimodal image requests", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: () => "application/json"
      },
      json: async () => ({
        output: [
          {
            type: "image_generation_call",
            result: "aXBob25lLWltYWdl"
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "给我一张苹果图片",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.configured).toBe(true);
    expect(response.toolResults?.[0]?.content).toContain("data:image/png;base64,aXBob25lLWltYWdl");
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/responses",
      expect.objectContaining({
        method: "POST"
      })
    );

    const [, init] = fetchImpl.mock.calls[0];
    const payload = JSON.parse(String(init.body));
    expect(payload).toMatchObject({
      model: "gpt-5.5",
      input: "给我一张苹果图片"
    });
    expect(payload.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "image_generation"
        })
      ])
    );
  });

  it("passes image generation options to the Responses API image tool", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: () => "application/json"
      },
      json: async () => ({
        output: [
          {
            type: "image_generation_call",
            result: "aW1hZ2Utd2l0aC1vcHRpb25z"
          }
        ]
      })
    });

    await askConfiguredModel(
      {
        message: "Generate a poster image",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5",
          apiKey: "relay-key"
        },
        imageOptions: {
          size: "1536x1024",
          quality: "high",
          outputFormat: "webp"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    const [, init] = fetchImpl.mock.calls[0];
    const payload = JSON.parse(String(init.body));
    expect(payload.tools).toEqual([
      expect.objectContaining({
        type: "image_generation",
        size: "1536x1024",
        quality: "high",
        output_format: "webp"
      })
    ]);
  });

  it("sends image data URLs as OpenAI-compatible vision content", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "屏幕里是 Jarvis 控制台。"
            }
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "请识别这张屏幕关键帧",
        locale: "zh",
        imageDataUrl: "data:image/jpeg;base64,screenframe",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "vision-model",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.text).toBe("屏幕里是 Jarvis 控制台。");
    const [, init] = fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init.body));
    expect(body.messages).toEqual(
      expect.arrayContaining([
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "请识别这张屏幕关键帧"
            },
            {
              type: "image_url",
              image_url: {
                url: "data:image/jpeg;base64,screenframe"
              }
            }
          ]
        }
      ])
    );
  });

  it("answers preferences without requesting or returning durable memory suggestions", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: "好的，本次对话中会这样称呼你。" } }] })
    });
    const response = await askConfiguredModel({ message: "以后叫我 Stark", locale: "zh",
      config: { baseUrl: "https://relay.example.com/v1", model: "chat-model" }
    }, { env: {}, fetchImpl: fetchImpl as never });
    expect(response.text).toBe("好的，本次对话中会这样称呼你。");
    expect(response).not.toHaveProperty("memorySuggestion");
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1].body));
    expect(body.messages[0].content).not.toContain("JARVIS_MEMORY_SUGGESTION");
    expect(body.messages[0].content).not.toContain("长期记忆");
  });

  it("sends multiple image data URLs when vision needs more frames", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "多帧识别完成。"
            }
          }
        ]
      })
    });

    await askConfiguredModel(
      {
        message: "请综合这些屏幕关键帧",
        locale: "zh",
        imageDataUrls: ["data:image/jpeg;base64,frame1", "data:image/jpeg;base64,frame2"],
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "vision-model",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    const [, init] = fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init.body));
    expect(body.messages).toEqual(
      expect.arrayContaining([
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "请综合这些屏幕关键帧"
            },
            {
              type: "image_url",
              image_url: {
                url: "data:image/jpeg;base64,frame1"
              }
            },
            {
              type: "image_url",
              image_url: {
                url: "data:image/jpeg;base64,frame2"
              }
            }
          ]
        }
      ])
    );
  });

  it("prefers request config over environment variables", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "配置优先"
            }
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "hello",
        locale: "en",
        config: {
          baseUrl: "http://127.0.0.1:1234/v1",
          model: "local-model",
          apiKey: "request-key"
        }
      } as never,
      {
        env: {
          JARVIS_LLM_BASE_URL: "http://127.0.0.1:9999/v1",
          JARVIS_LLM_MODEL: "env-model",
          JARVIS_LLM_API_KEY: "env-key"
        },
        fetchImpl
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "local-model",
      text: "配置优先"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:1234/v1/chat/completions",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer request-key"
        })
      })
    );
  });

  it("supports relay base URLs that omit the /v1 path", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "中转站回复"
            }
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "你好",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-4o-mini",
      text: "中转站回复"
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/chat/completions",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer relay-key"
        })
      })
    );
  });

  it("supports relay URLs that already point at chat completions with query strings", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "relay endpoint ok"
            }
          }
        ]
      })
    });

    await askConfiguredModel(
      {
        message: "hello",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/openai/v1/chat/completions?channel=jarvis",
          model: "gpt-4o-mini",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/openai/v1/chat/completions?channel=jarvis",
      expect.objectContaining({
        method: "POST"
      })
    );
  });

  it("supports Azure OpenAI deployment URLs without adding another /v1 path", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: "azure endpoint ok"
            }
          }
        ]
      })
    });

    await askConfiguredModel(
      {
        message: "hello",
        locale: "en",
        config: {
          baseUrl:
            "https://example.openai.azure.com/openai/deployments/jarvis/chat/completions?api-version=2024-02-15-preview",
          model: "jarvis",
          apiKey: "azure-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://example.openai.azure.com/openai/deployments/jarvis/chat/completions?api-version=2024-02-15-preview",
      expect.anything()
    );
  });

  it("rejects Jarvis preview URLs before calling the model provider", async () => {
    const fetchImpl = vi.fn();

    const response = await askConfiguredModel(
      {
        message: "hello",
        locale: "zh",
        config: {
          baseUrl: "http://127.0.0.1:60444",
          model: "wrong-target"
        }
      },
      {
        env: {},
        fetchImpl
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "wrong-target",
      error: "invalid_model_base_url"
    });
    expect(response.text).toContain("Jarvis");
    expect(response.text).toContain("中转站");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads JSON chat completions returned with an event-stream content type", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "text/event-stream" : null)
      },
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: "中转站事件流响应"
              }
            }
          ]
        })
    });

    const response = await askConfiguredModel(
      {
        message: "你好",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-5.5",
      text: "中转站事件流响应"
    });
    expect(response.error).toBeUndefined();
  });

  it("emits provider text deltas while an event stream is still open", async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"你"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"好"}}]}\n\n'));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    });
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "text/event-stream" : null)
      },
      body
    });
    const onDelta = vi.fn();

    const response = await askConfiguredModel(
      {
        message: "你好",
        locale: "zh",
        config: { baseUrl: "https://relay.example.com/v1", model: "chat-model" }
      },
      { env: {}, fetchImpl: fetchImpl as never, onDelta }
    );

    expect(onDelta.mock.calls.map(call => call[0])).toEqual(["你", "好"]);
    expect(response.text).toBe("你好");
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({ stream: true });
  });

  it("adds live weather context before asking the model", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);

      if (url.startsWith("https://geocoding-api.open-meteo.com/v1/search")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            results: [
              {
                name: "Beijing",
                country: "China",
                latitude: 39.9042,
                longitude: 116.4074
              }
            ]
          })
        };
      }

      if (url.startsWith("https://api.open-meteo.com/v1/forecast")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            current: {
              temperature_2m: 21.4,
              apparent_temperature: 20.8,
              relative_humidity_2m: 42,
              wind_speed_10m: 12.6,
              precipitation: 0,
              weather_code: 1
            },
            current_units: {
              temperature_2m: "°C",
              apparent_temperature: "°C",
              relative_humidity_2m: "%",
              wind_speed_10m: "km/h",
              precipitation: "mm"
            }
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: "北京现在约 21.4°C，少云，风速 12.6 km/h。"
              }
            }
          ]
        })
      };
    });

    const response = await askConfiguredModel(
      {
        message: "北京今天天气怎么样",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.text).toContain("21.4");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("geocoding-api.open-meteo.com/v1/search"),
      expect.anything()
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("api.open-meteo.com/v1/forecast"),
      expect.anything()
    );

    const modelCall = fetchImpl.mock.calls.find(([input]) => String(input).includes("/chat/completions"));
    const modelInit = modelCall?.[1] as RequestInit | undefined;
    expect(modelCall).toBeTruthy();
    expect(JSON.parse(String(modelInit?.body))).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: "system",
          content: expect.stringContaining("实时工具结果")
        })
      ])
    });
  });

  it("uses IP-derived location for weather questions without an explicit city", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);

      if (url === "https://ipapi.co/json/") {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            city: "Shanghai",
            region: "Shanghai",
            country_name: "China",
            latitude: 31.2304,
            longitude: 121.4737
          })
        };
      }

      if (url.startsWith("https://api.open-meteo.com/v1/forecast")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            current: {
              temperature_2m: 28,
              apparent_temperature: 31,
              relative_humidity_2m: 70,
              wind_speed_10m: 8,
              precipitation: 0,
              weather_code: 2
            },
            current_units: {
              temperature_2m: "°C",
              apparent_temperature: "°C",
              relative_humidity_2m: "%",
              wind_speed_10m: "km/h",
              precipitation: "mm"
            }
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: "你所在城市今天约 28°C。"
              }
            }
          ]
        })
      };
    });

    const response = await askConfiguredModel(
      {
        message: "今天天气怎么样",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.text).toContain("28");
    expect(fetchImpl).toHaveBeenCalledWith("https://ipapi.co/json/", expect.anything());
    expect(fetchImpl).toHaveBeenCalledWith(expect.stringContaining("latitude=31.2304"), expect.anything());
    expect(fetchImpl).not.toHaveBeenCalledWith(expect.stringContaining("geocoding-api.open-meteo.com/v1/search"), expect.anything());

    const modelCall = fetchImpl.mock.calls.find(([input]) => String(input).includes("/chat/completions"));
    const modelInit = modelCall?.[1] as RequestInit | undefined;
    expect(JSON.parse(String(modelInit?.body)).messages[0].content).toContain("IP 推断");
  });

  it("does not use IP lookup when the weather question already names a city", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);

      if (url.startsWith("https://geocoding-api.open-meteo.com/v1/search")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            results: [
              {
                name: "Beijing",
                country: "China",
                latitude: 39.9042,
                longitude: 116.4074
              }
            ]
          })
        };
      }

      if (url.startsWith("https://api.open-meteo.com/v1/forecast")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            current: {
              temperature_2m: 21,
              apparent_temperature: 20,
              relative_humidity_2m: 40,
              wind_speed_10m: 9,
              precipitation: 0,
              weather_code: 1
            },
            current_units: {
              temperature_2m: "°C",
              apparent_temperature: "°C",
              relative_humidity_2m: "%",
              wind_speed_10m: "km/h",
              precipitation: "mm"
            }
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: "北京今天约 21°C。"
              }
            }
          ]
        })
      };
    });

    await askConfiguredModel(
      {
        message: "北京今天天气怎么样",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).not.toHaveBeenCalledWith("https://ipapi.co/json/", expect.anything());
  });

  it("adds web search context for general current-information questions", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);

      if (url.startsWith("https://api.duckduckgo.com/")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            AbstractText: "示例搜索摘要",
            AbstractURL: "https://example.com/search",
            RelatedTopics: [
              {
                Text: "相关结果一",
                FirstURL: "https://example.com/one"
              }
            ]
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: "根据搜索结果：示例搜索摘要。"
              }
            }
          ]
        })
      };
    });

    const response = await askConfiguredModel(
      {
        message: "联网搜索一下 OpenAI Codex 是什么",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.text).toContain("示例搜索摘要");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("api.duckduckgo.com"),
      expect.anything()
    );

    const modelCall = fetchImpl.mock.calls.find(([input]) => String(input).includes("/chat/completions"));
    const modelInit = modelCall?.[1] as RequestInit | undefined;
    expect(JSON.parse(String(modelInit?.body))).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: "system",
          content: expect.stringContaining("网页搜索")
        })
      ])
    });
  });

  it("adds news search context for latest news questions", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);

      if (url.startsWith("https://api.gdeltproject.org/api/v2/doc/doc")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            articles: [
              {
                title: "AI 公司发布新一代助手",
                url: "https://example.com/ai-news",
                domain: "example.com",
                seendate: "20260509T083000Z",
                sourceCountry: "United States",
                language: "Chinese"
              }
            ]
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: "根据新闻搜索：AI 公司发布新一代助手。"
              }
            }
          ]
        })
      };
    });

    const response = await askConfiguredModel(
      {
        message: "联网搜索一下今天 AI 新闻",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.text).toContain("AI 公司发布新一代助手");
    expect(response.toolResults).toEqual([
      expect.objectContaining({
        label: "新闻搜索",
        content: expect.stringContaining("AI 公司发布新一代助手")
      })
    ]);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("api.gdeltproject.org/api/v2/doc/doc"),
      expect.anything()
    );
    expect(fetchImpl).not.toHaveBeenCalledWith(
      expect.stringContaining("api.duckduckgo.com"),
      expect.anything()
    );

    const modelCall = fetchImpl.mock.calls.find(([input]) => String(input).includes("/chat/completions"));
    const modelInit = modelCall?.[1] as RequestInit | undefined;
    expect(JSON.parse(String(modelInit?.body))).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: "system",
          content: expect.stringContaining("新闻搜索")
        }),
        expect.objectContaining({
          role: "system",
          content: expect.stringContaining("AI 公司发布新一代助手")
        })
      ])
    });
  });

  it("expands short AI news queries before calling the news index", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);

      if (url.startsWith("https://api.gdeltproject.org/api/v2/doc/doc")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            articles: [
              {
                title: "Artificial intelligence funding update",
                url: "https://example.com/artificial-intelligence",
                domain: "example.com",
                seendate: "20260509T090000Z"
              }
            ]
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: "根据新闻搜索：Artificial intelligence funding update。"
              }
            }
          ]
        })
      };
    });

    await askConfiguredModel(
      {
        message: "今天 AI 新闻",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    const newsCall = fetchImpl.mock.calls.find(([input]) => String(input).includes("api.gdeltproject.org"));
    expect(newsCall).toBeTruthy();
    expect(decodeURIComponent(String(newsCall?.[0]))).toContain("artificial intelligence");
  });

  it("falls back to news RSS when the news index fetch fails", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.startsWith("https://api.gdeltproject.org/api/v2/doc/doc")) {
        throw new TypeError("fetch failed");
      }

      if (url.startsWith("https://www.bing.com/news/search")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/rss+xml; charset=utf-8"
          },
          text: async () => `
            <rss>
              <channel>
                <item>
                  <title>OpenAI releases desktop agent update</title>
                  <link>https://example.com/openai-agent-update</link>
                  <source>Example Tech</source>
                  <pubDate>Mon, 11 May 2026 08:00:00 GMT</pubDate>
                </item>
              </channel>
            </rss>
          `
        };
      }

      if (url.includes("/chat/completions")) {
        const body = JSON.parse(String(init?.body));
        const hasRssContext = JSON.stringify(body).includes("OpenAI releases desktop agent update");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  content: hasRssContext
                    ? "Using news RSS: OpenAI releases desktop agent update."
                    : "No live news context was provided."
                }
              }
            ]
          })
        };
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const response = await askConfiguredModel(
      {
        message: "today AI news",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.text).toContain("OpenAI releases desktop agent update");
    expect(response.toolResults).toEqual([
      expect.objectContaining({
        label: "News search",
        content: expect.stringContaining("OpenAI releases desktop agent update")
      })
    ]);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("api.gdeltproject.org/api/v2/doc/doc"),
      expect.anything()
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("bing.com/news/search"),
      expect.anything()
    );

    const modelCall = fetchImpl.mock.calls.find(([input]) => String(input).includes("/chat/completions"));
    const modelInit = modelCall?.[1] as RequestInit | undefined;
    expect(JSON.parse(String(modelInit?.body))).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({
          role: "system",
          content: expect.stringContaining("OpenAI releases desktop agent update")
        })
      ])
    });
  });

  it("falls back to web search when the news index returns non-JSON text", async () => {
    const fetchImpl = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);

      if (url.startsWith("https://api.gdeltproject.org/api/v2/doc/doc")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "text/html; charset=utf-8"
          },
          json: async () => {
            throw new SyntaxError("Unexpected token");
          }
        };
      }

      if (url.startsWith("https://api.duckduckgo.com/")) {
        return {
          ok: true,
          status: 200,
          headers: {
            get: () => "application/json"
          },
          json: async () => ({
            AbstractText: "新闻索引不可用时的搜索摘要",
            AbstractURL: "https://example.com/fallback"
          })
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: "根据搜索结果：新闻索引不可用时的搜索摘要。"
              }
            }
          ]
        })
      };
    });

    const response = await askConfiguredModel(
      {
        message: "联网搜索一下今天 AI 新闻",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-4o-mini"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.text).toContain("新闻索引不可用时的搜索摘要");
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("api.gdeltproject.org"),
      expect.anything()
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("api.duckduckgo.com"),
      expect.anything()
    );
  });

  it("returns setup diagnostics and raw response preview when the provider returns HTML instead of JSON", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null)
      },
      text: async () => "<!doctype html><html><body>Jarvis app</body></html>"
    });

    const response = await askConfiguredModel(
      {
        message: "你好",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "wrong-target"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "wrong-target",
      error: "invalid_provider_response"
    });
    expect(response.text).toContain("模型地址");
    expect(response.text).toContain("OpenAI-compatible");
    expect(response.text).toContain("text/html; charset=utf-8");
    expect(response.text).toContain("Jarvis app");
    expect(fetchImpl).toHaveBeenCalled();
  });

  it("returns raw response preview when JSON parsing fails on an HTML body", async () => {
    const html = "<!doctype html><html><body>Relay login page</body></html>";
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      clone: () => ({
        text: async () => html
      }),
      json: async () => {
        throw new SyntaxError('Unexpected token "<"');
      }
    });

    const response = await askConfiguredModel(
      {
        message: "hello",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "wrong-target"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "wrong-target",
      error: "invalid_provider_response"
    });
    expect(response.text).toContain("OpenAI-compatible");
    expect(response.text).toContain("Content-Type: application/json");
    expect(response.text).toContain("Relay login page");
  });

  it("accepts OpenAI-compatible image generation JSON as a generated tool result", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        data: [
          {
            url: "https://cdn.example.com/generated/apple.png",
            revised_prompt: "A crisp red apple on a clean table."
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "generate an apple image",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-image-1"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-image-1"
    });
    expect(response.error).toBeUndefined();
    expect(response.text).toBeTruthy();
    expect(response.toolResults).toEqual([
      expect.objectContaining({
        label: expect.any(String),
        content: expect.stringContaining("https://cdn.example.com/generated/apple.png")
      })
    ]);
    expect(response.toolResults?.[0]?.content).toContain("A crisp red apple");
  });

  it("routes image generation requests to the OpenAI-compatible images endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        data: [
          {
            b64_json: "iVBORw0KGgo="
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "给我一个苹果的图片",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-image-1",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/images/generations",
      expect.objectContaining({
        method: "POST"
      })
    );
    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "gpt-image-1",
      prompt: "给我一个苹果的图片"
    });
    expect(response.error).toBeUndefined();
    expect(response.toolResults?.[0]?.content).toContain("data:image/png;base64,iVBORw0KGgo=");
  });

  it("passes image generation options to the OpenAI-compatible images endpoint", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        data: [
          {
            b64_json: "aW1hZ2UtZW5kcG9pbnQ="
          }
        ]
      })
    });

    await askConfiguredModel(
      {
        message: "Generate a product image",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com",
          model: "gpt-image-1",
          apiKey: "relay-key"
        },
        imageOptions: {
          size: "1024x1536",
          quality: "medium",
          outputFormat: "jpeg",
          count: 2
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    const [, init] = fetchImpl.mock.calls[0];
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: "gpt-image-1",
      prompt: "Generate a product image",
      n: 2,
      size: "1024x1536",
      quality: "medium",
      output_format: "jpeg"
    });
  });

  it("falls back to chat completions and extracts image markdown when the image endpoint rejects the configured model", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        text: async () =>
          JSON.stringify({
            error: {
              message: 'images endpoint temporarily rejected model "gpt-image-1"',
              type: "invalid_request_error"
            }
          })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
        },
        json: async () => ({
          choices: [
            {
              message: {
                content: "Here is an apple image:\n![apple](https://cdn.example.com/generated/apple)"
              }
            }
          ]
        })
      });

    const response = await askConfiguredModel(
      {
        message: "generate an apple image",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-image-1"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      "https://relay.example.com/v1/images/generations",
      expect.objectContaining({ method: "POST" })
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      "https://relay.example.com/v1/chat/completions",
      expect.objectContaining({ method: "POST" })
    );
    expect(response.model).toBe("gpt-image-1");
    expect(response.error).toBeUndefined();
    expect(response.toolResults?.[0]?.content).toContain("https://cdn.example.com/generated/apple");
  });

  it("converts inline SVG code text into a renderable image artifact", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        text: async () =>
          JSON.stringify({
            error: {
              message: 'images endpoint requires an image model, got "gpt-5.5"',
              type: "invalid_request_error"
            }
          })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
        },
        json: async () => ({
          choices: [
            {
              message: {
                content:
                  '当然，下面是一张“苹果”的 SVG 图片代码。你可以把它保存为 apple.svg。\n```svg\n<svg width="300" height="300"><path d="M150 85" fill="#e63946"/></svg>\n```'
              }
            }
          ]
        })
      });

    const response = await askConfiguredModel(
      {
        message: "生成一个苹果的图片",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(response.error).toBeUndefined();
    expect(response.toolResults).toHaveLength(1);
    expect(response.toolResults?.[0]?.content).toContain("Image: data:image/svg+xml;charset=utf-8,");
    expect(decodeURIComponent(response.toolResults?.[0]?.content ?? "")).toContain("<svg width=\"300\" height=\"300\">");
  });

  it("preserves text-only image fallback responses instead of replacing them with an artifact error", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        text: async () =>
          JSON.stringify({
            error: {
              message: 'images endpoint requires an image model, got "gpt-5.5"',
              type: "invalid_request_error"
            }
          })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
        },
        json: async () => ({
          choices: [
            {
              message: {
                content: "I could not create a binary image, but this is the exact model response."
              }
            }
          ]
        })
      });

    const response = await askConfiguredModel(
      {
        message: "generate an apple image",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(response.error).toBeUndefined();
    expect(response.text).toBe("I could not create a binary image, but this is the exact model response.");
    expect(response.toolResults).toEqual([]);
  });

  it("routes image prompts for multimodal Responses API models through responses", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        output: [
          {
            content: [
              {
                type: "output_text",
                text: "Here is an apple image:\n![apple](https://cdn.example.com/generated/apple)"
              }
            ]
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "给我一张苹果图片",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example.com/v1/responses",
      expect.objectContaining({ method: "POST" })
    );
    expect(response.error).toBeUndefined();
    expect(response.toolResults?.[0]?.content).toContain("https://cdn.example.com/generated/apple");
  });

  it("extracts images from multimodal Responses API content parts", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        output: [
          {
            content: [
              {
                type: "output_text",
                text: "Here is an apple image."
              },
              {
                type: "image_url",
                image_url: {
                  url: "https://cdn.example.com/generated/apple"
                }
              }
            ]
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "describe the generated apple image",
        locale: "en",
        config: {
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-5.5"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.openai.com/v1/responses",
      expect.objectContaining({ method: "POST" })
    );
    expect(response.error).toBeUndefined();
    expect(response.text).toContain("Here is an apple image");
    expect(response.toolResults?.[0]?.content).toContain("https://cdn.example.com/generated/apple");
  });

  it("extracts base64 image generation call results from multimodal chat responses", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        choices: [
          {
            message: {
              content: [
                {
                  type: "text",
                  text: "Here is an apple image."
                },
                {
                  type: "image_generation_call",
                  result: "iVBORw0KGgo="
                }
              ]
            }
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "generate an apple image through chat",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.error).toBeUndefined();
    expect(response.toolResults?.[0]?.content).toContain("data:image/png;base64,iVBORw0KGgo=");
  });

  it("extracts relay image payloads that use image and base64 fields", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        output: [
          {
            type: "image",
            image: {
              base64: "iVBORw0KGgo=",
              media_type: "image/png"
            },
            prompt: "apple"
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "generate an apple image",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.error).toBeUndefined();
    expect(response.text).toContain("Image generated");
    expect(response.toolResults?.[0]?.content).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(response.toolResults?.[0]?.content).toContain("Prompt: apple");
  });

  it("extracts relay video payloads as generated tool results", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null)
      },
      json: async () => ({
        output: [
          {
            type: "video",
            video: {
              url: "https://cdn.example.com/generated/apple.mp4"
            },
            prompt: "apple video"
          }
        ]
      })
    });

    const response = await askConfiguredModel(
      {
        message: "generate an apple video",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.error).toBeUndefined();
    expect(response.text).toContain("Video generated");
    expect(response.toolResults).toEqual([
      expect.objectContaining({
        label: expect.stringContaining("Generated video"),
        content: expect.stringContaining("Video: https://cdn.example.com/generated/apple.mp4")
      })
    ]);
    expect(response.toolResults?.[0]?.content).toContain("Prompt: apple video");
  });

  it("accepts binary image responses as generated tool results", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === "content-type" ? "image/png" : null)
      },
      arrayBuffer: async () => bytes.buffer
    });

    const response = await askConfiguredModel(
      {
        message: "generate an apple image",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "image-model"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response.error).toBeUndefined();
    expect(response.text.toLowerCase()).toContain("image");
    expect(response.toolResults).toEqual([
      expect.objectContaining({
        label: expect.stringContaining("Generated image"),
        content: expect.stringContaining("data:image/png;base64,iVBORw==")
      })
    ]);
  });

  it("never sends a normal greeting to a dedicated image model", async () => {
    const fetchImpl = vi.fn();

    const response = await askConfiguredModel({
      message: "你好",
      locale: "zh",
      config: {
        baseUrl: "https://relay.example.com/v1",
        model: "gpt-image-2"
      }
    }, {
      env: {},
      fetchImpl: fetchImpl as never
    });

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-image-2",
      error: "model_capability_mismatch"
    });
    expect(response.text).toContain("文本能力");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("extracts OpenAI-compatible provider error messages", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      statusText: "Service Unavailable",
      text: async () =>
        JSON.stringify({
          error: {
            message: "No available compatible accounts",
            type: "api_error"
          }
        })
    });

    const response = await askConfiguredModel(
      {
        message: "hello",
        locale: "en",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-4o-mini"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-4o-mini",
      error: "provider_error"
    });
    expect(response.text).toContain("AI service returned 503");
    expect(response.text).toContain("No available compatible accounts");
    expect(response.text).toContain("type: api_error");
    expect(response.text).not.toContain("{\"error\"");
  });

  it("explains relay upstream authentication failures with actionable diagnostics", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      statusText: "Bad Gateway",
      text: async () =>
        JSON.stringify({
          error: {
            message: "Upstream authentication failed, please contact administrator",
            type: "upstream_error"
          }
        })
    });

    const response = await askConfiguredModel(
      {
        message: "hello",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-5.5",
      error: "provider_error"
    });
    expect(response.text).toContain("AI 服务返回 502");
    expect(response.text).toContain("中转站已收到请求");
    expect(response.text).toContain("上游模型认证失败");
    expect(response.text).toContain("API Key");
    expect(response.text).toContain("upstream_error");
  });

  it("explains insufficient balance failures without hiding the provider code", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: "Forbidden",
      text: async () =>
        JSON.stringify({
          error: {
            message: "Insufficient account balance",
            code: "INSUFFICIENT_BALANCE"
          }
        })
    });

    const response = await askConfiguredModel(
      {
        message: "生成一个苹果的图片",
        locale: "zh",
        config: {
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-5.5",
          apiKey: "relay-key"
        }
      },
      {
        env: {},
        fetchImpl: fetchImpl as never
      }
    );

    expect(response).toMatchObject({
      configured: true,
      model: "gpt-5.5",
      error: "provider_error"
    });
    expect(response.text).toContain("AI 服务返回 403");
    expect(response.text).toContain("账户余额不足");
    expect(response.text).toContain("充值");
    expect(response.text).toContain("INSUFFICIENT_BALANCE");
  });
});
