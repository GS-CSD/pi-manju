import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Context } from '@deepseek-ai/cordis';
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm';
import SessionStore from '@deepseek-ai/dsh-session';
import SessionProjection from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native';
import AgentRegistry, { installModelSelection } from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';
import LocalAttachment from '@deepseek-ai/dsh-attachment-local';
import * as DeepSeekAdapter from '@deepseek-ai/dsh-llm-deepseek-api-key';
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl';
import { createLaunchEnvironmentSnapshot, DSH_LAUNCH_ENVIRONMENT_KEY } from '@deepseek-ai/dsh-launch-environment';

export function assertDshRuntime() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 24 || major === 24 && minor < 9) throw Error('DSH_NODE_VERSION');
}

export function dshThinkingLevel(level) {
  return ({ off: 'off', minimal: 'low', low: 'low', medium: 'high', high: 'high', xhigh: 'max', max: 'max', auto: 'auto' })[level] ?? 'high';
}

/** Explicit kernel composition: no CLI profile, shell, global plugins or telemetry. */
export async function runDshSession({ model, apiKey, thinkingLevel, systemPrompt, prompt, tools, cwd, sessionDirectory, attachmentDirectory, onTool, adapter, images = [] }) {
  assertDshRuntime();
  const effort = dshThinkingLevel(thinkingLevel);
  const ctx = new Context();
  let handle;
  try {
    ctx.provide(DSH_LAUNCH_ENVIRONMENT_KEY, createLaunchEnvironmentSnapshot([
      { source: 'process', values: apiKey ? { DEEPSEEK_API_KEY: apiKey } : {} }
    ]));
    // Keep durable image attachments scoped to this Studio project/session. The
    // package otherwise falls back to the user's global DSH_HOME, which lets
    // unrelated projects share screenshots and makes local review non-isolated.
    const dshHome = path.join(attachmentDirectory ?? sessionDirectory ?? path.join(cwd, '.jarvis-dsh', randomUUID()), 'dsh-home');
    for (const plugin of [LlmRuntime, SessionStore, SessionProjection, Tools, NativeExecutor, AgentRegistry]) await ctx.plugin(plugin);
    await ctx.plugin(LocalAttachment, { dshHome });
    await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false, includeRuntimeContext: false });
    ctx.systemPrompt.section({ name: 'studio', order: 0, complete: true, interpolate: false, text: systemPrompt });
    const provider = 'deepseek-official';
    if (adapter) ctx.llm.registerAdapter([provider], adapter);
    else {
      const configured = DeepSeekAdapter.resolveAdapterOptions({}).models.find(item => item.id === model.id);
      if (!configured || !apiKey || !/^https:\/\/api\.deepseek\.com\/?(?:v1\/?)?$/.test(model.baseUrl ?? '')) throw Error('PI_MODEL_UNAVAILABLE');
      await ctx.plugin(DeepSeekAdapter, { models: [configured], ...(effort === 'auto' ? {} : { reasoningEffort: effort }) });
    }
    const allowed = new Set();
    for (const tool of tools) {
      if (allowed.has(tool.name)) throw Error('PI_TOOL_BOUNDARY');
      allowed.add(tool.name);
      ctx.tools.register({
        name: tool.name, description: tool.description,
        parameters: JSON.parse(JSON.stringify(tool.parameters)),
        output: { schema: {}, render: (_args, value) => value.content },
        execute: async (args, exec) => {
          onTool?.(tool.name);
          const value = await tool.execute(randomUUID(), args, exec.signal, () => {});
          // This adapter has no verified tool-result image protocol. Reject explicitly;
          // never silently turn a visual review into a text-only observation.
          if (value.content.some(block => block.type !== 'text')) {
            return { content: [{ type: 'text', text: 'DSH_TOOL_IMAGES_UNSUPPORTED: tool-result images are not supported by this adapter; visual review cannot proceed.' }] };
          }
          return { content: value.content.map(block => ({ type: 'text', text: block.text })) };
        }
      });
    }
    let marker;
    let sessionId;
    if (sessionDirectory) {
      const root = path.join(sessionDirectory, 'dsh');
      await mkdir(root, { recursive: true, mode: 0o700 });
      marker = path.join(root, 'active-session');
      try { sessionId = (await readFile(marker, 'utf8')).trim(); if (!/^studio-[a-f0-9-]{36}$/.test(sessionId)) throw Error('DSH_RUNTIME_ERROR'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await ctx.plugin(Persistence, { root: path.join(root, 'sessions'), compression: 'none' });
    }
    await ctx.plugin(AgentLoop, { agents: [], maxParallelToolCalls: 1 });
    const selection = { provider, model: model.id, ...(effort === 'auto' ? {} : { reasoningEffort: effort }) };
    const setup = (agentCtx, agent) => { installModelSelection(agentCtx); agent.model.select(selection); };
    handle = sessionId
      ? await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions: selection, setup })
      : await ctx.agents.create({ sessionId: `studio-${randomUUID()}`, meta: { cwd }, agentOptions: selection, setup });
    if (marker && !sessionId) await writeFile(marker, handle.agent.id, { mode: 0o600 });
    const agent = handle.agent;
    const start = agent.session.snapshotEvents().length;
    const promptContent = [{ type: 'text', text: `${prompt}${images.length ? '\n\n这是一张当前建模 WebGL 预览截图。它是本轮视觉证据；只报告截图中实际可见的问题，并把修正提交为待审阅草案。' : ''}` }, ...images.map((dataUrl, index) => {
      const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!match) throw Error('PI_REPLY_INVALID');
      const extension = match[1].slice('image/'.length).replace('jpeg', 'jpg');
      return { type: 'image', mediaType: match[1], data: match[2], name: `scene-review-${index + 1}.${extension}` };
    })];
    const admitted = await ctx.attachments.admitPromptContent(promptContent);
    agent.followup(createUserMessage({ content: admitted, source: { kind: 'user' } }));
    await agent.whenIdle();
    const events = agent.session.snapshotEvents().slice(start);
    const end = events.findLast(event => event.type === 'turn/end');
    if (end?.data.reason.kind !== 'completed') throw Error('DSH_RUNTIME_ERROR', { cause: end?.data.reason });
    const message = events.findLast(event => event.type === 'assistant/message');
    const text = message?.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
    if (!text?.trim() || Buffer.byteLength(text) > 1024 * 1024) throw Error('PI_RESPONSE_LIMIT');
    return { text, thinkingLevel: effort };
  } finally {
    await handle?.dispose();
    await ctx.fiber.dispose();
  }
}
