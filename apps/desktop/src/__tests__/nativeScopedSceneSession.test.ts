// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { portraitDraft,applyProjectPatch,createVideoStudioCapabilityRegistry, createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createPiStudioAgentService, locateSdk, type PiStudioScopedExecution } from '../agent/pi/agentService';
import { createPiSystemToolRegistry } from '../agent/tools/systemTools';

const project = () => createEmptyVideoProject({ id: 'native-scene', title: 'Native', prompt: 'scene', initialRevisionId: 'rev', createdAt: '2026-01-01T00:00:00Z' });
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const operations = ['inspect', 'execute', 'edit_source', 'execute', 'capture', 'accept', 'export', 'complete'];
const fields: Record<string, string[]> = { create_program: ['programJson'], wait: [], inspect: [], configure: ['renderConstraintsJson'], execute: [], edit_source: ['planHash', 'editsJson'], capture: [], accept: ['note'], export: [], complete: [] };
function scoped(execute: PiStudioScopedExecution['execute']): PiStudioScopedExecution {
  return { timeoutMs: 90000, maxToolCalls: 32, execute, tools: Object.entries(fields).map(([name, keys]) => ({ name: 'studio_scene_' + name, label: name, policy: 'read', availability: 'ready', parameters: { type: 'object', properties: Object.fromEntries(keys.map(key => [key, { type: 'string' }])), required: keys, additionalProperties: false } })) };
}
const resources: Array<() => Promise<unknown> | void> = [];
afterEach(async () => { for (const close of resources.splice(0).reverse()) await close(); });
async function fixture(mode: 'native' | 'host-only' = 'native') {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'native-scoped-scene-'));
  resources.push(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }));
  const workerPath = path.join(directory, 'worker.mjs');
  await writeFile(workerPath, `import {appendFile} from 'node:fs/promises'; await appendFile(${JSON.stringify(path.join(directory, 'spawns'))}, 'spawn\\n'); await import(${JSON.stringify(pathToFileURL(path.resolve('apps/desktop/scripts/agent/pi/worker.mjs')).href)});`);
  // The IPC fixtures supply their own worker or reject the request before spawning.
  // Only real Pi/Codex sessions need to discover and import the SDK.
  const sdkPath = mode === 'native' ? await locateSdk() : workerPath;
  return { directory, workerPath, sdkPath, nodeExecutable: process.execPath };
}
function listen(server: Server): Promise<number> {
  resources.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
}

