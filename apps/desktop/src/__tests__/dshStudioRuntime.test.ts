import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm';

const { runDshSession, dshThinkingLevel } = await import(new URL('../../scripts/agent/dsh/runtime.mjs', import.meta.url).href);
const directories: string[] = [];
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
function text(value: string): StreamChunk[] {
  return [{ type: 'block-start', index: 0, blockType: 'text' }, { type: 'block-end', index: 0, block: { type: 'text', text: value } }, { type: 'finish', reason: { kind: 'stop' } }];
}
function call(name: string, args: object): StreamChunk[] {
  return [{ type: 'block-start', index: 0, blockType: 'tool-call' }, { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call-1' as never, name, arguments: JSON.stringify(args) } }, { type: 'finish', reason: { kind: 'tool-calls' } }];
}
class ScriptedAdapter extends LlmAdapter {
  requests: GenerateOptions[] = [];
  constructor(private script: StreamChunk[][]) { super(); }
  async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: model, reasoning: { efforts: ['off', 'low', 'high', 'max'].map(id => ({ id: id as never, name: id })), defaultEffort: 'high' as never } };
  }
  async *stream(options: GenerateOptions) {
    this.requests.push(options);
    const response = this.script.shift();
    if (!response) throw Error('Unexpected inference');
    yield* response;
  }
}
const defaults = { model: { provider: 'deepseek', id: 'deepseek-flash', baseUrl: 'https://api.deepseek.com' }, systemPrompt: 'Studio system instructions', prompt: '查看节点', tools: [], cwd: process.cwd() };

