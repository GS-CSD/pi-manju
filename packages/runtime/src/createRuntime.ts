import type { JarvisEvent } from "@jarvis/shared";
import {
  createAgentRuntimeLoop,
  type AgentRuntimeLoop,
  type AgentRuntimeLoopOptions
} from "./agentLoop";
import {
  createAgentSecurityController,
  type AgentSecurityController,
  type AgentSecuritySnapshot
} from "./agentSecurity";
import { createEventBus } from "./eventBus";
import {
  createAgentContextProtocol,
  createLongRunningTaskQueue,
  createPermissionCenter,
  createSkillReleasePipeline,
  createTaskStateMachine,
  type AgentContextProtocol,
  type AgentContextSnapshot,
  type LongRunningTaskQueue,
  type LongRunningTaskQueueSnapshot,
  type PermissionCenter,
  type PermissionCenterSnapshot,
  type SkillReleasePipeline,
  type SkillReleasePipelineSnapshot,
  type TaskStateMachine
} from "./agentOps";
import { createAgentScheduler, type AgentScheduler, type AgentSchedulerOptions } from "./scheduler";
import {
  createSandboxNetworkBroker,
  type SandboxNetworkBroker,
  type SandboxNetworkSnapshot
} from "./sandboxNetwork";
import {
  createMeetingAgentController,
  type MeetingAgentController,
  type MeetingAgentSnapshot
} from "./meetingAgent";
import {
  createMeetingAudioBridgeController,
  type MeetingAudioBridgeController,
  type MeetingAudioBridgeSnapshot
} from "./meetingAudioBridge";
import { createInitialJarvisState, reduceJarvisState, type JarvisState } from "./state";

export type StateListener = (state: JarvisState) => void;

export type JarvisRuntime = {
  publish(event: JarvisEvent): void;
  getState(): JarvisState;
  subscribeState(listener: StateListener): () => void;
  history(): JarvisEvent[];
  scheduler: AgentScheduler;
  taskMachine: TaskStateMachine;
  taskQueue: LongRunningTaskQueue;
  agentContext: AgentContextProtocol;
  permissionCenter: PermissionCenter;
  agentSecurity: AgentSecurityController;
  sandboxNetwork: SandboxNetworkBroker;
  meetingAgent: MeetingAgentController;
  meetingAudioBridge: MeetingAudioBridgeController;
  skillReleasePipeline: SkillReleasePipeline;
  operationsSnapshot(): JarvisOperationsSnapshot;
  createAgentLoop(options: Omit<AgentRuntimeLoopOptions, "runtime">): AgentRuntimeLoop;
};

export type JarvisRuntimeOptions = {
  scheduler?: AgentSchedulerOptions;
  operationsSnapshot?: Partial<JarvisOperationsSnapshot>;
};

export type JarvisOperationsSnapshot = {
  taskQueue: LongRunningTaskQueueSnapshot;
  agentContext: AgentContextSnapshot;
  permissionCenter: PermissionCenterSnapshot;
  agentSecurity: AgentSecuritySnapshot;
  sandboxNetwork: SandboxNetworkSnapshot;
  meetingAgent: MeetingAgentSnapshot;
  meetingAudioBridge: MeetingAudioBridgeSnapshot;
  skillReleasePipeline: SkillReleasePipelineSnapshot;
};

const DEFAULT_AGENT_SCHEDULER_OPTIONS: AgentSchedulerOptions = {
  agents: [
    {
      id: "root_agent",
      role: "root",
      capabilities: ["chat", "research", "synthesis"],
      priority: 10
    },
    {
      id: "research_agent",
      role: "research",
      capabilities: ["research"],
      fallbackRole: "root",
      priority: 20
    },
    {
      id: "browser_agent",
      role: "browser",
      capabilities: ["research", "browser"],
      fallbackRole: "research",
      priority: 15
    },
    {
      id: "desktop_agent",
      role: "desktop",
      capabilities: ["desktop"],
      fallbackRole: "root",
      priority: 15
    },
    {
      id: "code_agent",
      role: "code",
      capabilities: ["code", "research"],
      fallbackRole: "root",
      priority: 15
    },
    {
      id: "image_agent",
      role: "image",
      capabilities: ["synthesis"],
      fallbackRole: "root",
      priority: 14
    },
    {
      id: "verifier_agent",
      role: "verifier",
      capabilities: ["verify", "research"],
      fallbackRole: "root",
      priority: 12
    }
  ]
};

export function createJarvisRuntime(options: JarvisRuntimeOptions = {}): JarvisRuntime {
  const bus = createEventBus();
  const stateListeners = new Set<StateListener>();
  let state = createInitialJarvisState();
  const scheduler = createAgentScheduler(options.scheduler ?? DEFAULT_AGENT_SCHEDULER_OPTIONS);
  const taskMachine = createTaskStateMachine({ seedTasks: options.operationsSnapshot?.taskQueue?.tasks });
  const taskQueue = createLongRunningTaskQueue({
    machine: taskMachine,
    snapshot: options.operationsSnapshot?.taskQueue
  });
  const agentContext = createAgentContextProtocol({ snapshot: options.operationsSnapshot?.agentContext });
  const permissionCenter = createPermissionCenter({ snapshot: options.operationsSnapshot?.permissionCenter });
  const agentSecurity = createAgentSecurityController({ snapshot: options.operationsSnapshot?.agentSecurity });
  const sandboxNetwork = createSandboxNetworkBroker({
    security: agentSecurity,
    snapshot: options.operationsSnapshot?.sandboxNetwork
  });
  const meetingAgent = createMeetingAgentController({
    snapshot: options.operationsSnapshot?.meetingAgent
  });
  const meetingAudioBridge = createMeetingAudioBridgeController({
    snapshot: options.operationsSnapshot?.meetingAudioBridge
  });
  const skillReleasePipeline = createSkillReleasePipeline({
    snapshot: options.operationsSnapshot?.skillReleasePipeline
  });

  bus.subscribe(event => {
    state = reduceJarvisState(state, event);
    for (const listener of stateListeners) {
      listener(state);
    }
  });

  return {
    publish(event) {
      bus.publish(event);
    },

    getState() {
      return state;
    },

    subscribeState(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },

    history() {
      return bus.history();
    },

    scheduler,
    taskMachine,
    taskQueue,
    agentContext,
    permissionCenter,
    agentSecurity,
    sandboxNetwork,
    meetingAgent,
    meetingAudioBridge,
    skillReleasePipeline,

    operationsSnapshot() {
      return {
        taskQueue: taskQueue.snapshot(),
        agentContext: agentContext.snapshot(),
        permissionCenter: permissionCenter.snapshot(),
        agentSecurity: agentSecurity.snapshot(),
        sandboxNetwork: sandboxNetwork.snapshot(),
        meetingAgent: meetingAgent.snapshot(),
        meetingAudioBridge: meetingAudioBridge.snapshot(),
        skillReleasePipeline: skillReleasePipeline.snapshot()
      };
    },

    createAgentLoop(loopOptions) {
      return createAgentRuntimeLoop({
        runtime: this,
        ...loopOptions
      });
    }
  };
}
