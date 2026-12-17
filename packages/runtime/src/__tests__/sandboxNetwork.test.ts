import { describe, expect, it } from "vitest";
import { createAgentSecurityController } from "../agentSecurity";
import { createSandboxNetworkBroker } from "../sandboxNetwork";

describe("sandbox network broker", () => {
  it("delivers messages only through active network-enabled sandboxes with send and receive tools", () => {
    let sequence = 0;
    const security = createAgentSecurityController({
      nowMs: () => 1_000,
      id: prefix => `${prefix}_${++sequence}`
    });
    const broker = createSandboxNetworkBroker({
      security,
      nowMs: () => 1_000,
      id: prefix => `${prefix}_${++sequence}`
    });
    const sender = security.createSandboxSession({
      agentId: "root_agent",
      cwd: "C:/repo",
      mode: "read-only",
      allowedTools: ["sandbox.message.send"],
      allowedPaths: ["C:/repo"],
      network: true
    });
    const receiver = security.createSandboxSession({
      agentId: "code_agent",
      cwd: "C:/repo",
      mode: "workspace-write",
      allowedTools: ["sandbox.message.receive"],
      allowedPaths: ["C:/repo"],
      network: true
    });

    const result = broker.send({
      fromSandboxId: sender.id,
      toSandboxId: receiver.id,
      fromAgentId: "root_agent",
      toAgentId: "code_agent",
      topic: "plan.review",
      payload: { step: "inspect files" },
      ttlMs: 30_000
    });

    expect(result).toMatchObject({ ok: true });
    expect(broker.readForSandbox(receiver.id)).toMatchObject([
      {
        fromSandboxId: sender.id,
        toSandboxId: receiver.id,
        topic: "plan.review",
        payload: { step: "inspect files" },
        status: "delivered"
      }
    ]);
    expect(broker.auditLog()).toMatchObject([
      {
        ok: true,
        fromSandboxId: sender.id,
        toSandboxId: receiver.id,
        topic: "plan.review"
      }
    ]);
  });

  it("blocks direct sandbox messages when either side disables network or lacks the broker tool", () => {
    let sequence = 0;
    const security = createAgentSecurityController({
      nowMs: () => 1_000,
      id: prefix => `${prefix}_${++sequence}`
    });
    const broker = createSandboxNetworkBroker({
      security,
      nowMs: () => 1_000,
      id: prefix => `${prefix}_${++sequence}`
    });
    const sender = security.createSandboxSession({
      agentId: "root_agent",
      cwd: "C:/repo",
      mode: "read-only",
      allowedTools: ["sandbox.message.send"],
      allowedPaths: ["C:/repo"],
      network: false
    });
    const receiver = security.createSandboxSession({
      agentId: "code_agent",
      cwd: "C:/repo",
      mode: "workspace-write",
      allowedTools: [],
      allowedPaths: ["C:/repo"],
      network: true
    });

    expect(
      broker.send({
        fromSandboxId: sender.id,
        toSandboxId: receiver.id,
        fromAgentId: "root_agent",
        toAgentId: "code_agent",
        topic: "plan.review",
        payload: { step: "inspect files" }
      })
    ).toMatchObject({
      ok: false,
      reason: "sandbox_network_disabled"
    });

    expect(broker.auditLog()[0]).toMatchObject({
      ok: false,
      reason: "sandbox_network_disabled"
    });
  });

  it("restores messages and audit records from a snapshot", () => {
    let sequence = 0;
    const security = createAgentSecurityController({
      nowMs: () => 1_000,
      id: prefix => `${prefix}_${++sequence}`
    });
    const sender = security.createSandboxSession({
      agentId: "root_agent",
      cwd: "C:/repo",
      mode: "read-only",
      allowedTools: ["sandbox.message.send"],
      allowedPaths: ["C:/repo"],
      network: true
    });
    const receiver = security.createSandboxSession({
      agentId: "code_agent",
      cwd: "C:/repo",
      mode: "workspace-write",
      allowedTools: ["sandbox.message.receive"],
      allowedPaths: ["C:/repo"],
      network: true
    });
    const broker = createSandboxNetworkBroker({
      security,
      nowMs: () => 1_000,
      id: prefix => `${prefix}_${++sequence}`
    });
    broker.send({
      fromSandboxId: sender.id,
      toSandboxId: receiver.id,
      fromAgentId: "root_agent",
      topic: "plan.review",
      payload: { ok: true }
    });

    const restored = createSandboxNetworkBroker({
      security,
      nowMs: () => 1_001,
      snapshot: broker.snapshot()
    });

    expect(restored.readForSandbox(receiver.id)).toHaveLength(1);
    expect(restored.auditLog()).toHaveLength(1);
  });
});
