export type AgentSecurityCapability = string;
export type SandboxMode = "read-only" | "workspace-write" | "full-access";
export type SandboxStatus = "active" | "stopped";

export type CapabilityTokenInput = {
  permissionRequestId: string;
  agentId: string;
  toolCallId: string;
  capability: AgentSecurityCapability;
  allowedPaths?: string[];
  ttlMs: number;
  oneShot?: boolean;
};

export type CapabilityToken = {
  id: string;
  permissionRequestId: string;
  agentId: string;
  toolCallId: string;
  capability: AgentSecurityCapability;
  allowedPaths: string[];
  issuedAtMs: number;
  expiresAtMs: number;
  oneShot: boolean;
  consumedAtMs?: number;
};

export type SandboxResourceLimits = {
  timeoutMs?: number;
  maxMemoryMb?: number;
  maxOutputBytes?: number;
};

export type SandboxSessionInput = {
  agentId: string;
  cwd: string;
  mode: SandboxMode;
  allowedTools: string[];
  allowedPaths: string[];
  network: boolean;
  resourceLimits?: SandboxResourceLimits;
};

export type SandboxSession = SandboxSessionInput & {
  id: string;
  status: SandboxStatus;
  createdAtMs: number;
  stoppedAtMs?: number;
  stopReason?: string;
};

export type AgentSecurityDenyReason =
  | "capability_token_not_found"
  | "capability_token_expired"
  | "capability_token_consumed"
  | "agent_mismatch"
  | "tool_call_mismatch"
  | "capability_mismatch"
  | "path_not_allowed"
  | "sandbox_not_found"
  | "sandbox_inactive"
  | "tool_not_allowed";

export type AgentSecurityAuthorizationInput = {
  tokenId: string;
  agentId: string;
  toolCallId: string;
  capability: AgentSecurityCapability;
  path?: string;
};

export type AgentSecurityAuthorizationResult =
  | {
      ok: true;
      token: CapabilityToken;
    }
  | {
      ok: false;
      reason: AgentSecurityDenyReason;
    };

export type SandboxToolAuthorizationResult =
  | {
      ok: true;
      sandbox: SandboxSession;
    }
  | {
      ok: false;
      reason: AgentSecurityDenyReason;
    };

export type AgentSecuritySnapshot = {
  capabilityTokens: CapabilityToken[];
  sandboxSessions: SandboxSession[];
};

export type AgentSecurityController = {
  issueCapabilityToken(input: CapabilityTokenInput): CapabilityToken;
  authorizeToolCall(input: AgentSecurityAuthorizationInput): AgentSecurityAuthorizationResult;
  createSandboxSession(input: SandboxSessionInput): SandboxSession;
  getSandboxSession(id: string): SandboxSession | undefined;
  stopSandboxSession(id: string, reason?: string): SandboxSession;
  canUseSandboxTool(sandboxId: string, tool: string, path?: string): SandboxToolAuthorizationResult;
  snapshot(): AgentSecuritySnapshot;
};

export type AgentSecurityControllerOptions = {
  nowMs?: () => number;
  id?: (prefix: "cap" | "sandbox") => string;
  snapshot?: AgentSecuritySnapshot;
};

function cloneCapabilityToken(token: CapabilityToken): CapabilityToken {
  return {
    ...token,
    allowedPaths: [...token.allowedPaths]
  };
}

function cloneSandboxSession(session: SandboxSession): SandboxSession {
  return {
    ...session,
    allowedTools: [...session.allowedTools],
    allowedPaths: [...session.allowedPaths],
    resourceLimits: session.resourceLimits ? { ...session.resourceLimits } : undefined
  };
}

function defaultId(prefix: "cap" | "sandbox"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizePath(value: string): string {
  const normalizedSlashes = value.trim().replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
  let prefix = "";
  let rest = normalizedSlashes;

  if (/^[a-z]:\//.test(rest)) {
    prefix = rest.slice(0, 3);
    rest = rest.slice(3);
  } else if (/^[a-z]:$/.test(rest)) {
    return rest;
  } else if (rest.startsWith("/")) {
    prefix = "/";
    rest = rest.slice(1);
  }

  const parts: string[] = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      if (parts.length > 0 && parts.at(-1) !== "..") {
        parts.pop();
      } else {
        parts.push(part);
      }
      continue;
    }
    parts.push(part);
  }

  const normalized = `${prefix}${parts.join("/")}`.replace(/\/+$/g, "");
  return normalized || prefix.replace(/\/+$/g, "") || ".";
}

