import type {
  AgentSecurityController,
  AgentSecurityDenyReason,
  SandboxSession
} from "./agentSecurity";

export type SandboxNetworkMessageStatus = "delivered" | "acknowledged" | "expired";

export type SandboxNetworkMessage = {
  id: string;
  fromSandboxId: string;
  toSandboxId: string;
  fromAgentId: string;
  toAgentId?: string;
  topic: string;
  payload: unknown;
  createdAtMs: number;
  expiresAtMs?: number;
  status: SandboxNetworkMessageStatus;
};

export type SandboxNetworkAuditEntry = {
  id: string;
  timestampMs: number;
  ok: boolean;
  fromSandboxId: string;
  toSandboxId: string;
  fromAgentId: string;
  toAgentId?: string;
  topic: string;
  reason?: SandboxNetworkDenyReason;
  messageId?: string;
};

export type SandboxNetworkSnapshot = {
  messages: SandboxNetworkMessage[];
  auditLog: SandboxNetworkAuditEntry[];
};

export type SandboxNetworkDenyReason =
  | AgentSecurityDenyReason
  | "sandbox_network_disabled"
  | "agent_mismatch"
  | "payload_too_large"
  | "invalid_payload";

export type SandboxNetworkSendInput = {
  fromSandboxId: string;
  toSandboxId: string;
  fromAgentId: string;
  toAgentId?: string;
  topic: string;
  payload: unknown;
  ttlMs?: number;
};

export type SandboxNetworkSendResult =
  | {
      ok: true;
      message: SandboxNetworkMessage;
    }
  | {
      ok: false;
      reason: SandboxNetworkDenyReason;
    };

export type SandboxNetworkBroker = {
  send(input: SandboxNetworkSendInput): SandboxNetworkSendResult;
  readForSandbox(sandboxId: string): SandboxNetworkMessage[];
  acknowledge(messageId: string, sandboxId: string): SandboxNetworkMessage | undefined;
  auditLog(): SandboxNetworkAuditEntry[];
  snapshot(): SandboxNetworkSnapshot;
};

export type SandboxNetworkBrokerOptions = {
  security: AgentSecurityController;
  nowMs?: () => number;
  id?: (prefix: "sandbox_msg" | "sandbox_net_audit") => string;
  snapshot?: Partial<SandboxNetworkSnapshot>;
  maxPayloadBytes?: number;
};

const DEFAULT_MAX_PAYLOAD_BYTES = 64_000;