describe('host-scoped native scene tool loop (real SDK/app-server, local fake model only)', () => {
  it.each(['pi', 'codex'] as const)('%s keeps source repair, three tool-result images and completion in one worker/session', async engine => {
    const options = await fixture();
    let source = Array.from({ length: 3000 }, (_, i) => i === 1499 ? 'broken_line = True' : `# unchanged source line ${i + 1}`).join('\n');
    const original = source;
    const edited = source.replace('broken_line = True', 'broken_line = False');
    let round = 0;
    const requests: any[] = [];
    const errors: unknown[] = [];
    const server = createServer(async (req, res) => {
      try {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString()); requests.push(body);
        expect(req.url).toBe('/v1/chat/completions');
        const names = body.tools.map((tool: any) => tool.function.name);
        expect(names.sort()).toEqual(['read', 'system_tools_catalog', ...Object.keys(fields).map(name => 'studio_scene_' + name)].sort());
        expect(JSON.stringify(body.messages[0])).not.toContain('system_workspace_get');
        const serialized = JSON.stringify(body.messages);
        if (round === 0) expect(serialized).not.toContain('data:image/');
        if (round === 1) expect(JSON.parse(body.messages.findLast((m: any) => m.role === 'tool').content).source).toBe(original);
        if (round === 2) expect(serialized).toContain('SCENE_COMPILE_FAILED');
        if (round === 3) expect(JSON.parse(body.messages.findLast((m: any) => m.role === 'tool').content).source).toBe(edited);
        if (round >= 5) {
          const urls: string[] = [];
          for (const message of body.messages) if (Array.isArray(message.content)) for (const part of message.content) if (part.type === 'image_url') urls.push(part.image_url.url);
          expect(urls).toEqual([png, png, png]);
          expect(serialized).toContain('capture-token');
        }
        const operation = operations[round];
        const args = operation === 'edit_source' ? { planHash: 'original-hash', editsJson: JSON.stringify([{ oldText: 'broken_line = True', newText: 'broken_line = False' }]) } : operation === 'accept' ? { note: 'All three rendered frames reviewed' } : {};
        const delta = operation ? { role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + round, type: 'function', function: { name: 'studio_scene_' + operation, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: '完成；这不是 JSON。' };
        round++;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: operation ? 'tool_calls' : 'stop' }]) res.write('data: ' + JSON.stringify({ id: 'reply_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
        res.end('data: [DONE]\n\n');
      } catch (error) { errors.push(error); res.writeHead(500).end(); }
    });
    const port = await listen(server);
    const globalExecute: string[] = [];
    const tools = createPiSystemToolRegistry({ system_state_get: async () => { globalExecute.push('global'); return {}; } });
    const service = createPiStudioAgentService({ ...options, tools, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'], modelMetadata: { 'gpt-5.4': { input: ['text', 'image'], contextWindow: 128000, maxTokens: 4096 } } }] });
    resources.push(() => service.dispose());
    const calls: string[] = [];
    const rounds: number[] = [];
    let completed = false;
    const reply = await service.ask({ requestId: 'native_' + engine, project: project(), request: 'Inspect and repair exactly one source line, render, review all three captures, accept, export and complete.', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, scoped(async (name, args, signal, context) => {
      rounds.push(context.modelRound);
      expect(signal.aborted).toBe(false); calls.push(name.replace('studio_scene_', ''));
      switch (name) {
        case 'studio_scene_inspect': return { planHash: 'original-hash', source };
        case 'studio_scene_execute': return source === original ? { status: 'failed', code: 'SCENE_COMPILE_FAILED', issues: [{ line: 1500, message: 'invalid scene source' }] } : { status: 'completed', jobId: 'render-local-fixture' };
        case 'studio_scene_edit_source':
          expect(args.planHash).toBe('original-hash');
          expect(JSON.parse(args.editsJson)).toEqual([{ oldText: 'broken_line = True', newText: 'broken_line = False' }]);
          expect(edited.split('\n').filter((line, i) => line !== original.split('\n')[i])).toHaveLength(1);
          source = edited; return { source, planHash: 'edited-hash' };
        case 'studio_scene_capture': return { imageDataUrls: [png, png, png], evidenceId: 'capture-token' };
        case 'studio_scene_accept': return { accepted: true };
        case 'studio_scene_export': return { artifactId: 'local-fixture-artifact' };
        case 'studio_scene_complete': completed = true; return { completed: true };
        default: throw Error('not scoped');
      }
    }));
    expect(errors).toEqual([]); expect(completed).toBe(true);
    expect(reply).toMatchObject({ engine, text: '完成；这不是 JSON。', provider: 'studio-local', model: 'gpt-5.4', toolCalls: 8 });
    expect(rounds).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rounds[5]).toBeGreaterThan(rounds[4]);
    expect(calls).toEqual(operations); expect(requests).toHaveLength(9); expect(globalExecute).toEqual([]);
    expect(await readFile(path.join(options.directory, 'spawns'), 'utf8')).toBe('spawn\n');
  }, 120000);

  it.each(['pi', 'codex'] as const)('%s reserves every model request before network and stops on budget, storage failure or cancellation', async engine => {
    for (const failure of ['budget', 'storage', 'cancel']) {
      const options = await fixture();
      let received = 0, calls = 0;
      const reserved: number[] = [];
      const errors: unknown[] = [];
      const server = createServer(async (req, res) => {
        try {
          const chunks = []; for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString());
          received++;
          expect(reserved).toHaveLength(received);
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          const delta = { role: 'assistant', content: 'Retrying the scoped inspection.', tool_calls: [{ index: 0, id: 'retry_' + received, type: 'function', function: { name: 'studio_scene_inspect', arguments: '{}' } }] };
          for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: 'tool_calls' }]) res.write('data: ' + JSON.stringify({ id: 'reply_' + received, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
          res.end('data: [DONE]\n\n');
        } catch (error) { errors.push(error); res.writeHead(500).end(); }
      });
      const port = await listen(server);
      const service = createPiStudioAgentService({ ...options, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'] }] });
      resources.push(() => service.dispose());
      const execution = scoped(async () => { calls++; return { status: 'failed', code: 'RETRY_NOT_READY' }; });
      execution.beforeModelRequest = async (modelRound, signal) => {
        expect(modelRound).toBe(reserved.length + 1);
        // Simulate an awaited durable reservation, not a fire-and-forget hook.
        await new Promise(resolve => setTimeout(resolve, 10));
        expect(signal.aborted).toBe(false);
        if (modelRound === 3) {
          if (failure === 'cancel') { service.cancel('model_budget'); expect(signal.aborted).toBe(true); return; }
          throw Error(failure === 'storage' ? 'private-storage-error-do-not-echo' : 'MODEL_CALL_BUDGET_EXCEEDED');
        }
        reserved.push(modelRound);
      };
      await expect(service.ask({ requestId: 'model_budget', project: project(), request: 'Keep checking readiness.', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, execution)).rejects.toMatchObject({ code: failure === 'cancel' ? 'PI_CANCELLED' : 'PI_RUNTIME_ERROR' });
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(errors).toEqual([]); expect(received).toBe(2); expect(calls).toBe(2); expect(reserved).toEqual([1, 2]);
      expect(await readFile(path.join(options.directory, 'spawns'), 'utf8')).toBe('spawn\n');
    }
  }, 60000);

  it.each(['pi', 'codex'] as const)('%s gives batched capture+accept the same round, then advances only on a new model request', async engine => {
    const options = await fixture();
    let round = 0, captureRound = 0;
    const errors: unknown[] = [];
    const server = createServer(async (req, res) => {
      try {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (round) {
          expect(JSON.stringify(body.messages)).toContain('CAPTURE_NOT_OBSERVED');
          const urls = body.messages.flatMap((message: any) => Array.isArray(message.content) ? message.content.filter((part: any) => part.type === 'image_url').map((part: any) => part.image_url.url) : []);
          expect(urls).toEqual([png, png, png]);
        }
        const names = round === 0 ? ['capture', 'accept'] : round === 1 ? ['accept'] : [];
        const delta = names.length ? { role: 'assistant', tool_calls: names.map((name, index) => ({ index, id: `batch_${round}_${index}`, type: 'function', function: { name: 'studio_scene_' + name, arguments: JSON.stringify(name === 'accept' ? { note: 'review' } : {}) } })) } : { role: 'assistant', content: 'Reviewed after a new model request.' };
        round++;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: names.length ? 'tool_calls' : 'stop' }]) res.write('data: ' + JSON.stringify({ id: 'reply_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
        res.end('data: [DONE]\n\n');
      } catch (error) { errors.push(error); res.writeHead(500).end(); }
    });
    const port = await listen(server);
    const service = createPiStudioAgentService({ ...options, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'], modelMetadata: { 'gpt-5.4': { input: ['text', 'image'] } } }] });
    resources.push(() => service.dispose());
    const calls: Array<{ name: string; modelRound: number; accepted?: boolean }> = [];
    await service.ask({ requestId: 'batched_review', project: project(), request: 'Capture then review before accepting.', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, scoped(async (name, _args, _signal, context) => {
      if (name === 'studio_scene_capture') {
        captureRound = context.modelRound; calls.push({ name, ...context });
        return { imageDataUrls: [png, png, png] };
      }
      const accepted = captureRound > 0 && context.modelRound > captureRound;
      calls.push({ name, ...context, accepted });
      return accepted ? { accepted: true } : { status: 'failed', code: 'CAPTURE_NOT_OBSERVED' };
    }));
    expect(errors).toEqual([]); expect(round).toBe(3);
    expect(calls.slice(0, 2).sort((a, b) => a.name.localeCompare(b.name))).toEqual([{ name: 'studio_scene_accept', modelRound: 1, accepted: false }, { name: 'studio_scene_capture', modelRound: 1 }]);
    expect(calls[2]).toEqual({ name: 'studio_scene_accept', modelRound: 2, accepted: true });
  }, 30000);

  it.each(['pi', 'codex'] as const)('%s rejects invalid capture payloads and image-bearing non-capture results explicitly', async engine => {
    for (const [toolName, imageDataUrls, extra = {}] of [
      ['studio_scene_capture', [png, png]], ['studio_scene_inspect', [png, png, png]],
      ['studio_node_capture', []], ['studio_node_capture', [png, png, png, png]],
      ['studio_node_capture', ['data:image/png;base64,bm90LWFuLWltYWdl']], ['studio_node_inspect', [png]],
      ['studio_node_capture', [png], { evidence: 'e'.repeat(256 * 1024 + 1) }],
      ['studio_node_capture', [png], { a: 'e'.repeat(256 * 1024), b: 'e'.repeat(256 * 1024) }],
      ['studio_node_inspect', undefined, { source: 's'.repeat(256 * 1024 + 1) }],
    ] as const) {
      const options = await fixture();
      let round = 0;
      const errors: unknown[] = [];
      const server = createServer(async (req, res) => {
        try {
          const chunks = []; for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString());
          if (round) {
            expect(JSON.stringify(body.messages)).toMatch(/PI_TOOL_BOUNDARY|PI_RESPONSE_LIMIT|Studio 工具调用失败/);
            expect(JSON.stringify(body.messages)).not.toContain('data:image/');
          }
          const delta = round++ === 0 ? { role: 'assistant', tool_calls: [{ index: 0, id: 'invalid_capture', type: 'function', function: { name: toolName, arguments: '{}' } }] } : { role: 'assistant', content: 'Capture rejected; blocked.' };
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: round === 1 ? 'tool_calls' : 'stop' }]) res.write('data: ' + JSON.stringify({ id: 'reply_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
          res.end('data: [DONE]\n\n');
        } catch (error) { errors.push(error); res.writeHead(500).end(); }
      });
      const port = await listen(server);
      const service = createPiStudioAgentService({ ...options, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'] }] });
      resources.push(() => service.dispose());
      const execution = scoped(async () => ({ imageDataUrls, ...extra }));
      if (toolName.startsWith('studio_node_')) execution.tools = execution.tools.filter(tool => ['studio_scene_inspect', 'studio_scene_capture'].includes(tool.name)).map(tool => ({ ...tool, name: tool.name.replace('studio_scene_', 'studio_node_') }));
      const reply = await service.ask({ requestId: 'invalid_capture', project: project(), request: 'Capture scene', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, execution);
      expect(errors).toEqual([]); expect(round).toBe(2); expect(reply.text).toBe('Capture rejected; blocked.');
    }
  }, 30000);

  it.each([['pi', 'cancel'], ['codex', 'cancel'], ['pi', 'deadline'], ['codex', 'deadline']] as const)('%s maps thrown host errors safely and aborts the active scoped wait on %s', async (engine, stop) => {
    const options = await fixture();
    let round = 0, aborted = false;
    const errors: unknown[] = [];
    const server = createServer(async (req, res) => {
      try {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        if (round) {
          expect(JSON.stringify(body.messages)).toContain('SCOPED_TOOL_ERROR');
          expect(JSON.stringify(body.messages)).not.toContain('private-do-not-echo');
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + round++, type: 'function', function: { name: 'studio_scene_wait', arguments: '{}' } }] };
        for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: 'tool_calls' }]) res.write('data: ' + JSON.stringify({ id: 'reply_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
        res.end('data: [DONE]\n\n');
      } catch (error) { errors.push(error); res.writeHead(500).end(); }
    });
    const port = await listen(server);
    const service = createPiStudioAgentService({ ...options, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'] }] });
    resources.push(() => service.dispose());
    let calls = 0;
    const execution = scoped(async (name, _args, signal) => {
      expect(name).toBe('studio_scene_wait');
      if (++calls === 1) throw Error('Authorization: Bearer private-do-not-echo');
      return new Promise(resolve => {
        signal.addEventListener('abort', () => { aborted = true; resolve({ cancelled: true }); }, { once: true });
        if (stop === 'cancel') setTimeout(() => service.cancel('cancel_native'), 10);
        else vi.advanceTimersByTime(execution.timeoutMs);
      });
    });
    // Keep worker startup, IPC and the local model real. Advance the host deadline
    // only once the wait being tested has subscribed to the cancellation signal.
    if (stop === 'deadline') {
      execution.timeoutMs = 2000;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    }
    try {
      await expect(service.ask({ requestId: 'cancel_native', project: project(), request: 'Run the scene', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, execution)).rejects.toMatchObject({ code: stop === 'cancel' ? 'PI_CANCELLED' : 'PI_TIMEOUT' });
    } finally {
      if (stop === 'deadline') vi.useRealTimers();
    }
    expect(errors).toEqual([]); expect(aborted).toBe(true); expect(calls).toBe(2);
    expect(await readFile(path.join(options.directory, 'spawns'), 'utf8')).toBe('spawn\n');
  }, 30000);

  it.each(['pi', 'codex'] as const)('%s runs the exact generic node family with full source and actual 1–3 image results in one session', async engine => {
    for (const imageCount of [1, 2, 3]) {
      const options = await fixture();
      const source = 'x\n'.repeat(119999);
      const repairedPrompt = imageCount === 1 ? '修复'.repeat(9000) : 'bounded repair';
      const nodeFields: Record<string, string[]> = { inspect: [], edit_prompt: ['prompt'], execute: [], wait: [], capture: [], accept: ['note'], complete: [], handoff: ['note'] };
      const sequence = Object.keys(nodeFields);
      let round = 0;
      const errors: unknown[] = [];
      const server = createServer(async (req, res) => {
        try {
          const chunks = []; for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString());
          expect(body.tools.map((tool: any) => tool.function.name).sort()).toEqual(['read', 'system_tools_catalog', ...sequence.map(name => 'studio_node_' + name)].sort());
          if (round === 1) expect(JSON.parse(body.messages.findLast((m: any) => m.role === 'tool').content).source).toBe(source);
          if (round >= 3) expect(JSON.stringify(body.messages)).toContain('NODE_AGENT_TASK_FIXED_ROUTE');
          if (round >= 5) {
            expect(JSON.stringify(body.messages)).toContain('evidence-tail-marker');
            const images = body.messages.flatMap((m: any) => Array.isArray(m.content) ? m.content.filter((p: any) => p.type === 'image_url').map((p: any) => p.image_url.url) : []);
            expect(images).toEqual(Array(imageCount).fill(png));
          }
          const name = sequence[round++];
          const args = name === 'edit_prompt' ? { prompt: repairedPrompt } : ['accept', 'handoff'].includes(name) ? { note: 'manual review' } : {};
          const delta = name ? { role: 'assistant', tool_calls: [{ index: 0, id: 'node_' + round, type: 'function', function: { name: 'studio_node_' + name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: 'Handed off, not a full-media acceptance.' };
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: name ? 'tool_calls' : 'stop' }]) res.write('data: ' + JSON.stringify({ id: 'reply_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
          res.end('data: [DONE]\n\n');
        } catch (error) { errors.push(error); res.writeHead(500).end(); }
      });
      const port = await listen(server);
      const service = createPiStudioAgentService({ ...options, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'], modelMetadata: { 'gpt-5.4': { input: ['text', 'image'], contextWindow: 256000, maxTokens: 4096 } } }] });
      resources.push(() => service.dispose());
      const observed: string[] = [];
      const execution: PiStudioScopedExecution = { ...scoped(async (name, args) => {
        observed.push(name);
        if (name === 'studio_node_inspect') return { source };
        if (name === 'studio_node_edit_prompt') expect(args).toEqual({ prompt: repairedPrompt });
        if (name === 'studio_node_execute') throw Error('NODE_AGENT_TASK_FIXED_ROUTE');
        if (name === 'studio_node_capture') return { imageDataUrls: Array(imageCount).fill(png), evidence: 'e'.repeat(220000) + 'evidence-tail-marker' };
        return { status: 'needs_attention' };
      }), tools: Object.entries(nodeFields).map(([name, keys]) => ({ name: 'studio_node_' + name, label: name, policy: 'read', availability: 'ready', parameters: { type: 'object', properties: Object.fromEntries(keys.map(key => [key, { type: 'string' }])), required: keys, additionalProperties: false } })) };
      await service.ask({ requestId: 'generic_' + imageCount, project: project(), request: 'Inspect node, bounded prompt repair, execute and review or hand off.', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, execution);
      expect(errors).toEqual([]); expect(observed).toEqual(sequence.map(name => 'studio_node_' + name));
      expect(await readFile(path.join(options.directory, 'spawns'), 'utf8')).toBe('spawn\n');
    }
  }, 120000);

  it.each(['pi', 'codex'] as const)('%s transports scene configure only through the existing host-scoped session', async engine => {
    const options = await fixture(), selected = { engine: 'CYCLES', samples: 37, device: 'CPU' };
    let round = 0; const errors: unknown[] = [], observed: string[] = [];
    const server = createServer(async (req, res) => {
      try {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const names = body.tools.map((tool: any) => tool.function.name);
        expect(names).toContain('studio_scene_configure'); expect(names).not.toContain('system_terminal_run');
        const configuring = round++ === 0;
        if (!configuring) expect(JSON.parse(body.messages.findLast((m: any) => m.role === 'tool').content).renderConstraints).toEqual(selected);
        const delta = configuring ? { role: 'assistant', tool_calls: [{ index: 0, id: 'configure', type: 'function', function: { name: 'studio_scene_configure', arguments: JSON.stringify({ renderConstraintsJson: JSON.stringify(selected) }) } }] } : { role: 'assistant', content: 'Selected actual-source constraints.' };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: configuring ? 'tool_calls' : 'stop' }]) res.write('data: ' + JSON.stringify({ id: 'configure_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
        res.end('data: [DONE]\n\n');
      } catch (error) { errors.push(error); res.writeHead(500).end(); }
    });
    const port = await listen(server);
    const service = createPiStudioAgentService({ ...options, getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'] }] });
    resources.push(() => service.dispose());
    const reply = await service.ask({ requestId: 'configure_' + engine, project: project(), request: 'Select scene constraints without another session.', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, scoped(async (name, args, _signal, context) => {
      observed.push(name); expect(name).toBe('studio_scene_configure'); expect(JSON.parse(args.renderConstraintsJson)).toEqual(selected); expect(context.modelRound).toBe(1);
      return { renderConstraints: selected };
    }));
    expect(errors).toEqual([]); expect(observed).toEqual(['studio_scene_configure']); expect(reply.toolCalls).toBe(1); expect(round).toBe(2);
    expect(await readFile(path.join(options.directory, 'spawns'), 'utf8')).toBe('spawn\n');
  }, 120000);

  it.each(['pi', 'codex'] as const)('%s creates a full first draft, waits without a short IPC timeout and edits after image feedback in one session', async engine => {
    const options = await fixture();
    // Accelerate only the old short host-tool timer, not model reservations,
    // SDK/network timers or the host's overall authorized task deadline.
    const wrapper = await readFile(options.workerPath, 'utf8');
    await writeFile(options.workerPath, `const originalSetTimeout=globalThis.setTimeout;globalThis.setTimeout=(fn,ms,...args)=>originalSetTimeout(fn,ms===110000&&String(fn).includes('Host tool timed out')?20:ms,...args);\n` + wrapper);
    const program = { version: 2, kind: 'blender-program', title: 'Blank first draft', script: '# full editable source\n' + '# source line\n'.repeat(2000), durationSeconds: 1, fps: 24, output: { aspectRatio: '16:9', resolution: '720p' } };
    expect(Buffer.byteLength(JSON.stringify(program))).toBeGreaterThan(16384);
    const sequence = ['create_program', 'wait', 'capture', 'edit_source', 'complete'];
    let round = 0;
    const errors: unknown[] = [], observed: string[] = [], rounds: number[] = [];
    const server = createServer(async (req, res) => {
      try {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString());
        const operation = sequence[round];
        const urls = body.messages.flatMap((m: any) => Array.isArray(m.content) ? m.content : []).filter((part: any) => part.type === 'image_url').map((part: any) => part.image_url.url);
        if (round >= 3) expect(urls).toEqual([png, png, png]);
        else expect(urls).toEqual([]);
        if (round === 2) expect(JSON.parse(body.messages.findLast((m: any) => m.role === 'tool').content)).toEqual({ status: 'succeeded' });
        const args = operation === 'create_program' ? { programJson: JSON.stringify(program) } : operation === 'edit_source' ? { planHash: 'first-draft-hash', editsJson: JSON.stringify([{ oldText: '# full editable source', newText: '# revised after image review' }]) } : {};
        const delta = operation ? { role: 'assistant', tool_calls: [{ index: 0, id: 'blank_' + round, type: 'function', function: { name: 'studio_scene_' + operation, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: 'Created and revised in the same session.' };
        round++;
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: operation ? 'tool_calls' : 'stop' }]) res.write('data: ' + JSON.stringify({ id: 'blank_reply_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
        res.end('data: [DONE]\n\n');
      } catch (error) { errors.push(error); res.writeHead(500).end(); }
    });
    const port = await listen(server);
    const service = createPiStudioAgentService({ ...options, getGptConnections: async () => [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'], modelMetadata: { 'gpt-5.4': { input: ['text', 'image'], contextWindow: 128000, maxTokens: 4096 } } }] });
    resources.push(() => service.dispose());
    const reply = await service.ask({ requestId: 'blank_' + engine, project: project(), request: 'Create a full program from blank, review rendered images and edit source.', engine, model: { provider: 'studio-local', id: 'gpt-5.4' } }, scoped(async (name, args, signal, context) => {
      observed.push(name); rounds.push(context.modelRound);
      if (name === 'studio_scene_create_program') { expect(JSON.parse(args.programJson)).toEqual(program); return { planHash: 'first-draft-hash' }; }
      if (name === 'studio_scene_wait') { await new Promise(resolve => setTimeout(resolve, 150)); expect(signal.aborted).toBe(false); return { status: 'succeeded' }; }
      if (name === 'studio_scene_capture') return { imageDataUrls: [png, png, png] };
      if (name === 'studio_scene_edit_source') { expect(args.planHash).toBe('first-draft-hash'); expect(JSON.parse(args.editsJson)).toEqual([{ oldText: '# full editable source', newText: '# revised after image review' }]); return { planHash: 'revised-hash' }; }
      return { completed: true };
    }));
    expect(errors).toEqual([]); expect(reply.toolCalls).toBe(5); expect(round).toBe(6);
    expect(observed).toEqual(sequence.map(name => 'studio_scene_' + name)); expect(rounds).toEqual([1, 2, 3, 4, 5]);
    expect(await readFile(path.join(options.directory, 'spawns'), 'utf8')).toBe('spawn\n');
  }, 120000);

  it.each([['pi', 'wait'], ['codex', 'wait'], ['pi', 'reservation'], ['codex', 'reservation']] as const)('%s exits after host IPC disconnect during pending %s without another model request', async (engine, pending) => {
    const options = await fixture();
    let requests = 0;
    const errors: unknown[] = [];
    const server = createServer(async (req, res) => {
      try {
        let text = ''; for await (const chunk of req) text += chunk;
        const body = JSON.parse(text); requests++;
        const delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'disconnect_wait', type: 'function', function: { name: 'studio_scene_wait', arguments: '{}' } }] };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: 'tool_calls' }]) res.write('data: ' + JSON.stringify({ id: 'disconnect_reply', model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
        res.end('data: [DONE]\n\n');
      } catch (error) { errors.push(error); res.writeHead(500).end(); }
    });
    const port = await listen(server);
    // Drive the real worker's private IPC directly: unlike service.cancel(),
    // disconnect sends no signal, deadline, abort or tool/model receipt.
    const child = spawn(options.nodeExecutable, [options.workerPath], {
      cwd: options.directory, detached: process.platform !== 'win32',
      env: { ...process.env, JARVIS_AGENT_API_KEY: '' },
      stdio: ['pipe', 'pipe', 'pipe', 'ipc']
    });
    const kill = () => { try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* Already exited. */ } };
    resources.push(() => { if (child.exitCode === null && child.signalCode === null) kill(); });
    let output = '', stderr = '', disconnected = false, reservations = 0, waits = 0, timedOut = false;
    child.stdout!.on('data', chunk => { output += chunk; });
    child.stderr!.on('data', chunk => { stderr += chunk; });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      const timer = setTimeout(() => { timedOut = true; kill(); }, 10000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
    });
    child.on('message', (packet: any) => {
      if (packet.type === 'scoped_model_request') {
        reservations++;
        if (pending === 'reservation') { disconnected = true; child.disconnect(); }
        else child.send({ type: 'scoped_model_request_result', id: packet.id });
      } else if (packet.type === 'system_tool') {
        waits++;
        if (packet.name !== 'studio_scene_wait') errors.push(Error('Unexpected tool: ' + packet.name));
        disconnected = true; child.disconnect();
      }
    });
    child.stdin!.end(JSON.stringify({
      type: 'ask', engine, engineMode: 'auto', model: { provider: 'studio-local', id: 'gpt-5.4' },
      sdkPath: options.sdkPath, cwd: options.directory, agentDir: path.join(options.directory, 'isolated-agent'),
      project: project(), prompt: 'Wait for the accepted scene render.', systemPrompt: 'Use studio_scene_wait.',
      scopedTask: true, maxToolCalls: 4, skillPaths: [],
      systemTools: scoped(async () => ({})).tools.filter(tool => tool.name === 'studio_scene_wait'),
      gptConnections: [{ provider: 'studio-local', name: 'Local', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'] }]
    }));
    const result = await exited;
    expect({ timedOut, stderr, disconnected }).toEqual({ timedOut: false, stderr: '', disconnected: true });
    expect(result.signal).toBeNull(); expect(result.code).not.toBe(0);
    expect(output.split('\n').filter(Boolean).map(line => JSON.parse(line))).toContainEqual({ type: 'error', code: expect.stringMatching(/^(PI_RUNTIME_ERROR|PI_MODEL_RESPONSE|CODEX_PROVIDER_ERROR)$/) });
    expect(reservations).toBe(1); expect(waits).toBe(pending === 'wait' ? 1 : 0);
    expect(errors).toEqual([]); expect(requests).toBe(pending === 'wait' ? 1 : 0);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(requests).toBe(pending === 'wait' ? 1 : 0);
  }, 20000);

  it('does not accept scoped authority from the ordinary input body', async () => {
    const options = await fixture('host-only');
    await writeFile(options.workerPath, `let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);process.stdout.write(JSON.stringify({type:'result',engine:'pi',model:input.model,text:JSON.stringify({kind:'clarification',message:JSON.stringify({scoped:input.scopedTask===true,sceneTool:input.systemTools.some(tool=>tool.name==='studio_scene_execute'||tool.name==='studio_scene_create_program'),forwardedRound:typeof input.modelRound==='number'})})})+'\\n');`);
    const service = createPiStudioAgentService(options);
    resources.push(() => service.dispose());
    const input = { requestId: 'body_spoof', project: project(), request: '你好', engine: 'pi' as const, model: { provider: 'fixture', id: 'fixture' }, scopedTask: true, modelRound: 999, execution: scoped(async () => ({})), systemTools: scoped(async () => ({})).tools };
    const reply = await service.ask(input);
    expect(JSON.parse(JSON.parse(reply.text).message)).toEqual({ scoped: false, sceneTool: false, forwardedRound: false });
  });

  it('rejects missing, invalid or decreasing IPC model rounds before dispatch', async () => {
    for (const sequence of [[undefined], [0], [1.5], [1, 0]]) {
      const options = await fixture('host-only');
      await writeFile(options.workerPath, `let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);const rounds=${JSON.stringify(sequence)};let index=0;const send=()=>process.send({type:'system_tool',id:'call_'+index,name:'studio_scene_inspect',input:{},modelRound:rounds[index++]});process.on('message',message=>{if(message.type==='scoped_model_request_result'||message.type==='system_tool_result'&&index<rounds.length)send();});if(rounds.length===2)process.send({type:'scoped_model_request',id:'reserve',modelRound:1});else send();`);
      const service = createPiStudioAgentService({ ...options, timeoutMs: 3000 });
      resources.push(() => service.dispose());
      const observed: number[] = [];
      await expect(service.ask({ requestId: 'invalid_round', project: project(), request: 'scene', engine: 'pi', model: { provider: 'fixture', id: 'fixture' } }, scoped(async (_name, _args, _signal, context) => { observed.push(context.modelRound); return {}; }))).rejects.toMatchObject({ code: 'PI_RUNTIME_ERROR' });
      expect(observed).toEqual(sequence.length === 2 ? [1] : []);
    }
  });

  it('explicitly rejects DSH scoped scenes rather than silently dropping tool-result images', async () => {
    const options = await fixture('host-only');
    const service = createPiStudioAgentService(options);
    resources.push(() => service.dispose());
    await expect(service.ask({ requestId: 'dsh_scope', project: project(), request: 'scene', engine: 'dsh', model: { provider: 'deepseek', id: 'deepseek-flash' } }, scoped(async () => ({})))).rejects.toMatchObject({ code: 'AGENT_ENGINE_UNSUPPORTED' });
    await expect(readFile(path.join(options.directory, 'spawns'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['system_terminal_run', 'studio_node_shell', 'studio_node_edit_source', 'studio_scene_handoff'])('rejects invalid host scope %s before starting a worker', async name => {
    const options = await fixture('host-only');
    const service = createPiStudioAgentService(options);
    resources.push(() => service.dispose());
    const execution = scoped(async () => ({})); execution.tools[0].name = name;
    await expect(service.ask({ requestId: 'bad_scope', project: project(), request: 'scene', engine: 'pi', model: { provider: 'local', id: 'fixture' } }, execution)).rejects.toMatchObject({ code: 'PI_REPLY_INVALID' });
    await expect(readFile(path.join(options.directory, 'spawns'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

it.each(['pi','codex'] as const)('passes shot reference pixels to the first %s request before any modeling tool',async engine=>{
  const options=await fixture();
  let received:string[]=[];
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    received=body.messages.flatMap((m:any)=>Array.isArray(m.content)?m.content.filter((item:any)=>item.type==='image_url').map((item:any)=>item.image_url.url):[]);
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.end('data: '+JSON.stringify({id:'image',model:body.model,choices:[{index:0,delta:{role:'assistant',content:'ok'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
  });
  const port=await listen(server);
  const service=createPiStudioAgentService({...options,engineMode:'auto',getGptConnections:async()=>[{provider:'studio-local',name:'Local',baseUrl:'http://127.0.0.1:'+port+'/v1',api:'openai-completions',apiKey:'local-only',models:['gpt-5.4'],modelMetadata:{'gpt-5.4':{input:['text','image']}}}]});
  resources.push(()=>service.dispose());
  await service.ask({requestId:'shot_'+engine,project:project(),request:'Read the shot.',engine,model:{provider:'studio-local',id:'gpt-5.4'},imageDataUrls:[png]},scoped(async()=>({})));
  expect(received).toEqual([png]);
},30000);

it.each(['pi','codex'] as const)('%s analyzes the full current script without tools or prior chat in one model request',async engine=>{
  const options=await fixture();
  const seen:Array<{tools?:unknown[];messages:unknown[];response_format?:unknown}>= [];
  const text=JSON.stringify({analysis:'用连续镜头交代空间',shared:'海边',shots:[
    {duration:5,framing:'远景',motion:'从塔灯缓缓下摇',description:'灯塔照向海面',analysis:'揭示海浪',source:'海浪'}
  ]});
  const port=await listen(createServer(async(req,res)=>{
    const chunks=[];for await (const chunk of req) chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());seen.push(body);
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const choice of [{delta:{role:'assistant',content:text},finish_reason:null},{delta:{},finish_reason:'stop'}]){
      res.write('data: '+JSON.stringify({id:'r',model:body.model,choices:[{index:0,...choice}]})+'\n\n');
    }
    res.end('data: [DONE]\n\n');
  }));
  const service=createPiStudioAgentService({...options,engineMode:'auto',persistSessions:true,
    getGptConnections:async()=>[{provider:'studio-local',name:'Local',baseUrl:`http://127.0.0.1:${port}/v1`,api:'openai-completions',apiKey:'local-only',models:['gpt-5.4']}]});
  resources.push(()=>service.dispose());
  const reply=await service.ask({engine,model:{provider:'studio-local',id:'gpt-5.4'},project:project(),requestId:'shots_'+engine,
    request:'0-2秒 灯塔\n2-5秒 海浪',conversation:[{role:'user',text:'上一部作品'}],storyboardAnalysis:{direction:'看剧本重新拆镜',phase:'shots'}});
  expect(reply.text).toBe(text);
  expect(seen).toHaveLength(1);
  expect(seen[0].tools??[]).toHaveLength(0);
  if(engine==="codex") expect(seen[0].response_format).toMatchObject({type:"json_schema",
    json_schema:{schema:{required:["analysis","shared","shots"],properties:{shots:{type:"array",minItems:1}}}}});
  const messages=JSON.stringify(seen[0].messages);
  expect(messages).toContain('灯塔');expect(messages).toContain('海浪');expect(messages).toContain('看剧本重新拆镜');
  expect(messages).toContain('叙事转折');expect(messages).not.toContain('上一部作品');
},30000);

it.each(['pi','codex'] as const)('%s isolates cast analysis and attaches the actual portrait only on the next turn',async engine=>{
  const options=await fixture();
  const seen:Array<{messages:unknown[];tools?:unknown[];response_format?:unknown}>=[];
  const port=await listen(createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());seen.push(body);
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const choice of [{delta:{role:'assistant',content:'{}'},finish_reason:null},{delta:{},finish_reason:'stop'}]){
      res.write('data: '+JSON.stringify({id:'r',model:body.model,choices:[{index:0,...choice}]})+'\n\n');
    }
    res.end('data: [DONE]\n\n');
  }));
  const service=createPiStudioAgentService({...options,engineMode:'auto',persistSessions:true,
    getGptConnections:async()=>[{provider:'studio-local',name:'Local',baseUrl:`http://127.0.0.1:${port}/v1`,api:'openai-completions',apiKey:'local-only',models:['gpt-5.4'],modelMetadata:{'gpt-5.4':{input:['text','image']}}}]});
  resources.push(()=>service.dispose());
  const initial=project(),model={provider:'studio-local',id:'gpt-5.4'},request='阿梨出门',direction='拍摄短片';
  await service.ask({engine,model,request,requestId:'cast_'+engine,project:initial,storyboardAnalysis:{phase:'cast',direction}});
  expect(JSON.stringify(seen[0].messages)).toContain('禁止编排剧情分镜');
  if(engine==='codex')expect(seen[0].response_format).toMatchObject({json_schema:{schema:{required:['analysis','characters']}}});
  let index=0;
  const draft=portraitDraft(initial,request,undefined,direction,[{name:'阿梨',visual:'红围巾',description:'信使',source:'阿梨',shots:[]}],k=>k+'_'+ ++index);
  const p=applyProjectPatch(initial,draft,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'cast',now:initial.createdAt}).project;
  const picture=p.graph.nodes.find(n=>n.params.portraitOf)!;
  const card=p.graph.nodes.find(n=>n.id===picture.params.portraitOf)!;
  const args={engine,model,request,requestId:'cast_shots_'+engine,project:p,selectedNodeId:String(card.params.castScriptId),
    storyboardAnalysis:{phase:'shots' as const,direction,portraitGroup:String(card.params.castBoardId)},imageDataUrls:[png]};
  await expect(service.ask(args)).rejects.toThrow();
  expect(seen).toHaveLength(1);
  picture.status='succeeded';picture.outputAssetIds=['face'];
  p.assetIndex.face={id:'face',kind:'image',name:'定妆图',createdAt:p.createdAt,uri:'https://example.com/a.png',provenance:{source:'generated',nodeId:picture.id,parentAssetIds:[]}};
  await service.ask(args);
  expect(seen).toHaveLength(2);
  expect(JSON.stringify(seen[1].messages)).toContain('ROLE 01');
  expect(JSON.stringify(seen[1].messages)).toContain(png.split(',')[1]);
  expect(seen[1].tools??[]).toHaveLength(0);
},30000);