function pathIsAllowed(path: string | undefined, allowedPaths: string[]): boolean {
  if (!path || allowedPaths.length === 0) {
    return true;
  }

  const candidate = normalizePath(path);
  return allowedPaths.some(allowedPath => {
    const allowed = normalizePath(allowedPath);
    return candidate === allowed || candidate.startsWith(`${allowed}/`);
  });
}

export function createAgentSecurityController(options: AgentSecurityControllerOptions = {}): AgentSecurityController {
  const nowMs = options.nowMs ?? Date.now;
  const id = options.id ?? defaultId;
  const capabilityTokensById = new Map(
    (options.snapshot?.capabilityTokens ?? []).map(token => [token.id, cloneCapabilityToken(token)])
  );
  const sandboxSessionsById = new Map(
    (options.snapshot?.sandboxSessions ?? []).map(session => [session.id, cloneSandboxSession(session)])
  );

  function activeToken(input: AgentSecurityAuthorizationInput): CapabilityToken | AgentSecurityAuthorizationResult {
    const token = capabilityTokensById.get(input.tokenId);
    if (!token) {
      return { ok: false, reason: "capability_token_not_found" };
    }
    if (token.expiresAtMs <= nowMs()) {
      return { ok: false, reason: "capability_token_expired" };
    }
    if (token.oneShot && typeof token.consumedAtMs === "number") {
      return { ok: false, reason: "capability_token_consumed" };
    }
    if (token.agentId !== input.agentId) {
      return { ok: false, reason: "agent_mismatch" };
    }
    if (token.toolCallId !== input.toolCallId) {
      return { ok: false, reason: "tool_call_mismatch" };
    }
    if (token.capability !== input.capability) {
      return { ok: false, reason: "capability_mismatch" };
    }
    if (!pathIsAllowed(input.path, token.allowedPaths)) {
      return { ok: false, reason: "path_not_allowed" };
    }
    return token;
  }

  return {
    issueCapabilityToken(input) {
      const issuedAtMs = nowMs();
      const token: CapabilityToken = {
        ...input,
        id: id("cap"),
        allowedPaths: [...(input.allowedPaths ?? [])],
        issuedAtMs,
        expiresAtMs: issuedAtMs + Math.max(1, Math.floor(input.ttlMs)),
        oneShot: input.oneShot ?? true
      };
      capabilityTokensById.set(token.id, token);
      return cloneCapabilityToken(token);
    },

    authorizeToolCall(input) {
      const token = activeToken(input);
      if ("ok" in token) {
        return token;
      }

      if (token.oneShot) {
        token.consumedAtMs = nowMs();
      }
      return {
        ok: true,
        token: cloneCapabilityToken(token)
      };
    },

    createSandboxSession(input) {
      const session: SandboxSession = {
        ...input,
        id: id("sandbox"),
        status: "active",
        createdAtMs: nowMs(),
        allowedTools: [...input.allowedTools],
        allowedPaths: [...input.allowedPaths],
        resourceLimits: input.resourceLimits ? { ...input.resourceLimits } : undefined
      };
      sandboxSessionsById.set(session.id, session);
      return cloneSandboxSession(session);
    },

    getSandboxSession(sessionId) {
      const session = sandboxSessionsById.get(sessionId);
      return session ? cloneSandboxSession(session) : undefined;
    },

    stopSandboxSession(sessionId, reason) {
      const session = sandboxSessionsById.get(sessionId);
      if (!session) {
        throw new Error(`Sandbox session ${sessionId} was not found.`);
      }
      session.status = "stopped";
      session.stoppedAtMs = nowMs();
      session.stopReason = reason;
      return cloneSandboxSession(session);
    },

    canUseSandboxTool(sandboxId, tool, path) {
      const session = sandboxSessionsById.get(sandboxId);
      if (!session) {
        return { ok: false, reason: "sandbox_not_found" };
      }
      if (session.status !== "active") {
        return { ok: false, reason: "sandbox_inactive" };
      }
      if (!session.allowedTools.includes(tool)) {
        return { ok: false, reason: "tool_not_allowed" };
      }
      if (!pathIsAllowed(path, session.allowedPaths)) {
        return { ok: false, reason: "path_not_allowed" };
      }
      return {
        ok: true,
        sandbox: cloneSandboxSession(session)
      };
    },

    snapshot() {
      return {
        capabilityTokens: [...capabilityTokensById.values()].map(cloneCapabilityToken),
        sandboxSessions: [...sandboxSessionsById.values()].map(cloneSandboxSession)
      };
    }
  };
}
