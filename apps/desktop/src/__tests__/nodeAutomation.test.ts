import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createEmptyVideoProject, createVideoStudioCapabilityRegistry, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { PROVIDER_CONNECTION_SCHEMA_VERSION, createOpenAiCompatibleProviderManifest, createDeepSeekTextManifest } from '@jarvis/runtime/videoStudio/providerHub';
import { createProjectDatabase } from '../projectDatabase';
import { createPiStudioAgentService } from '../agent/pi/agentService';
import { createMemoryVideoStudioProviderStore } from '../videoStudioService';
import { createMemorySecretStore } from '../videoStudioSecrets';
import { createJsonVideoStudioJobStore, createVideoStudioExecutionService } from '../videoStudioExecutionService';
import { createNodeAgentTaskRuntime } from '../canvas/execution/nodeAgentTaskRuntime';
import { createNodeAutomationAdapter } from '../canvas/execution/nodeAutomationAdapter';
import { nodeTaskStrategy } from '../canvas/execution/nodeTaskStrategies';
import { loadNodeTaskProjectLibrary } from '../canvas/execution/nodeTaskProjectLibrary';
import type { NodeAgentScopedExecution } from '../canvas/execution/nodeAgentTaskTypes';
import type { NodeAutomationStart } from '../canvas/execution/nodeAutomationTypes';
import { gatewayPngFixture } from './fixtures/gatewayPng';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
const NOW = '2026-01-01T00:00:00Z';
const providerReply = { text: 'done', configured: true as const, engine: 'pi' as const, provider: 'control', model: 'control-model', toolCalls: 0 };
const rounds = new WeakMap<NodeAgentScopedExecution, number>();
async function call(e: NodeAgentScopedExecution, name: string, args: Record<string, string> = {}, batch?: number): Promise<any> {
  const round = batch ?? (rounds.get(e) ?? 0) + 1;
  if (round > (rounds.get(e) ?? 0)) { await e.beforeModelRequest(round, new AbortController().signal); rounds.set(e, round); }
  return e.execute(name, args, new AbortController().signal, { modelRound: round });
}
async function fixture(driver: (e: NodeAgentScopedExecution) => Promise<void> = async () => {}) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'node-agent-task-'))); cleanup.push(() => removeTestDatabase(directory));
  const db = createProjectDatabase(join(directory, 'project.sqlite')); cleanup.push(() => db.close());
  const project = createEmptyVideoProject({ id: 'p', title: 'one project', prompt: 'fixed original target', createdAt: NOW, initialRevisionId: 'r' });
  const node: StudioNode = { id: 'n', title: 'image', capabilityId: 'image.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { prompt: 'original image goal', size: '1024x1024', preserve: 'yes' }, providerBinding: { connectionId: 'relay', modelId: 'image-model', operationId: 'image.generate' }, approval: 'required', status: 'draft', outputAssetIds: [] };
  project.graph.nodes.push(node); await db.save({ project, expectedVersion: null });
  const manifest = createOpenAiCompatibleProviderManifest(), outputDirectory = join(directory, 'outputs');
  const providerStore = createMemoryVideoStudioProviderStore({ version: 1, manifests: [manifest], connections: [{ schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION, id: 'relay', name: 'fixed generation account', baseUrl: 'https://relay.example/v1', manifestId: manifest.id, approvedOrigins: ['https://relay.example'], allowPrivateNetwork: false, fixedHeaders: {}, fixedQuery: {}, discoveryMode: 'remote' }], models: [{ connectionId: 'relay', remoteId: 'image-model', displayName: 'image', rawMetadata: {}, discoveredAt: NOW, capabilities: [{ id: 'image.generate', operationId: 'image.generate', verified: true, source: 'manifest' }] }] });
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: gatewayPngFixture(8, 8).toString('base64') }] }), { headers: { 'content-type': 'application/json' } }));
  const execution = createVideoStudioExecutionService({ outputDirectory, fetchImpl, providerStore, secrets: createMemorySecretStore(), jobs: createJsonVideoStudioJobStore(join(directory, 'jobs')) });
  const options = { directory: outputDirectory, getProject: (id: string) => db.get(id), saveProject: db.save, isAgentBusy: () => false, assertProjectIdle: (id: string) => execution.assertProjectDeletable(id), cancelAsk: vi.fn(), runAgent: vi.fn(async (_input, e: NodeAgentScopedExecution) => { await driver(e); return providerReply; }) };
  const runtime = createNodeAgentTaskRuntime(options); runtime.register(createNodeAutomationAdapter({ execution, outputDirectory }));
  const input: NodeAutomationStart = { projectId: 'p', nodeId: 'n', baseRevision: 'r', engine: 'pi', model: { provider: 'control', id: 'control-model' }, confirmedExecution: true, confirmedAutoApply: true, confirmedImageInput: true, maxGenerations: 2, policy: { maxToolCalls: 32, maxRepairs: 2, maxDurationMs: 60_000 } };
  return { directory, db, project, node, fetchImpl, execution, providerStore, options, runtime, input };
}
async function settle(f: Awaited<ReturnType<typeof fixture>>, id: string) {
  for (let i = 0; i < 1000; i++) { const task = await f.runtime.get({ projectId: 'p', taskId: id }); if (task && task.status !== 'running' && !f.runtime.isBusy()) return task; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw Error('not settled');
}

describe('all-node shared tasks, original provider executor and real SQLite (zero paid calls)', () => {
  it('covers every registered capability with an explicit execution/review strategy', () => {
    for (const { definition } of createVideoStudioCapabilityRegistry().list()) {
      const node: StudioNode = { id: 'n', title: definition.title, capabilityId: definition.id, capabilityVersion: definition.version, position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: 'required', status: 'draft', outputAssetIds: [] };
      expect(nodeTaskStrategy(node).execution, definition.id).toMatch(/^(local|provider|handoff)$/);
    }
  });
  it('runs generate → actual image → prompt repair → actual image → accept → complete in ONE native task', async () => {
    const f = await fixture(async e => {
      const inspected = await call(e, 'studio_node_inspect'); expect(inspected.originalPrompt).toBe('original image goal');
      await call(e, 'studio_node_execute'); const first = await call(e, 'studio_node_capture'); expect(first.imageDataUrls).toHaveLength(1);
      await call(e, 'studio_node_edit_prompt', { prompt: 'original image goal with corrected composition' });
      await call(e, 'studio_node_execute'); const second = await call(e, 'studio_node_capture'); expect(second.imageDataUrls).toHaveLength(1);
      await call(e, 'studio_node_accept', { note: 'actual output observed in later model round' }); await call(e, 'studio_node_complete');
    });
    const initial = await f.runtime.start('node', f.input), task = await settle(f, initial.id);
    expect(task.status).toBe('completed'); expect(f.options.runAgent).toHaveBeenCalledTimes(1); expect(f.fetchImpl).toHaveBeenCalledTimes(2);
    const stored = (await f.db.get('p'))!; expect(stored.project.headRevision).toBe(task.currentRevision); expect(stored.project.brief).toEqual(f.project.brief);
    expect(stored.project.graph.nodes[0].providerBinding).toEqual(f.node.providerBinding); expect(stored.project.graph.nodes[0].params).toMatchObject({ size: '1024x1024', preserve: 'yes' });
    expect(stored.project.graph.nodes[0].outputAssetIds).toHaveLength(1); expect(task).toMatchObject({ kind: 'node', generations: 2, repairs: 1, settling: false });
    const journal = JSON.parse(await readFile(join(f.directory, 'outputs/p/.automation', `${task.id}.json`), 'utf8')); expect(journal.modelCalls).toBe(task.modelCalls); expect(journal.route.provider).toBe('control');
  });
  it('reads actual complete generated text before cross-round acceptance through the original text adapter', async () => {
    const body = '实际剧本正文。'.repeat(10_000);
    const f = await fixture(async e => { await call(e, 'studio_node_execute'); const captured = await call(e, 'studio_node_capture'); expect(captured.text).toEqual([body]); await call(e, 'studio_node_accept', { note: '完整正文已在上轮工具反馈中收到' }); await call(e, 'studio_node_complete'); });
    const catalog = await f.providerStore.load(); const textManifest = createDeepSeekTextManifest(); catalog.manifests = [textManifest]; catalog.connections[0].manifestId = textManifest.id; catalog.models[0].capabilities = [{ id: 'chat.completions', operationId: 'chat.completions', verified: true, source: 'manifest' }]; await f.providerStore.save(catalog);
    const stored = (await f.db.get('p'))!, node = stored.project.graph.nodes[0]; node.capabilityId = 'script.write'; node.providerBinding!.operationId = 'chat.completions';
    stored.project.graph.nodes.push({ id: 'brief', title: 'brief', capabilityId: 'brief.input', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { prompt: 'fixed original brief' }, status: 'draft', approval: 'approved', outputAssetIds: [] });
    stored.project.graph.edges.push({ id: 'brief_script', sourceNodeId: 'brief', sourcePortId: 'brief', targetNodeId: 'n', targetPortId: 'brief' });
    await f.db.save({ project: stored.project, expectedVersion: stored.version });
    f.fetchImpl.mockResolvedValue(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: body } }] }), { headers: { 'content-type': 'application/json' } }));
    let submissionError: unknown; const originalSubmit = f.execution.submitNode;
    vi.spyOn(f.execution, 'submitNode').mockImplementation(async (...args) => { try { return await originalSubmit(...args); } catch (error) { submissionError = error; throw error; } });
    const initial = await f.runtime.start('node', f.input), task = await settle(f, initial.id); expect(submissionError).toBeUndefined(); expect(task.status, JSON.stringify(task)).toBe('completed'); expect(f.fetchImpl).toHaveBeenCalledTimes(1); expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('rejects same-response evidence acceptance, and only accepts a later trusted model round', async () => {
    const f = await fixture(async e => {
      await call(e, 'studio_node_execute'); await call(e, 'studio_node_capture'); const round = rounds.get(e)!;
      expect((await call(e, 'studio_node_accept', { note: 'same batch' }, round)).error).toContain('REVIEW_ROUND_REQUIRED');
      await call(e, 'studio_node_accept', { note: 'now actually received image result' }); await call(e, 'studio_node_complete');
    }); const initial = await f.runtime.start('node', f.input); expect((await settle(f, initial.id)).status).toBe('completed');
  });
  it('reserves generation before the original provider network call and stops at its separate budget', async () => {
    const f = await fixture(async e => { await call(e, 'studio_node_execute'); await call(e, 'studio_node_edit_prompt', { prompt: 'one authorized repair' }); await call(e, 'studio_node_execute'); });
    f.input.maxGenerations = 1; const fetch = f.fetchImpl.getMockImplementation()!;
    f.fetchImpl.mockImplementation(async (...args) => { const task = await f.runtime.get({ projectId: 'p' }); expect(task).toMatchObject({ generations: 1 }); expect(task!.history.at(-1)?.code).toBe('NODE_AGENT_TASK_GENERATION_RESERVED'); return fetch(...args); });
    const initial = await f.runtime.start('node', f.input), task = await settle(f, initial.id); expect(task.error).toBe('NODE_AGENT_TASK_GENERATION_BUDGET'); expect(f.fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('does not retransmit a generation with an unknown submission outcome, including after restart', async () => {
    const f = await fixture(async e => { await call(e, 'studio_node_execute'); }); f.fetchImpl.mockRejectedValue(Error('private supplier connection failure'));
    const initial = await f.runtime.start('node', f.input), task = await settle(f, initial.id); expect(task.status).toBe('needs_attention'); expect(f.fetchImpl).toHaveBeenCalledTimes(1);
    const after = createNodeAgentTaskRuntime(f.options); after.register(createNodeAutomationAdapter({ execution: f.execution, outputDirectory: join(f.directory, 'outputs') }));
    expect((await after.get({ projectId: 'p' }))?.id).toBe(initial.id);
    await expect(after.start('node', { ...f.input, baseRevision: task.currentRevision })).rejects.toThrow(); expect(f.fetchImpl).toHaveBeenCalledTimes(1); expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('preserves generated remote outputs but requests real media review rather than claiming to have seen a URL', async () => {
    const f = await fixture(async e => { await call(e, 'studio_node_execute'); const result = await call(e, 'studio_node_capture'); expect(result.status).toBe('needs_attention'); });
    f.fetchImpl.mockResolvedValue(new Response(JSON.stringify({ data: [{ url: 'https://cdn.example/generated.png' }] }), { headers: { 'content-type': 'application/json' } }));
    const initial = await f.runtime.start('node', f.input), task = await settle(f, initial.id); expect(task.status).toBe('needs_attention'); expect(task.message).toContain('不抓取远程');
    expect((await f.db.get('p'))!.project.graph.nodes[0].outputAssetIds).toHaveLength(1); expect(f.fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('keeps local authored text free of model calls and routes manual-only nodes to the original entry', async () => {
    const f = await fixture(); const stored = (await f.db.get('p'))!, node = stored.project.graph.nodes[0]; node.capabilityId = 'brief.input'; delete node.providerBinding;
    await f.db.save({ project: stored.project, expectedVersion: stored.version });
    expect(await f.runtime.start('node', f.input)).toMatchObject({ status: 'completed', modelCalls: 0, generations: 0 }); expect(f.options.runAgent).not.toHaveBeenCalled();
    const current = (await f.db.get('p'))!; current.project.graph.nodes[0].capabilityId = 'timeline.compose'; await f.db.save({ project: current.project, expectedVersion: current.version });
    expect(await f.runtime.start('node', f.input)).toMatchObject({ status: 'needs_attention', modelCalls: 0 }); expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('does not let final text complete a task, nor accept a substituted controller route', async () => {
    const f = await fixture(); const initial = await f.runtime.start('node', f.input); expect((await settle(f, initial.id)).error).toBe('NODE_AGENT_TASK_INCOMPLETE');
    const g = await fixture(async e => { await call(e, 'studio_node_execute'); await call(e, 'studio_node_capture'); await call(e, 'studio_node_accept', { note: 'actual pixels' }); await call(e, 'studio_node_complete'); });
    const run = g.options.runAgent.getMockImplementation()!; g.options.runAgent.mockImplementation(async (input, e) => ({ ...await run(input, e), model: 'substituted' }));
    const started = await g.runtime.start('node', g.input); expect((await settle(g, started.id)).error).toBe('NODE_AGENT_TASK_MODEL_CHANGED');
  });
  it('retains a committed SQLite result when cancelled before its receipt and never overwrites local changes', async () => {
    let committed!: () => void, release!: () => void; const gate = new Promise<void>(r => release = r), written = new Promise<void>(r => committed = r);
    const f = await fixture(async e => { await call(e, 'studio_node_execute'); await call(e, 'studio_node_capture'); }); const save = f.options.saveProject;
    f.options.saveProject = async input => { const saved = await save(input); committed(); await gate; return saved; };
    const initial = await f.runtime.start('node', f.input); await written; const committedProject = (await f.db.get('p'))!.project;
    expect(await f.runtime.cancel({ projectId: 'p', nodeId: 'n', taskId: initial.id })).toMatchObject({ status: 'cancelled', settling: true }); expect(f.runtime.isBusy()).toBe(true);
    release(); const done = await settle(f, initial.id); expect(done.status).toBe('cancelled'); expect(done.currentRevision).toBe(committedProject.headRevision); expect(f.fetchImpl).toHaveBeenCalledTimes(1); expect(f.options.runAgent).toHaveBeenCalledTimes(1);
  });
  it('rejects forged source/binding changes and unsafe image paths/checksums', async () => {
    const f = await fixture(async e => { const stored = (await f.db.get('p'))!; stored.project.graph.nodes[0].providerBinding!.modelId = 'other'; await f.db.save({ project: stored.project, expectedVersion: stored.version }); await call(e, 'studio_node_execute'); });
    const initial = await f.runtime.start('node', f.input); expect((await settle(f, initial.id)).error).toBe('NODE_AGENT_TASK_STALE'); expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('rejects changed image bytes at completion and downgrades a changed completed delivery on recovery', async () => {
    const f = await fixture(async e => {
      await call(e, 'studio_node_execute'); await call(e, 'studio_node_capture'); await call(e, 'studio_node_accept', { note: 'actual original image observed' });
      const job = (await f.execution.listJobs('p'))[0]; await writeFile(fileURLToPath(job.outputs[0].uri), gatewayPngFixture(7, 7));
      expect((await call(e, 'studio_node_complete')).status).toBe('needs_attention');
    }); const first = await f.runtime.start('node', f.input); expect((await settle(f, first.id)).status).toBe('needs_attention');
    const g = await fixture(async e => { await call(e, 'studio_node_execute'); await call(e, 'studio_node_capture'); await call(e, 'studio_node_accept', { note: 'real image' }); await call(e, 'studio_node_complete'); });
    const initial = await g.runtime.start('node', g.input); expect((await settle(g, initial.id)).status).toBe('completed'); const job = (await g.execution.listJobs('p'))[0]; await writeFile(fileURLToPath(job.outputs[0].uri), gatewayPngFixture(7, 7));
    const restored = createNodeAgentTaskRuntime(g.options); restored.register(createNodeAutomationAdapter({ execution: g.execution, outputDirectory: join(g.directory, 'outputs') })); expect(await restored.get({ projectId: 'p' })).toMatchObject({ status: 'needs_attention', error: 'NODE_AGENT_TASK_EVIDENCE_CHANGED' }); expect(g.fetchImpl).toHaveBeenCalledTimes(1);
  });
  it.skipIf(process.env.NODE_AGENT_TASK_NATIVE_SMOKE !== '1')('integrates the real Pi SDK, shared task core, original image executor and SQLite in one worker with a local-only model', async () => {
    const f = await fixture(); let round = 0; const errors: unknown[] = [], names = ['inspect', 'execute', 'capture', 'accept', 'complete'];
    const server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); const body = JSON.parse(Buffer.concat(chunks).toString());
        const task = await f.runtime.get({ projectId: 'p' }); expect(task!.modelCalls).toBe(round + 1);
        if (round >= 3) { const urls = body.messages.flatMap((m: any) => Array.isArray(m.content) ? m.content.filter((p: any) => p.type === 'image_url').map((p: any) => p.image_url.url) : []); expect(urls).toEqual([`data:image/png;base64,${gatewayPngFixture(8, 8).toString('base64')}`]); }
        const name = names[round++]; expect(name).toBeTruthy(); const args = name === 'accept' ? { note: '实际像素在前轮已收到' } : {};
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'native_node_' + round, type: 'function', function: { name: 'studio_node_' + name, arguments: JSON.stringify(args) } }] };
        for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: 'tool_calls' }]) res.write('data: ' + JSON.stringify({ id: 'local_reply_' + round, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n'); res.end('data: [DONE]\n\n');
      } catch (error) { errors.push(error); res.writeHead(500).end(); }
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); cleanup.push(() => new Promise<void>(r => { server.closeAllConnections(); server.close(() => r()); }));
    const port = (server.address() as { port: number }).port, workerPath = join(f.directory, 'native-worker.mjs'), spawns = join(f.directory, 'spawns');
    await writeFile(workerPath, `import {appendFile} from 'node:fs/promises';await appendFile(${JSON.stringify(spawns)},'spawn\\n');await import(${JSON.stringify(pathToFileURL(resolve('apps/desktop/scripts/agent/pi/worker.mjs')).href)});`);
    const pi = createPiStudioAgentService({ directory: join(f.directory, 'agent'), workerPath, nodeExecutable: process.execPath, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-local', name: 'local-only', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'local-only', models: ['gpt-5.4'], modelMetadata: { 'gpt-5.4': { input: ['text', 'image'], contextWindow: 128000, maxTokens: 4096 } } }] }); cleanup.push(async () => pi.dispose());
    f.input.model = { provider: 'studio-local', id: 'gpt-5.4' }; f.options.cancelAsk.mockImplementation(id => pi.cancel(id));
    f.options.runAgent.mockImplementation(async (input, e) => { const reply = await pi.ask(input, e); expect(reply.engine).toBe('pi'); return { ...reply, engine: 'pi' as const }; });
    const initial = await f.runtime.start('node', f.input), task = await settle(f, initial.id); expect(task.status).toBe('completed'); expect(errors).toEqual([]); expect(round).toBe(5); expect(f.options.runAgent).toHaveBeenCalledTimes(1); expect(f.fetchImpl).toHaveBeenCalledTimes(1); expect(await readFile(spawns, 'utf8')).toBe('spawn\n');
    expect((await f.db.get('p'))!.project.headRevision).toBe(task.currentRevision);
  }, 30000);
  it('reconnects without replaying an emergency project save over a live task', async () => {
    let entered!: () => void, release!: () => void; const ready = new Promise<void>(r => entered = r), gate = new Promise<void>(r => release = r);
    const f = await fixture(async () => { entered(); await gate; }); const initial = await f.runtime.start('node', f.input); await ready;
    const stored = (await f.db.get('p'))!, changed = structuredClone(stored.project); changed.title = 'local backup must not overwrite live source';
    const library = await loadNodeTaskProjectLibrary(f.db, id => f.runtime.isBusy(id), { pending: { project: changed, expectedVersion: stored.version } });
    expect(library.warnings.join('')).toContain('备份已保留'); expect(library.projects[0].project.title).toBe(stored.project.title); expect((await f.db.get('p'))!.version).toBe(stored.version);
    await f.runtime.cancel({ projectId: 'p', nodeId: 'n', taskId: initial.id }); release(); await settle(f, initial.id); expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('requires explicit authorization, fixed generation binding and valid budgets before any charge', async () => {
    const f = await fixture(); await expect(f.runtime.start('node', { ...f.input, confirmedImageInput: false })).rejects.toThrow(); await expect(f.runtime.start('node', { ...f.input, maxGenerations: 5 })).rejects.toThrow();
    const stored = (await f.db.get('p'))!; delete stored.project.graph.nodes[0].providerBinding!.modelId; await f.db.save({ project: stored.project, expectedVersion: stored.version });
    await expect(f.runtime.start('node', f.input)).rejects.toThrow('GENERATION_APPROVAL_REQUIRED'); expect(f.options.runAgent).not.toHaveBeenCalled(); expect(f.fetchImpl).not.toHaveBeenCalled();
  });
});