function defaultId(prefix: "sandbox_msg" | "sandbox_net_audit"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cloneMessage(message: SandboxNetworkMessage): SandboxNetworkMessage {
  return {
    ...message,
    payload: clonePayload(message.payload)
  };
}

function cloneAuditEntry(entry: SandboxNetworkAuditEntry): SandboxNetworkAuditEntry {
  return { ...entry };
}

function clonePayload(payload: unknown): unknown {
  if (payload === undefined || payload === null) {
    return payload;
  }

  try {
    return JSON.parse(JSON.stringify(payload)) as unknown;
  } catch {
    return payload;
  }
}

function payloadSizeBytes(payload: unknown): number | undefined {
  try {
    return new TextEncoder().encode(JSON.stringify(payload ?? null)).byteLength;
  } catch {
    return undefined;
  }
}

function sandboxMatchesAgent(session: SandboxSession, agentId: string | undefined): boolean {
  return !agentId || session.agentId === agentId;
}

export function createSandboxNetworkBroker(options: SandboxNetworkBrokerOptions): SandboxNetworkBroker {
  const nowMs = options.nowMs ?? Date.now;
  const id = options.id ?? defaultId;
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
  const messages = (options.snapshot?.messages ?? []).map(cloneMessage);
  const auditEntries = (options.snapshot?.auditLog ?? []).map(cloneAuditEntry);

  function recordAudit(input: SandboxNetworkSendInput, ok: boolean, reason?: SandboxNetworkDenyReason, messageId?: string): void {
    auditEntries.unshift({
      id: id("sandbox_net_audit"),
      timestampMs: nowMs(),
      ok,
      fromSandboxId: input.fromSandboxId,
      toSandboxId: input.toSandboxId,
      fromAgentId: input.fromAgentId,
      ...(input.toAgentId ? { toAgentId: input.toAgentId } : {}),
      topic: input.topic,
      ...(reason ? { reason } : {}),
      ...(messageId ? { messageId } : {})
    });
  }

  function deny(input: SandboxNetworkSendInput, reason: SandboxNetworkDenyReason): SandboxNetworkSendResult {
    recordAudit(input, false, reason);
    return { ok: false, reason };
  }

  function activeMessage(message: SandboxNetworkMessage): boolean {
    if (message.status === "acknowledged") {
      return false;
    }
    if (typeof message.expiresAtMs === "number" && message.expiresAtMs <= nowMs()) {
      message.status = "expired";
      return false;
    }
    return message.status === "delivered";
  }

  function validate(input: SandboxNetworkSendInput): SandboxNetworkDenyReason | undefined {
    const fromSandbox = options.security.getSandboxSession(input.fromSandboxId);
    if (!fromSandbox || fromSandbox.status !== "active") {
      return fromSandbox ? "sandbox_inactive" : "sandbox_not_found";
    }
    const toSandbox = options.security.getSandboxSession(input.toSandboxId);
    if (!toSandbox || toSandbox.status !== "active") {
      return toSandbox ? "sandbox_inactive" : "sandbox_not_found";
    }
    if (!sandboxMatchesAgent(fromSandbox, input.fromAgentId) || !sandboxMatchesAgent(toSandbox, input.toAgentId)) {
      return "agent_mismatch";
    }
    if (!fromSandbox.network || !toSandbox.network) {
      return "sandbox_network_disabled";
    }

    const sendAuthorization = options.security.canUseSandboxTool(input.fromSandboxId, "sandbox.message.send");
    if (!sendAuthorization.ok) {
      return sendAuthorization.reason;
    }
    const receiveAuthorization = options.security.canUseSandboxTool(input.toSandboxId, "sandbox.message.receive");
    if (!receiveAuthorization.ok) {
      return receiveAuthorization.reason;
    }

    const size = payloadSizeBytes(input.payload);
    if (typeof size !== "number") {
      return "invalid_payload";
    }
    if (size > maxPayloadBytes) {
      return "payload_too_large";
    }

    return undefined;
  }

  return {
    send(input) {
      const reason = validate(input);
      if (reason) {
        return deny(input, reason);
      }

      const createdAtMs = nowMs();
      const message: SandboxNetworkMessage = {
        id: id("sandbox_msg"),
        fromSandboxId: input.fromSandboxId,
        toSandboxId: input.toSandboxId,
        fromAgentId: input.fromAgentId,
        ...(input.toAgentId ? { toAgentId: input.toAgentId } : {}),
        topic: input.topic,
        payload: clonePayload(input.payload),
        createdAtMs,
        ...(input.ttlMs ? { expiresAtMs: createdAtMs + Math.max(1, Math.floor(input.ttlMs)) } : {}),
        status: "delivered"
      };
      messages.push(message);
      recordAudit(input, true, undefined, message.id);
      return {
        ok: true,
        message: cloneMessage(message)
      };
    },

    readForSandbox(sandboxId) {
      return messages.filter(message => message.toSandboxId === sandboxId && activeMessage(message)).map(cloneMessage);
    },

    acknowledge(messageId, sandboxId) {
      const message = messages.find(candidate => candidate.id === messageId && candidate.toSandboxId === sandboxId);
      if (!message || !activeMessage(message)) {
        return undefined;
      }
      message.status = "acknowledged";
      return cloneMessage(message);
    },

    auditLog() {
      return auditEntries.map(cloneAuditEntry);
    },

    snapshot() {
      return {
        messages: messages.map(cloneMessage),
        auditLog: auditEntries.map(cloneAuditEntry)
      };
    }
  };
}