describe('embedded DeepSeek Harness kernel', () => {
  it('runs the actual dsh loop with only supplied Studio tools, exact model and normalized thinking', async () => {
    const adapter = new ScriptedAdapter([call('studio_read', { nodeId: 'n1' }), text('已读取节点')]);
    const execute = vi.fn(async (_id, params) => ({ content: [{ type: 'text', text: JSON.stringify(params) }] }));
    const result = await runDshSession({ ...defaults, adapter, thinkingLevel: 'medium', tools: [{ name: 'studio_read', description: 'Read one node', parameters: { type: 'object', properties: { nodeId: { type: 'string' } }, required: ['nodeId'], additionalProperties: false }, execute }] });
    expect(result).toEqual({ text: '已读取节点', thinkingLevel: 'high' });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][1]).toEqual({ nodeId: 'n1' });
    expect(adapter.requests).toHaveLength(2);
    expect(adapter.requests[0].model).toBe('deepseek-flash');
    expect(adapter.requests[0].reasoningEffort).toBe('high');
    expect(adapter.requests[0].tools?.map(tool => tool.name)).toEqual(['studio_read']);
    expect(JSON.stringify(adapter.requests[1].messages)).toContain('n1');
  });

  it('persists and resumes one project session with its tool history and applies the next selected model', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'studio-dsh-session-')); directories.push(directory);
    const first = new ScriptedAdapter([text('记住这份剧本')]);
    await runDshSession({ ...defaults, adapter: first, sessionDirectory: directory });
    const second = new ScriptedAdapter([text('继续处理')]);
    await runDshSession({ ...defaults, adapter: second, model: { ...defaults.model, id: 'deepseek-v4-pro' }, prompt: '继续', sessionDirectory: directory });
    expect(second.requests[0].model).toBe('deepseek-v4-pro');
    expect(JSON.stringify(second.requests[0].messages)).toContain('记住这份剧本');
    const marker = await readFile(path.join(directory, 'dsh', 'active-session'), 'utf8');
    expect(marker).toMatch(/^studio-/);
    expect(await readdir(path.join(directory, 'dsh', 'sessions'))).not.toHaveLength(0);
  });

  it('rejects failed or truncated model turns even when partial text was emitted', async () => {
    const adapter = new ScriptedAdapter([[...text('部分方案').slice(0, -1), { type: 'finish', reason: { kind: 'max-tokens' } }]]);
    await expect(runDshSession({ ...defaults, adapter })).rejects.toThrow('DSH_RUNTIME_ERROR');
  });

  it('never registers a shell or external tools when they were not supplied', async () => {
    const adapter = new ScriptedAdapter([text('你好')]);
    await runDshSession({ ...defaults, adapter });
    expect(adapter.requests[0].tools ?? []).toEqual([]);
    expect(dshThinkingLevel('xhigh')).toBe('max');
    expect(dshThinkingLevel('off')).toBe('off');
    expect(dshThinkingLevel('auto')).toBe('auto');
  });

  it('admits a supplied screenshot as a durable DSH image attachment for multimodal review', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'studio-dsh-attachments-')); directories.push(directory);
    const adapter = new ScriptedAdapter([text('截图中可见镜头偏低')]);
    const onePixelPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const result = await runDshSession({ ...defaults, adapter, attachmentDirectory: directory, images: [onePixelPng], prompt: '复核当前建模截图' });
    expect(result.text).toContain('截图');
    expect(JSON.stringify(adapter.requests[0].messages)).toContain('image');
    expect(await readdir(path.join(directory, 'dsh-home', 'attachments', 'v1', 'objects'))).not.toHaveLength(0);
  });

  it('uses the actual official DSH Messages adapter with the selected model, credential and thinking parameters', async () => {
    const fetchMock = vi.fn(async () => {
      const events = [
        { type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: 'deepseek-flash', content: [], usage: { input_tokens: 10, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '官方适配器已验证' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } },
        { type: 'message_stop' }
      ];
      return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(runDshSession({ ...defaults, apiKey: 'unit-deepseek-key', thinkingLevel: 'off' })).resolves.toMatchObject({ text: '官方适配器已验证', thinkingLevel: 'off' });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect(new Headers(options.headers).get('x-api-key')).toBe('unit-deepseek-key');
    expect(JSON.parse(String(options.body))).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'disabled' } });
  });
  it('sends new image bytes through the official adapter on every resumed visual review', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'studio-dsh-rounds-')); directories.push(directory);
    vi.stubEnv('DSH_HOME', directory);
    const uploaded: Array<{ id: string; bytes: string }> = [];
    const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
      if (String(url).endsWith('/files')) {
        const file = (options.body as FormData).get('file') as File;
        const id = `file_${uploaded.length + 1}`;
        uploaded.push({ id, bytes: Buffer.from(await file.arrayBuffer()).toString('base64') });
        return Response.json({ id, type: 'file', mime_type: file.type, size_bytes: file.size, filename: file.name, created_at: new Date().toISOString() });
      }
      const events = [
        { type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: 'deepseek-flash', content: [], usage: { input_tokens: 10, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '已查看当前截图' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } },
        { type: 'message_stop' }
      ];
      return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const images = ['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNg+M8AAAICAQB7CYF4AAAAAElFTkSuQmCC'];
    for (const [i, data] of images.entries()) await runDshSession({ ...defaults, apiKey: 'test-only', sessionDirectory: directory, attachmentDirectory: directory, images: [`data:image/png;base64,${data}`], prompt: `第${i + 1}轮复核` });
    const messages = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/messages'));
    expect(messages).toHaveLength(2);
    expect(uploaded).toHaveLength(2);
    expect(new Set(uploaded.map(image => image.bytes)).size).toBe(2);
    const bodies = messages.map(([, options]) => JSON.parse(String(options.body)));
    for (const [i, body] of bodies.entries()) {
      const currentUser = body.messages.findLast((message: any) => message.role === 'user');
      expect(currentUser.content).toContainEqual(expect.objectContaining({ type: 'image', source: { type: 'file', file_id: uploaded[i].id } }));
    }
    expect(JSON.stringify(bodies[1].messages)).toContain('已查看当前截图');
  });

});
