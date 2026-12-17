import { describe, expect, it } from "vitest";
import { createAgentSecurityController } from "../agentSecurity";

describe("agent security controller", () => {
  it("issues one-shot capability tokens from approved permission requests", () => {
    const security = createAgentSecurityController({
      nowMs: () => 1_000,
      id: prefix => `${prefix}_1`
    });

    const token = security.issueCapabilityToken({
      permissionRequestId: "perm_1",
      agentId: "code_agent",
      toolCallId: "write_1",
      capability: "file.write",
      allowedPaths: ["C:/repo/notes.txt"],
      ttlMs: 500,
      oneShot: true
    });

    expect(
      security.authorizeToolCall({
        tokenId: token.id,
        agentId: "code_agent",
        toolCallId: "write_1",
        capability: "file.write",
        path: "C:/repo/notes.txt"
      })
    ).toMatchObject({ ok: true });

    expect(
      security.authorizeToolCall({
        tokenId: token.id,
        agentId: "code_agent",
        toolCallId: "write_1",
        capability: "file.write",
        path: "C:/repo/notes.txt"
      })
    ).toMatchObject({
      ok: false,
      reason: "capability_token_consumed"
    });
  });

  it("rejects expired tokens and path escalation attempts", () => {
    let currentMs = 1_000;
    const security = createAgentSecurityController({
      nowMs: () => currentMs,
      id: prefix => `${prefix}_1`
    });

    const token = security.issueCapabilityToken({
      permissionRequestId: "perm_1",
      agentId: "code_agent",
      toolCallId: "write_1",
      capability: "file.write",
      allowedPaths: ["C:/repo"],
      ttlMs: 500,
      oneShot: false
    });

    expect(
      security.authorizeToolCall({
        tokenId: token.id,
        agentId: "code_agent",
        toolCallId: "write_1",
        capability: "file.write",
        path: "C:/repo/sub/notes.txt"
      })
    ).toMatchObject({ ok: true });

    expect(
      security.authorizeToolCall({
        tokenId: token.id,
        agentId: "code_agent",
        toolCallId: "write_1",
        capability: "file.write",
        path: "C:/outside/notes.txt"
      })
    ).toMatchObject({
      ok: false,
      reason: "path_not_allowed"
    });

    expect(
      security.authorizeToolCall({
        tokenId: token.id,
        agentId: "code_agent",
        toolCallId: "write_1",
        capability: "file.write",
        path: "C:/repo/../outside/notes.txt"
      })
    ).toMatchObject({
      ok: false,
      reason: "path_not_allowed"
    });

    currentMs = 1_501;
    expect(
      security.authorizeToolCall({
        tokenId: token.id,
        agentId: "code_agent",
        toolCallId: "write_1",
        capability: "file.write",
        path: "C:/repo/sub/notes.txt"
      })
    ).toMatchObject({
      ok: false,
      reason: "capability_token_expired"
    });
  });

  it("creates isolated sandbox sessions with per-agent tool and path limits", () => {
    const security = createAgentSecurityController({
      nowMs: () => 1_000,
      id: prefix => `${prefix}_1`
    });

    const sandbox = security.createSandboxSession({
      agentId: "code_agent",
      cwd: "C:/repo",
      mode: "workspace-write",
      allowedTools: ["file.read", "file.write"],
      allowedPaths: ["C:/repo"],
      network: false,
      resourceLimits: {
        timeoutMs: 30_000,
        maxMemoryMb: 512,
        maxOutputBytes: 100_000
      }
    });

    expect(security.getSandboxSession(sandbox.id)).toMatchObject({
      id: sandbox.id,
      status: "active",
      agentId: "code_agent",
      network: false
    });

    expect(security.canUseSandboxTool(sandbox.id, "file.write", "C:/repo/file.txt")).toMatchObject({ ok: true });
    expect(security.canUseSandboxTool(sandbox.id, "shell.run", "C:/repo")).toMatchObject({
      ok: false,
      reason: "tool_not_allowed"
    });
    expect(security.canUseSandboxTool(sandbox.id, "file.write", "C:/outside/file.txt")).toMatchObject({
      ok: false,
      reason: "path_not_allowed"
    });
  });

  it("restores tokens and sandbox sessions from snapshots", () => {
    const security = createAgentSecurityController({
      nowMs: () => 1_000,
      id: prefix => `${prefix}_1`
    });
    security.issueCapabilityToken({
      permissionRequestId: "perm_1",
      agentId: "code_agent",
      toolCallId: "write_1",
      capability: "file.write",
      allowedPaths: ["C:/repo"],
      ttlMs: 5_000,
      oneShot: false
    });
    const sandbox = security.createSandboxSession({
      agentId: "code_agent",
      cwd: "C:/repo",
      mode: "workspace-write",
      allowedTools: ["file.read"],
      allowedPaths: ["C:/repo"],
      network: false
    });

    const restored = createAgentSecurityController({
      nowMs: () => 1_001,
      snapshot: security.snapshot()
    });

    expect(restored.getSandboxSession(sandbox.id)).toMatchObject({
      id: sandbox.id,
      status: "active"
    });
    expect(restored.snapshot().capabilityTokens).toHaveLength(1);
  });
});
