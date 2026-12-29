// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEmptyVideoProject, webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { createPiStudioAgentService, piStudioRequestTimeoutMs, type PiStudioAgentInput } from '../agent/pi/agentService';

function fixture(): PiStudioAgentInput {
  const project = createEmptyVideoProject({ id: 'budget', title: 'Scene', prompt: 'Review', initialRevisionId: 'r1', createdAt: '2026-12-07T00:00:00Z' });
  project.graph.nodes.push({ id: 'scene', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { modelingPlan: { version: 2, kind: 'blender-program', title: 'Full scene', script: '# full source\n' + 'x = 1\n'.repeat(4400) } }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  return { requestId: 'review', project, request: '复核实际三帧', selectedNodeId: 'scene', modelingIteration: true, imageDataUrls: Array(3).fill('data:image/png;base64,aGVsbG8=') };
}

describe('Pi Studio request deadline budget', () => {
  it('allows ten minutes for a valid v2 full-scene three-frame iteration without mutating input', () => {
    const input = fixture();
    const original = structuredClone(input);
    expect(piStudioRequestTimeoutMs(input)).toBe(600_000);
    expect(input).toEqual(original);
  });

  it.each([
    ['v1', (input: PiStudioAgentInput) => { input.project.graph.nodes[0].params.modelingPlan = webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'Cube', shape: 'cube' }] }); }],
    ['missing plan', (input: PiStudioAgentInput) => { delete input.project.graph.nodes[0].params.modelingPlan; }],
    ['invalid v2', (input: PiStudioAgentInput) => { input.project.graph.nodes[0].params.modelingPlan = { version: 2, kind: 'blender-program', title: 'Bad', script: ' ' }; }],
    ['unknown plan fields', (input: PiStudioAgentInput) => { Object.assign(input.project.graph.nodes[0].params.modelingPlan as object, { extra: true }); }],
    ['wrong capability', (input: PiStudioAgentInput) => { input.project.graph.nodes[0].capabilityId = 'image.generate'; }],
    ['wrong selection', (input: PiStudioAgentInput) => { input.selectedNodeId = 'other'; }],
    ['no selection', (input: PiStudioAgentInput) => { delete input.selectedNodeId; }],
    ['no images', (input: PiStudioAgentInput) => { delete input.imageDataUrls; }],
    ['zero images', (input: PiStudioAgentInput) => { input.imageDataUrls = []; }],
    ['two images', (input: PiStudioAgentInput) => { input.imageDataUrls!.pop(); }],
    ['four images', (input: PiStudioAgentInput) => { input.imageDataUrls!.push('data:image/png;base64,aGVsbG8='); }],
    ['ordinary chat', (input: PiStudioAgentInput) => { delete input.modelingIteration; }],
    ['visual review only', (input: PiStudioAgentInput) => { delete input.modelingIteration; input.visualReview = true; }],
    ['non-true iteration', (input: PiStudioAgentInput) => { Object.assign(input, { modelingIteration: 'true' }); }],
  ] as const)('keeps five minutes for %s', (_name, change) => {
    const input = fixture();
    change(input);
    expect(piStudioRequestTimeoutMs(input)).toBe(300_000);
  });

  it('ignores timeout fields in the request body', () => {
    const input = fixture();
    Object.assign(input, { timeoutMs: 1, timeout: 1 });
    expect(piStudioRequestTimeoutMs(input)).toBe(600_000);
    delete input.modelingIteration;
    Object.assign(input, { timeoutMs: 900_000 });
    expect(piStudioRequestTimeoutMs(input)).toBe(300_000);
  });

  it.each([0, 25, 300_000, 900_000])('preserves explicit constructor timeout %i unchanged', timeoutMs => {
    expect(piStudioRequestTimeoutMs(fixture(), { timeoutMs })).toBe(timeoutMs);
  });

  it('uses the short constructor override in ask even for a valid full-scene iteration (fake worker only)', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'pi-request-budget-'));
    const workerPath = path.join(directory, 'worker.mjs');
    await writeFile(workerPath, 'process.stdin.resume(); setInterval(() => {}, 1000);');
    const service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, timeoutMs: 25 });
    try {
      await expect(service.ask(fixture())).rejects.toMatchObject({ code: 'PI_TIMEOUT' });
    } finally {
      service.dispose();
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 5000);
});
