import { describe, expect, it, vi } from "vitest";
import { createOpenAiCompatibleProviderManifest, createMiniMaxTtsProviderManifest, createSeedanceProviderManifest, findMediaProviderTemplate } from "@jarvis/runtime/videoStudio/providerHub";
import { createMemorySecretStore } from "../videoStudioSecrets";
import {
  createMemoryVideoStudioProviderStore,
  createVideoStudioService,
  providerConnectionForExecution
} from "../videoStudioService";

const NOW = "2026-07-10T00:00:00.000Z";

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" }
  });
}

describe("video studio desktop service", () => {
  it("probes the live directory once without changing model approvals, catalog or secrets", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({data:[{id:"remote-a"}]}))
      .mockResolvedValueOnce(new Response("private", {status:401}))
      .mockResolvedValueOnce(new Response("private", {status:429}))
      .mockRejectedValueOnce(Error("private")).mockResolvedValueOnce(json({data:[]}));
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({ secrets:createMemorySecretStore(), providerStore, fetchImpl });
    const preset = findMediaProviderTemplate("deepseek-text")!;
    const config = { name:"Test", templateId:preset.id, baseUrl:preset.baseUrl, manifest:preset.createManifest() };
    await service.saveProviderConnection({...config,id:"text",discoveryMode:"remote",apiKey:"private"});
    await service.saveProviderConnection({...config,id:"manual",discoveryMode:"manual",manualModelIds:["test"]});
    const save = vi.spyOn(providerStore,"save");
    await expect(service.probeProvider("../text")).rejects.toThrow();
    await expect(service.probeProvider("manual")).resolves.toMatchObject({state:"unsupported"});
    expect(fetchImpl).not.toHaveBeenCalled();
    const pair = await Promise.all([service.probeProvider("text"),service.probeProvider("text")]);
    expect(pair[0]).toEqual({state:"ok",count:1,elapsedMs:expect.any(Number)});
    expect(pair[1]).toEqual(pair[0]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    for(const state of ["credentials","limited","failed","empty"]) {
      expect(await service.probeProvider("text")).toEqual({state,elapsedMs:expect.any(Number)});
    }
    vi.useFakeTimers();
    try {
      fetchImpl.mockImplementationOnce(()=>new Promise(()=>{}));
      const result = service.probeProvider("text");
      await vi.advanceTimersByTimeAsync(8001);
      expect(await result).toMatchObject({state:"timeout"});
    } finally {vi.useRealTimers();}
    expect(save).not.toHaveBeenCalled();
    expect(await service.listModels("text")).toEqual([]);
  });

  it.each(['vidu','jimeng','kling','minimax-text','minimax-image','minimax-h3','minimax-tts','jimeng-image','jimeng-video','wan27-i2v','wan27-t2v'])('seeds %s once and preserves selected models and decisions on key changes', async templateId => {
    const fetchImpl = vi.fn();
    const service = createVideoStudioService({ secrets: createMemorySecretStore(), providerStore: createMemoryVideoStudioProviderStore(), fetchImpl });
    const preset = findMediaProviderTemplate(templateId)!;
    const config = { id:'test', name:preset.label, baseUrl:preset.baseUrl, templateId, manifest:preset.createManifest(), discoveryMode:preset.defaultDiscoveryMode };
    await service.saveProviderConnection({...config, manualModelIds:[]});
    await service.saveProviderConnection(config);
    const models = await service.listModels(config.id);
    expect(models.length).toBeGreaterThan(0);
    expect(models.map(m => m.remoteId)).toEqual(preset.defaultModelIds);
    expect(models.every(m => m.capabilities.some(c => c.operationId && !c.verified))).toBe(true);
    const first = models[0], cap = first.capabilities.find(c => c.operationId)!;
    await service.setModelCapabilityStatus(config.id,first.remoteId,cap.id,'confirmed');
    await service.saveProviderConnection({...config,manualModelIds:[first.remoteId]});
    await service.saveProviderConnection({...config, ...(templateId.startsWith('jimeng') ? {} : {apiKey:'test-only'})});
    const saved = await service.listModels(config.id);
    expect(saved.map(m => m.remoteId)).toEqual([first.remoteId]);
    expect(saved[0].capabilities).toContainEqual(expect.objectContaining({id:cap.id,verified:true}));
    await service.saveProviderConnection({...config,includePresetModels:true});
    const expanded = await service.listModels(config.id);
    expect(expanded.map(m => m.remoteId)).toEqual(preset.defaultModelIds);
    expect(expanded[0]).toEqual(saved[0]);
    expect(expanded.slice(1).every(m => m.capabilities.every(c => !c.verified))).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('retains explicit decisions across discovery of matching operations and protects the catalog from empty responses', async () => {
    const rows = {data:[{id:'deepseek-flash'},{id:'deepseek-v4-pro'}]};
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json(rows)).mockResolvedValueOnce(json(rows)).mockResolvedValueOnce(json({data:[]}));
    const service = createVideoStudioService({ secrets: createMemorySecretStore(), providerStore: createMemoryVideoStudioProviderStore(), fetchImpl });
    const preset = findMediaProviderTemplate('deepseek-text')!;
    await service.saveProviderConnection({id:'text',name:'text',templateId:preset.id,baseUrl:preset.baseUrl,manifest:preset.createManifest(),discoveryMode:'remote'});
    await service.discoverModels('text');
    await service.setModelCapabilityStatus('text','deepseek-flash','chat.completions','confirmed');
    await service.setModelCapabilityStatus('text','deepseek-v4-pro','chat.completions','rejected');
    const fresh = await service.discoverModels('text');
    expect(fresh.map(m => m.capabilities[0].status)).toEqual(['confirmed','rejected']);
    await expect(service.discoverModels('text')).rejects.toThrow();
    expect(await service.listModels('text')).toEqual(fresh);
  });

  it("routes duplicate GPT model IDs by connection and exposes only the chosen credential to the host worker", async () => {
    const service = createVideoStudioService({ secrets: createMemorySecretStore(), providerStore: createMemoryVideoStudioProviderStore(), fetchImpl: vi.fn() });
    for (const [id,templateId,baseUrl] of [["a","openai-gpt","https://api.openai.com/v1"],["b","openai-text","https://relay.example/v1"]]) {
      await service.saveProviderConnection({id,templateId,name:id,baseUrl,apiKey:"dummy-"+id,discoveryMode:"manual",
        manifest:findMediaProviderTemplate(templateId)!.createManifest(),manualModelIds:["gpt-demo"]});
      await service.setModelCapabilityStatus(id, 'gpt-demo', 'chat.completions', 'confirmed');
    }
    const catalog=await service.getGptAgentConnections();
    expect(catalog.map(c=>[c.provider,c.api])).toEqual([["studio-api-a","openai-responses"],["studio-api-b","openai-completions"]]);
    expect(JSON.stringify(catalog)).not.toContain("dummy-");
    const bound=await service.getGptAgentConnections("studio-api-b");
    expect(bound[0].apiKey).toBeUndefined(); expect(bound[1].apiKey).toBe("dummy-b");
    await expect(service.saveProviderConnection({id:"a",name:"spoof",baseUrl:"https://relay.example/v1"})).rejects.toThrow();
    await service.setProviderCredentialEnabled("b","primary",false);
    expect((await service.getGptAgentConnections("studio-api-b")).map(c=>c.provider)).toEqual(["studio-api-a"]);
  });
  it("reads Cindy-shaped catalogs for a keyless local model server and filters embedding models from Agent", async () => {
    const fixture = vi.fn<typeof fetch>(async () => json({models:[{key:"local-chat",name:"Local Chat",input_modalities:["text","image"],supported_efforts:["low","high"],contextWindow:200000,max_output_tokens:4096},{id:"text-embedding-3-small"}]}));
    const service=createVideoStudioService({secrets:createMemorySecretStore(),providerStore:createMemoryVideoStudioProviderStore(),fetchImpl:fixture});
    const preset=findMediaProviderTemplate("cindy-lmstudio")!;
    await service.saveProviderConnection({id:"local",name:preset.label,templateId:preset.id,baseUrl:preset.baseUrl,
      allowPrivateNetwork:true,agentProtocol:preset.agentProtocol,discoveryMode:"remote",manifest:preset.createManifest()});
    expect(await service.discoverModels("local")).toHaveLength(2);
    expect(await service.getGptAgentConnections()).toEqual([]);
    await service.setModelCapabilityStatus('local', 'local-chat', 'chat.completions', 'confirmed');
    expect(await service.getGptAgentConnections("studio-api-local")).toMatchObject([{models:["local-chat"],api:"openai-completions",modelMetadata:{'local-chat':{input:['text','image'],reasoning:true,contextWindow:200000,maxTokens:4096}}}]);
    expect(new Headers(fixture.mock.calls[0][1]?.headers).has("authorization")).toBe(false);
  });
  it("uses Anthropic credentials on the selected catalog request",async()=>{
    const fixture=vi.fn<typeof fetch>(async()=>json({data:[{id:"claude-test",display_name:"Claude Test"}]}));
    const service=createVideoStudioService({secrets:createMemorySecretStore(),providerStore:createMemoryVideoStudioProviderStore(),fetchImpl:fixture});
    const preset=findMediaProviderTemplate("cindy-anthropic-api")!;
    await service.saveProviderConnection({id:"claude",name:preset.label,templateId:preset.id,baseUrl:preset.baseUrl,
      apiKey:"test-credential",agentProtocol:preset.agentProtocol,discoveryMode:"remote",manifest:preset.createManifest()});
    await service.discoverModels("claude");
    const [endpoint,init]=fixture.mock.calls[0];
    expect(endpoint).toBe("https://api.anthropic.com/v1/models");
    expect(new Headers(init?.headers).get("x-api-key")).toBe("test-credential");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    await service.setModelCapabilityStatus('claude', 'claude-test', 'chat.completions', 'confirmed');
    expect(await service.getGptAgentConnections()).toMatchObject([{models:["claude-test"],api:"anthropic-messages"}]);
  });
  it("persists provider template identity with the local account configuration", async () => {
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({ secrets: createMemorySecretStore(), providerStore, fetchImpl: vi.fn<typeof fetch>(), now: () => NOW });
    const saved = await service.saveProviderConnection({ id: "ark", name: "Ark Seedance", templateId: "seedance", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", discoveryMode: "remote", manifest: createSeedanceProviderManifest(), apiKey: "test-key" });
    expect(saved.templateId).toBe("seedance");
    expect((await providerStore.load()).connections[0].templateId).toBe("seedance");
    expect((await service.listProviderConnections())[0].templateId).toBe("seedance");
  });
  it("recognizes legacy local accounts from their stored protocol manifest", async () => {
    const manifest = { ...createSeedanceProviderManifest(), id: "connection_ark" };
    const providerStore = createMemoryVideoStudioProviderStore({
      version: 1,
      connections: [{ schemaVersion: "jarvis.provider-profile.v2", id: "ark", name: "Ark Seedance", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", manifestId: manifest.id, approvedOrigins: ["https://ark.cn-beijing.volces.com"], allowPrivateNetwork: false, fixedHeaders: {}, fixedQuery: {}, discoveryMode: "remote", credentials: [] }],
      manifests: [manifest], models: []
    });
    const service = createVideoStudioService({ secrets: createMemorySecretStore(), providerStore, fetchImpl: vi.fn<typeof fetch>(), now: () => NOW });
    expect((await service.listProviderConnections())[0].templateId).toBe("seedance");
  });
  it("marks enabled credentials as blocked when their encrypted value is missing", async () => {
    const providerStore = createMemoryVideoStudioProviderStore({
      version: 1,
      connections: [{
        schemaVersion: "jarvis.provider-profile.v2",
        id: "chat",
        name: "DeepSeek",
        baseUrl: "https://api.deepseek.com",
        templateId: "deepseek-text",
        manifestId: "deepseek-official-text",
        approvedOrigins: ["https://api.deepseek.com"],
        allowPrivateNetwork: false,
        fixedHeaders: {},
        fixedQuery: {},
        discoveryMode: "remote",
        credentials: [{ alias: "primary", secretRef: "secret:missing", enabled: true, health: { status: "unknown", failureCount: 0 } }]
      }],
      manifests: [],
      models: []
    });
    const service = createVideoStudioService({ providerStore, secrets: createMemorySecretStore(), fetchImpl: vi.fn<typeof fetch>(), now: () => NOW });
    expect((await service.listProviderConnections())[0].credentials[0]).toMatchObject({ enabled: true, health: { status: "blocked", failureCount: 1 } });
  });
  it("saves manual model IDs as unverified candidates without requesting a model directory", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({ secrets: createMemorySecretStore(), providerStore, fetchImpl, now: () => NOW });
    const input = { id: "speech", name: "Speech", baseUrl: "https://api.minimaxi.com", discoveryMode: "manual" as const, manifest: createMiniMaxTtsProviderManifest(), manualModelIds: [" account-speech-id ", "account-speech-id"] };
    await service.saveProviderConnection(input);
    const models = await service.listModels("speech");
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ remoteId: "account-speech-id", capabilities: [{ id: "audio.tts", verified: false, status: "suggested", operationId: "audio.tts" }] });
    expect(fetchImpl).not.toHaveBeenCalled();
    await service.saveProviderConnection({ ...input, manualModelIds: undefined });
    expect((await service.listModels("speech")).map(model => model.remoteId)).toEqual(["account-speech-id"]);
    await service.saveProviderConnection({ ...input, manualModelIds: ["another-model"] });
    expect((await service.listModels("speech")).map(model => model.remoteId)).toEqual(["another-model"]);
    await service.setModelCapabilityStatus("speech", "another-model", "audio.tts", "confirmed");
    expect((await service.listModels("speech"))[0].capabilities[0].verified).toBe(true);
  });

  it("keeps confirmed models when a connection is renamed or its key is updated", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets: createMemorySecretStore(),
      providerStore,
      fetchImpl,
      now: () => NOW
    });
    const input = {
      id: "chat",
      name: "Chat",
      baseUrl: "https://api.example/v1",
      discoveryMode: "manual" as const,
      manifest: createOpenAiCompatibleProviderManifest(),
      manualModelIds: ["chat-model"]
    };

    await service.saveProviderConnection(input);
    await service.setModelCapabilityStatus("chat", "chat-model", "image.generate", "confirmed");
    await service.saveProviderConnection({ ...input, name: "Renamed", apiKey: "new-key", manualModelIds: undefined });

    const preserved = (await service.listModels("chat"))[0].capabilities.find(capability => capability.id === "image.generate");
    expect(preserved).toMatchObject({ verified: true, status: "confirmed" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("invalidates confirmed model capabilities when the API changes", async () => {
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets: createMemorySecretStore(),
      providerStore,
      fetchImpl: vi.fn<typeof fetch>(),
      now: () => NOW
    });
    const manifest = createOpenAiCompatibleProviderManifest();
    await service.saveProviderConnection({
      id: "chat",
      name: "Chat",
      baseUrl: "https://api.example/v1",
      discoveryMode: "manual",
      manifest,
      manualModelIds: ["chat-model"]
    });
    await service.setModelCapabilityStatus("chat", "chat-model", "image.generate", "confirmed");

    await service.saveProviderConnection({
      id: "chat",
      name: "Chat",
      baseUrl: "https://api.other.example/v1",
      discoveryMode: "manual",
      manifest
    });

    const invalidated = (await service.listModels("chat"))[0].capabilities.find(capability => capability.id === "image.generate");
    expect(invalidated).toMatchObject({ verified: false, status: "suggested" });
  });

  it("keeps a blank key update unchanged and makes a replacement key primary", async () => {
    const secrets = createMemorySecretStore({ createId: (() => {
      let index = 0;
      return () => `provider-${++index}`;
    })() });
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({ secrets, providerStore, fetchImpl: vi.fn<typeof fetch>(), now: () => NOW });
    const input = {
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      manifest: createOpenAiCompatibleProviderManifest(),
      apiKey: "first-key"
    };
    await service.saveProviderConnection(input);
    await service.addProviderCredential({ connectionId: "relay", alias: "backup", apiKey: "backup-key" });
    await service.saveProviderConnection({ ...input, apiKey: undefined });

    let profile = (await providerStore.load()).connections[0];
    expect(profile.credentials.map(credential => credential.alias)).toEqual(["primary", "backup"]);
    expect(await secrets.get(profile.credentials[0].secretRef)).toBe("first-key");

    await service.saveProviderConnection({ ...input, apiKey: "replacement-key" });
    profile = (await providerStore.load()).connections[0];
    expect(profile.credentials.map(credential => credential.alias)).toEqual(["primary", "backup"]);
    expect(await secrets.get(profile.credentials[0].secretRef)).toBe("replacement-key");
    expect(providerConnectionForExecution(profile).secretRef).toBe(profile.credentials[0].secretRef);
  });

  it("rejects accidental API keys in manual model IDs before persisting credentials", async () => {
    const secrets = createMemorySecretStore();
    const setSecret = vi.spyOn(secrets, "set");
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({ secrets, providerStore, fetchImpl: vi.fn<typeof fetch>() });
    await expect(service.saveProviderConnection({ id: "speech", name: "Speech", baseUrl: "https://api.minimaxi.com", discoveryMode: "manual", manifest: createMiniMaxTtsProviderManifest(), manualModelIds: ["sk-not-a-model"], apiKey: "test-key" })).rejects.toThrow("not API keys");
    expect(setSecret).not.toHaveBeenCalled();
    expect((await providerStore.load()).connections).toEqual([]);
  });

  it("rejects provider model caches that contain credential-shaped metadata", () => {
    expect(() => createMemoryVideoStudioProviderStore({
      version: 1,
      connections: [],
      manifests: [],
      models: [{
        connectionId: "relay",
        remoteId: "gpt-image-2",
        displayName: "GPT Image 2",
        rawMetadata: { apiKey: "sk-should-never-be-cached" },
        capabilities: [],
        discoveredAt: NOW
      }]
    })).toThrow(/credential|sensitive/i);
  });

  it("returns only credential metadata while two keys remain independently controllable", async () => {
    const ids = ["provider_relay_chat_primary", "provider_relay_image_backup"];
    const secrets = createMemorySecretStore({ createId: () => ids.shift()! });
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets,
      providerStore,
      fetchImpl: vi.fn<typeof fetch>(),
      now: () => NOW
    });

    const saved = await service.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      manifest: createOpenAiCompatibleProviderManifest(),
      allowPrivateNetwork: false
    });
    await service.addProviderCredential({
      connectionId: "relay",
      alias: "chat-primary",
      apiKey: "test-chat-key"
    });
    await service.addProviderCredential({
      connectionId: "relay",
      alias: "image-backup",
      apiKey: "test-image-key"
    });
    const disabled = await service.setProviderCredentialEnabled("relay", "image-backup", false);

    expect(saved.credentials).toEqual([]);
    expect(disabled.credentials).toEqual([
      expect.objectContaining({ alias: "chat-primary", enabled: true }),
      expect.objectContaining({ alias: "image-backup", enabled: false })
    ]);
    expect(JSON.stringify(disabled)).not.toMatch(/apiKey|secretRef|test-chat-key|test-image-key/);
    expect(await secrets.get("secret:provider_relay_chat_primary")).toBe("test-chat-key");
    expect(await secrets.get("secret:provider_relay_image_backup")).toBe("test-image-key");
    expect(JSON.stringify(await providerStore.load())).not.toMatch(/test-chat-key|test-image-key/);
  });

  it("deletes every encrypted credential with its provider connection", async () => {
    const ids = ["provider_relay_primary", "provider_relay_backup"];
    const secrets = createMemorySecretStore({ createId: () => ids.shift()! });
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets,
      providerStore,
      fetchImpl: vi.fn<typeof fetch>()
    });
    await service.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      manifest: createOpenAiCompatibleProviderManifest()
    });
    await service.addProviderCredential({ connectionId: "relay", alias: "primary", apiKey: "test-primary" });
    await service.addProviderCredential({ connectionId: "relay", alias: "backup", apiKey: "test-backup" });

    await service.deleteProviderConnection("relay");

    expect(await secrets.get("secret:provider_relay_primary")).toBeUndefined();
    expect(await secrets.get("secret:provider_relay_backup")).toBeUndefined();
  });

  it("resolves General chat from the confirmed provider catalog without exposing routing secrets", async () => {
    const secrets = createMemorySecretStore({ createId: () => "provider_relay_primary" });
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets,
      providerStore,
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(json({ data: [{ id: "chat-flex" }] })),
      now: () => NOW
    });
    await service.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "test-chat-key",
      manifest: findMediaProviderTemplate('deepseek-text')!.createManifest()
    });
    await service.discoverModels("relay");
    await service.setModelCapabilityStatus("relay", "chat-flex", "chat.completions", "confirmed");

    const route = await service.resolveModelRoute({
      workspace: "general_agent",
      purpose: "general.reply",
      requiredCapabilities: ["chat.completions", "responses"]
    });

    expect(route.decision.selected).toMatchObject({ modelId: "chat-flex", connectionId: "relay" });
    expect(route.config).toEqual({
      baseUrl: "https://relay.example/v1",
      model: "chat-flex",
      apiKey: "test-chat-key"
    });
    expect(JSON.stringify(route.decision)).not.toMatch(/apiKey|secretRef|test-chat-key/);
  });

  it("discovers and persists every model exposed by an OpenAI-compatible relay", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({
      data: [
        { id: "gpt-image-2", name: "GPT Image 2", apiKey: "echoed-secret" },
        { id: "video-pro", name: "Video Pro" },
        { id: "custom-chat", name: "Custom Chat" }
      ]
    }));
    const secrets = createMemorySecretStore({ createId: () => "provider_relay" });
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets,
      providerStore,
      fetchImpl,
      now: () => NOW
    });
    await service.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-sensitive",
      manifest: createOpenAiCompatibleProviderManifest(),
      allowPrivateNetwork: false
    });

    const models = await service.discoverModels("relay");

    expect(models.map(model => model.remoteId)).toEqual(["gpt-image-2", "video-pro", "custom-chat"]);
    expect(models[0].capabilities).toContainEqual(expect.objectContaining({
      id: "image.generate",
      verified: false,
      status: "suggested",
      operationId: "image.generate"
    }));
    expect(await service.listModels("relay")).toEqual(models);
    const confirmed = await service.setModelCapabilityStatus(
      "relay",
      "gpt-image-2",
      "image.generate",
      "confirmed"
    );
    expect(confirmed.capabilities).toContainEqual(expect.objectContaining({
      id: "image.generate",
      verified: true,
      status: "confirmed",
      source: "manual"
    }));
    expect(JSON.stringify(models)).not.toMatch(/sk-sensitive|echoed-secret/);
    expect(await service.listModels("relay")).toContainEqual(confirmed);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://relay.example/v1/models",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("validates provider configuration before storing a new secret", async () => {
    const secrets = {
      set: vi.fn(async () => "secret:provider_relay"),
      get: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined)
    };
    const service = createVideoStudioService({
      secrets,
      providerStore: createMemoryVideoStudioProviderStore(),
      fetchImpl: vi.fn<typeof fetch>()
    });

    await expect(service.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "not-a-provider-url",
      apiKey: "sk-sensitive",
      manifest: createOpenAiCompatibleProviderManifest()
    })).rejects.toThrow();
    expect(secrets.set).not.toHaveBeenCalled();
  });

  it("restores the previous API key when provider catalog persistence fails", async () => {
    const secrets = createMemorySecretStore({ createId: () => "provider_relay" });
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets,
      providerStore,
      fetchImpl: vi.fn<typeof fetch>()
    });
    const manifest = createOpenAiCompatibleProviderManifest();
    await service.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-original",
      manifest
    });

    const failingService = createVideoStudioService({
      secrets,
      providerStore: {
        load: () => providerStore.load(),
        save: vi.fn().mockRejectedValue(new Error("disk full"))
      },
      fetchImpl: vi.fn<typeof fetch>()
    });

    await expect(failingService.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-rotated",
      manifest
    })).rejects.toThrow("disk full");
    expect(await secrets.get("secret:provider_relay")).toBe("sk-original");
  });

  it("restores a provider secret when deleting its catalog entry fails", async () => {
    const secrets = createMemorySecretStore({ createId: () => "provider_relay" });
    const providerStore = createMemoryVideoStudioProviderStore();
    const service = createVideoStudioService({
      secrets,
      providerStore,
      fetchImpl: vi.fn<typeof fetch>()
    });
    await service.saveProviderConnection({
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-original",
      manifest: createOpenAiCompatibleProviderManifest()
    });
    const failingService = createVideoStudioService({
      secrets,
      providerStore: {
        load: () => providerStore.load(),
        save: vi.fn().mockRejectedValue(new Error("disk full"))
      },
      fetchImpl: vi.fn<typeof fetch>()
    });

    await expect(failingService.deleteProviderConnection("relay")).rejects.toThrow("disk full");
    expect(await secrets.get("secret:provider_relay")).toBe("sk-original");
  });
});

