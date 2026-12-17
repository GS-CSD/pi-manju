import { describe, expect, it } from "vitest";
import { createJarvisRuntime } from "../createRuntime";

describe("createJarvisRuntime", () => {
  it("updates state when an event is published", () => {
    const runtime = createJarvisRuntime();

    runtime.publish({
      id: "evt_1",
      type: "voice.state_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "runtime",
      payload: {
        state: "processing",
        transcript: "summarize this folder"
      }
    });

    expect(runtime.getState().voice.state).toBe("processing");
    expect(runtime.getState().voice.transcript).toBe("summarize this folder");
  });

  it("notifies state subscribers", () => {
    const runtime = createJarvisRuntime();
    const states: string[] = [];

    const unsubscribe = runtime.subscribeState(state => {
      states.push(state.voice.state);
    });

    runtime.publish({
      id: "evt_2",
      type: "voice.state_changed",
      timestamp: "2026-05-08T00:00:00.000Z",
      source: "runtime",
      payload: {
        state: "speaking"
      }
    });

    unsubscribe();

    expect(states).toEqual(["speaking"]);
  });

  it("exposes the agent scheduler with safe default fallbacks", () => {
    const runtime = createJarvisRuntime({
      scheduler: {
        agents: [
          {
            id: "research_agent",
            role: "research",
            capabilities: ["research"],
            fallbackRole: "root"
          },
          {
            id: "root_agent",
            role: "root",
            capabilities: ["research", "chat"]
          }
        ],
        circuitFailureThreshold: 1
      }
    });

    runtime.scheduler.recordResult({
      taskId: "task_1",
      agentId: "research_agent",
      ok: false,
      retryable: true,
      error: "provider overloaded"
    });

    const decision = runtime.scheduler.plan({
      id: "task_1",
      title: "Search AI news",
      requiredCapabilities: ["research"],
      complexity: "light"
    });

    expect(decision.degraded).toBe(true);
    expect(decision.assignments[0]).toMatchObject({
      agentId: "root_agent",
      degradedFrom: "research_agent"
    });
  });

  it("exposes shared agent operation centers for durable orchestration", async () => {
    const runtime = createJarvisRuntime();

    const task = runtime.taskQueue.enqueue({
      title: "Verify generated skill",
      intent: "skill_release_task",
      priority: "high",
      createdBy: "root_agent"
    });
    runtime.agentContext.publish({
      taskId: task.id,
      fromAgentId: "root_agent",
      toAgentId: "verifier_agent",
      kind: "plan",
      payload: { steps: ["unit", "artifact"] }
    });
    const permission = runtime.permissionCenter.request({
      taskId: task.id,
      agentId: "verifier_agent",
      action: "workflow.publish",
      risk: "medium",
      summary: "Publish a verified skill workflow"
    });

    expect(runtime.taskMachine.get(task.id)?.status).toBe("queued");
    expect(runtime.agentContext.readForAgent("verifier_agent", task.id)).toHaveLength(1);
    expect(runtime.permissionCenter.canExecute(permission.id)).toBe(false);
    expect(runtime.skillReleasePipeline.releases()).toEqual([]);
  });

  it("restores shared agent operation centers from a runtime snapshot", () => {
    const runtime = createJarvisRuntime();
    const task = runtime.taskQueue.enqueue({
      title: "Continue a long media render",
      intent: "media_workflow_task",
      createdBy: "media_agent",
      runAfterMs: 0
    });
    runtime.agentContext.publish({
      taskId: task.id,
      fromAgentId: "media_agent",
      toAgentId: "verifier_agent",
      kind: "evidence",
      payload: { artifactUrl: "jarvis-preview://image/apple.png" }
    });
    const permission = runtime.permissionCenter.request({
      taskId: task.id,
      agentId: "media_agent",
      action: "workflow.publish",
      risk: "medium",
      summary: "Publish completed workflow"
    });
    const sandbox = runtime.agentSecurity.createSandboxSession({
      agentId: "media_agent",
      cwd: "C:/Users/test/Desktop/J.A.R.V.I.S",
      mode: "workspace-write",
      allowedTools: ["media.workflow.run"],
      allowedPaths: ["C:/Users/test/Desktop/J.A.R.V.I.S"],
      network: true
    });
    runtime.agentSecurity.issueCapabilityToken({
      permissionRequestId: permission.id,
      agentId: "media_agent",
      toolCallId: "workflow_run_1",
      capability: "media.workflow.run",
      ttlMs: 60_000,
      oneShot: false
    });
    const receiverSandbox = runtime.agentSecurity.createSandboxSession({
      agentId: "verifier_agent",
      cwd: "C:/Users/test/Desktop/J.A.R.V.I.S",
      mode: "read-only",
      allowedTools: ["sandbox.message.receive"],
      allowedPaths: ["C:/Users/test/Desktop/J.A.R.V.I.S"],
      network: true
    });
    runtime.agentSecurity.stopSandboxSession(sandbox.id, "replace with broker-enabled sandbox");
    const brokerSandbox = runtime.agentSecurity.createSandboxSession({
      agentId: "media_agent",
      cwd: "C:/Users/test/Desktop/J.A.R.V.I.S",
      mode: "workspace-write",
      allowedTools: ["sandbox.message.send"],
      allowedPaths: ["C:/Users/test/Desktop/J.A.R.V.I.S"],
      network: true
    });
    runtime.sandboxNetwork.send({
      fromSandboxId: brokerSandbox.id,
      toSandboxId: receiverSandbox.id,
      fromAgentId: "media_agent",
      toAgentId: "verifier_agent",
      topic: "workflow.evidence",
      payload: { artifact: "apple.mp4" }
    });
    const meetingSession = runtime.meetingAgent.createSession({
      platform: "tencent_meeting",
      mode: "virtual_member",
      meetingId: "meeting_123",
      jarvisParticipantId: "jarvis_bot",
      jarvisDisplayName: "Jarvis AI Assistant",
      status: "active",
      consent: {
        status: "granted",
        grantedBy: "host",
        grantedAtMs: 1780054800000
      },
      windowStatus: {
        status: "in_meeting",
        scannedAtMs: 1780054800000,
        activeWindowTitle: "Meeting 123 - Tencent Meeting",
        activeWindowProcess: "TencentMeeting",
        signals: ["platform_window", "meeting_title"],
        muted: false,
        candidateCount: 1
      }
    });
    runtime.meetingAgent.ingestTranscript({
      sessionId: meetingSession.id,
      transcriptId: "meeting_tr_1",
      speakerId: "host",
      text: "Jarvis, summarize this meeting",
      final: true,
      timestampMs: 1780054801000
    });
    runtime.meetingAudioBridge.registerDevice({
      id: "virtual_speaker",
      label: "VB-Cable Output",
      kind: "input",
      virtual: true
    });
    runtime.meetingAudioBridge.registerDevice({
      id: "virtual_microphone",
      label: "VB-Cable Input",
      kind: "output",
      virtual: true
    });
    const audioBridge = runtime.meetingAudioBridge.startBridge({
      meetingSessionId: meetingSession.id,
      inputDeviceId: "virtual_speaker",
      outputDeviceId: "virtual_microphone",
      asrProvider: "whisper_streaming",
      ttsProvider: "chattts",
      mode: "virtual_member"
    });
    runtime.meetingAudioBridge.updateStage(audioBridge.id, "asr", "Transcript streaming.");

    const restored = createJarvisRuntime({
      operationsSnapshot: runtime.operationsSnapshot()
    });

    expect(restored.taskMachine.get(task.id)).toMatchObject({
      id: task.id,
      status: "queued"
    });
    expect(restored.agentContext.readForAgent("verifier_agent", task.id)).toHaveLength(1);
    expect(restored.permissionCenter.get(permission.id)).toMatchObject({
      id: permission.id,
      status: "pending"
    });
    expect(restored.agentSecurity.getSandboxSession(sandbox.id)).toMatchObject({
      id: sandbox.id,
      status: "stopped"
    });
    expect(restored.operationsSnapshot().agentSecurity.capabilityTokens).toHaveLength(1);
    expect(restored.sandboxNetwork.readForSandbox(receiverSandbox.id)).toHaveLength(1);
    expect(restored.operationsSnapshot().sandboxNetwork.auditLog).toHaveLength(1);
    expect(restored.meetingAgent.getSession(meetingSession.id)).toMatchObject({
      id: meetingSession.id,
      platform: "tencent_meeting",
      status: "active"
    });
    expect(restored.operationsSnapshot().meetingAgent.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          shouldRespond: true,
          responseRequest: expect.objectContaining({
            question: "summarize this meeting"
          })
        })
      ])
    );
    expect(restored.meetingAudioBridge.getBridge(audioBridge.id)).toMatchObject({
      id: audioBridge.id,
      status: "running",
      activeStage: "asr"
    });
    expect(restored.operationsSnapshot().meetingAudioBridge.devices).toHaveLength(2);
    expect(restored.operationsSnapshot().skillReleasePipeline.center.entries).toEqual([]);
  });

  it("restores old operation snapshots that do not include agent security state", () => {
    const runtime = createJarvisRuntime();
    const task = runtime.taskQueue.enqueue({
      title: "Continue old queued task",
      intent: "legacy_task",
      createdBy: "root_agent",
      runAfterMs: 0
    });
    const snapshot = runtime.operationsSnapshot();
    const { agentSecurity: _agentSecurity, ...legacySnapshot } = snapshot;

    const restored = createJarvisRuntime({
      operationsSnapshot: legacySnapshot
    });

    expect(restored.taskMachine.get(task.id)).toMatchObject({
      id: task.id,
      status: "queued"
    });
    expect(restored.operationsSnapshot().agentSecurity).toEqual({
      capabilityTokens: [],
      sandboxSessions: []
    });
    expect(restored.operationsSnapshot().sandboxNetwork).toEqual({
      messages: [],
      auditLog: []
    });
    expect(restored.operationsSnapshot().meetingAgent).toEqual({
      sessions: [],
      decisions: []
    });
    expect(restored.operationsSnapshot().meetingAudioBridge).toEqual({
      devices: [],
      bridges: [],
      events: []
    });
  });

  it("creates agent runtime loops bound to the shared runtime", async () => {
    const runtime = createJarvisRuntime();
    const loop = runtime.createAgentLoop({
      planner: async () => ({
        intent: "chat_task",
        title: "Answer a question",
        requiredCapabilities: ["chat"],
        steps: [],
        verification: {
          agentId: "verifier_agent"
        }
      }),
      responder: async () => "loop answer"
    });

    const result = await loop.run({
      message: "hello",
      createdBy: "operator"
    });

    expect(result.status).toBe("completed");
    expect(runtime.taskMachine.get(result.taskId)).toMatchObject({
      status: "completed"
    });
  });
});
