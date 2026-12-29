// Mock-only admission tests: no Blender, worker, provider, database or paid calls.
import { beforeEach, expect, it, vi } from 'vitest';
const s = vi.hoisted(() => ({
  busy: false, fullBusy: false, agentBusy: false, nodeBusy: false, motionBusy: false,
  calls: vi.fn(async (..._args: unknown[]) => undefined), save: vi.fn(async () => undefined),
  idle: undefined as undefined | ((id: string) => Promise<void>),
  render: vi.fn(async (..._args: unknown[]): Promise<void> => undefined),
}));
vi.mock('../videoStudioSecrets', () => ({ ensureFileSecretKey: vi.fn(), createFileSecretStore: vi.fn(), createWindowsSecretStore: vi.fn() }));
vi.mock('../videoStudioService', () => ({ createJsonVideoStudioProviderStore: vi.fn(), createVideoStudioService: () => ({}) }));
vi.mock('../libtv/client', () => ({ createLibTVClient: () => ({}), withLibTV: () => ({ service: {}, executionStore: {} }) }));
vi.mock('../libtv/generate', () => ({ createLibTVGenerator: vi.fn(), createLibTVRecovery: vi.fn() }));
vi.mock('../providerLayoutStore', () => ({ createProviderLayoutStore: () => ({}) }));
vi.mock('../modelVisibilityStore', () => ({ createModelVisibilityStore: () => ({}) }));
vi.mock('../media/mediaStorageService', () => ({ createMediaStorageService: () => ({}) }));
vi.mock('../blenderSceneRenderService', () => ({ createBlenderSceneRenderService: () => ({ render: s.render }) }));
vi.mock('../canvas/scene/sceneReviewEvidence', () => ({ createSceneReviewEvidenceStore: () => ({}) }));
vi.mock('../canvas/scene/threeSmoke', () => ({ createThreeSmokeTest: vi.fn() }));
vi.mock('../canvas/motion/service', () => ({ createMotionRenderService: () => ({ start: s.calls, isBusy: () => s.motionBusy }) }));
vi.mock('../canvas/scene/fullSceneService', () => ({ createFullSceneService: () => ({ start: s.calls, review: s.calls, isBusy: () => s.fullBusy }) }));
vi.mock('../videoStudioExecutionService', () => ({ createJsonVideoStudioJobStore: vi.fn(), createVideoStudioExecutionService: () => new Proxy({ assertProjectDeletable: vi.fn(async () => {}) }, { get: (target, key) => Reflect.get(target, key) ?? s.calls }) }));
vi.mock('../canvas/history/studioNodeHistoryJobs', () => ({ withStudioNodeHistoryJobs: vi.fn() }));
vi.mock('../canvas/workflow/canvasWorkflowStore', () => ({ createJsonCanvasWorkflowStore: vi.fn() }));
vi.mock('../canvas/scene/blenderGatewayClient', () => ({ createBlenderGatewayClient: vi.fn() }));
vi.mock('../canvas/scene/blenderGatewayService', () => ({ createBlenderGatewayService: () => ({ bridge: { captureBlenderEvidence: s.calls, reviewBlenderEvidence: s.calls } }) }));
vi.mock('../agent/pi/chatHistoryImport', () => ({ createStudioChatReader: vi.fn() }));
vi.mock('../agent/pi/tools', () => ({ createPiStudioTools: () => ({}) }));
vi.mock('../agent/pi/localCodexLogin', () => ({ createLocalCodexLoginProbe: vi.fn() }));
vi.mock('../agent/pi/copilotAccount', () => ({ createCopilotAccount: () => ({}) }));
vi.mock('../agent/pi/subscriptionAccounts', () => ({ createSubscriptionAccounts: () => ({}) }));
vi.mock('../agent/agentService', () => ({ createStudioAgentService: () => ({ ask: s.calls, isBusyForTask: () => s.agentBusy, isBusyForDeletion: () => s.agentBusy }) }));
vi.mock('../canvas/execution/nodeAgentTaskRuntime', async importOriginal => ({ ...await importOriginal<typeof import('../canvas/execution/nodeAgentTaskRuntime')>(), createNodeAgentTaskRuntime: () => ({ start: s.calls, register: vi.fn(), isBusy: () => s.nodeBusy }) }));
vi.mock('../canvas/execution/nodeAutomationAdapter', () => ({ createNodeAutomationAdapter: vi.fn() }));
vi.mock('../canvas/scene/fullSceneAutomation', () => ({ createFullSceneAutomation: () => ({ start: s.calls }) }));
vi.mock('../canvas/scene/blenderProductionService', () => ({ createBlenderProductionService: () => ({}) }));
vi.mock('../canvas/scene/blenderProductionBridge', () => ({ createBlenderProductionBridge: (options: { assertIdle: typeof s.idle }) => { s.idle = options.assertIdle; return { api: {}, isBusy: () => s.busy }; } }));
import { createPreviewStudioBridge } from '../videoStudioPreview';
function setup() {
  return createPreviewStudioBridge('mock-only', undefined, { isDeleted: async () => false, save: s.save } as never);
}
beforeEach(() => { vi.clearAllMocks(); s.busy = s.fullBusy = s.agentBusy = s.nodeBusy = s.motionBusy = false; });
it('b34/safety/admission blocks direct starts and deletion while production is reserved/running, but permits save/flush and pause', async () => {
  const bridge = setup(); s.busy = true;
  for (const method of ['startCodeMotionRender', 'startNodeAgentTask', 'startFullSceneAutomation', 'renderModelingScene', 'startFullScene', 'reviewFullScene', 'askPiStudioAgent', 'captureBlenderEvidence', 'reviewBlenderEvidence', 'startAutonomousNode', 'startWorkflow', 'submitNode', 'resumeNode'] as const) {
    await expect(Promise.resolve().then(() => (bridge[method] as Function)({}))).rejects.toThrow(/BUSY/);
  }
  for (const type of ['resume', 'reconcile', 'priority', 'policy']) await expect(bridge.controlWorkflow!({ type } as never)).rejects.toThrow(/BUSY/);
  await expect(bridge.deleteStoredProject!({ id: 'p', expectedVersion: 1, confirmationTitle: 'P' })).rejects.toThrow('任务');
  expect(s.calls).not.toHaveBeenCalled(); expect(s.render).not.toHaveBeenCalled();
  await bridge.saveStoredProject!({ project: { id: 'p' } } as never); expect(s.save).toHaveBeenCalledOnce();
  await bridge.controlWorkflow!({ type: 'pause' } as never); expect(s.calls).toHaveBeenCalledOnce();
  s.busy = false; await bridge.startAutonomousNode!({} as never); expect(s.calls).toHaveBeenCalledTimes(2);
});
it('b34/safety/admission checks legacy activity without self-locking production reservation', async () => {
  setup(); s.busy = true;
  await expect(s.idle!('p')).resolves.toBeUndefined();
  for (const key of ['fullBusy', 'agentBusy', 'nodeBusy', 'motionBusy'] as const) {
    s[key] = true; await expect(s.idle!('p')).rejects.toThrow('BLENDER_PRODUCTION_BUSY'); s[key] = false;
  }
});
it('b34/safety/admission holds reverse admission for the lifetime of a legacy modeling render', async () => {
  const bridge = setup(); let finish!: () => void;
  s.render.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const rendering = bridge.renderModelingScene!({} as never);
  await vi.waitFor(() => expect(s.render).toHaveBeenCalledOnce());
  await expect(s.idle!('p')).rejects.toThrow('BLENDER_PRODUCTION_BUSY');
  finish(); await rendering; await expect(s.idle!('p')).resolves.toBeUndefined();
});