it('routes the official Kling catalog by capability with one protected API key', async()=>{
  const secrets=createMemorySecretStore(), providerStore=createMemoryVideoStudioProviderStore();
  const service=createVideoStudioService({secrets,providerStore,fetchImpl:vi.fn()});
  const preset=findMediaProviderTemplate('kling')!;
  const input={id:'kling-test',name:preset.label,baseUrl:preset.baseUrl,templateId:'kling',manifest:preset.createManifest(),discoveryMode:preset.defaultDiscoveryMode,apiKey:'fake-test-key'};
  await expect(service.saveProviderConnection({...input,baseUrl:'https://wrong.example'})).rejects.toThrow('官方');
  await service.saveProviderConnection(input);
  expect(JSON.stringify(await providerStore.load())).not.toContain(input.apiKey);
  expect((await service.listModels(input.id)).map(m=>[m.remoteId,m.capabilities.map(c=>c.operationId)])).toEqual([
    ['kling-4.5-preview',['video.preview']],['kling-4.0',['video.generate']],['kling-4.0-flash',['video.flash']],['kling-image-4.0',['image.generate']]]);
});

it('adds Preview on request to a saved Kling connection without changing older capability decisions',async()=>{
  const {createKlingManifest}=await import('@jarvis/runtime/videoStudio/providerHub');
  const providerStore=createMemoryVideoStudioProviderStore();
  const service=createVideoStudioService({secrets:createMemorySecretStore(),providerStore,fetchImpl:vi.fn()});
  const preset=findMediaProviderTemplate('kling')!;
  const base={id:'old-kling',name:preset.label,baseUrl:preset.baseUrl,templateId:preset.id,discoveryMode:preset.defaultDiscoveryMode};
  await service.saveProviderConnection({...base,manifest:createKlingManifest(false),manualModelIds:['kling-4.0'],apiKey:'test-only'});
  await service.setModelCapabilityStatus(base.id,'kling-4.0','video.generate','confirmed');
  const [original]=await service.listModels(base.id);
  await service.saveProviderConnection({...base,includePresetModels:true});
  const models=await service.listModels(base.id);
  expect(models).toContainEqual(original);
  expect(models.find(m=>m.remoteId==='kling-4.5-preview')?.capabilities).toMatchObject([{operationId:'video.preview',verified:false}]);
  expect((await providerStore.load()).manifests[0].operations['video.preview'].requestAdapter).toBe('kling-preview');
});
