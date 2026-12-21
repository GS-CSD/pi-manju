// Cindy 59ac4ce6, Copyright 2026 XD Inc., Apache-2.0. Bundled and adapted for Studio. See ORIGIN.md.

// retry-escalation.ts
var RETRY_ESCALATION_MAX_COUNT = 30;
var RETRY_ESCALATION_MAX_ELAPSED_MS = 12e4;
var TurnRetryTracker = class {
  turnId = null;
  count = 0;
  firstAt = 0;
  /** 新 turn / turn 终结时复位。 */
  reset() {
    this.turnId = null;
    this.count = 0;
    this.firstAt = 0;
  }
  /** 记录一次 willRetry=true 错误; turnId 变化视为新序列重新计数。 */
  track(turnId, now) {
    if (this.turnId !== turnId) {
      this.turnId = turnId;
      this.count = 0;
      this.firstAt = now;
    }
    this.count += 1;
    const elapsedMs = now - this.firstAt;
    return {
      escalate: this.count >= RETRY_ESCALATION_MAX_COUNT || elapsedMs >= RETRY_ESCALATION_MAX_ELAPSED_MS,
      retryCount: this.count,
      elapsedMs
    };
  }
};

// visibleText.ts
var VISIBLE_PATTERN = /[^\s\p{Cf}\p{Cc}]/u;
function hasUserVisibleText(text) {
  if (typeof text !== "string" || text.length === 0) return false;
  return VISIBLE_PATTERN.test(text);
}

// network-error.ts
function parseReconnectAttemptMessage(message) {
  const match = /\bReconnecting(?:\.{3}|…)\s*(\d+)\s*\/\s*(\d+)\b/i.exec(message);
  if (!match) return null;
  const attempt = Number(match[1]);
  const maxAttempts = Number(match[2]);
  if (!Number.isSafeInteger(attempt) || !Number.isSafeInteger(maxAttempts) || attempt < 1 || maxAttempts < attempt) {
    return null;
  }
  return { attempt, maxAttempts };
}
function isNetworkishErrorMessage(message) {
  return parseReconnectAttemptMessage(message) !== null || /\b50[234]\b|Bad Gateway|\bService(?:\s+is)?(?:\s+temporarily)?\s+Unavailable\b|\bmodel(?:'s)?\s+availability\s+is\s+(?:currently\s+)?degraded\b|Gateway Time-?out|upstream unreachable|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|EAI_AGAIN|fetch failed|network error|socket hang up|AggregateError|Request timed out|^API Error:\s*The operation timed out|^The operation timed out|stream ended before a terminal|Connection error|upstream stream error/i.test(
    message
  );
}

// overload-error.ts
var UPSTREAM_OVERLOAD_REASON = "upstream-overload";
function parseOverloadError(message, errorStatus, codexErrorInfoTag2) {
  if (codexErrorInfoTag2 === "serverOverloaded") return { kind: "capacity" };
  if (errorStatus === 529) return { kind: "overloaded" };
  if (/\bat capacity\b/i.test(message) || /\bcurrently overloaded\b/i.test(message)) {
    return { kind: "capacity" };
  }
  if (/\boverloaded_error\b|\b529\b/.test(message)) return { kind: "overloaded" };
  return null;
}
function isOverloadErrorMessage(message, errorStatus, codexErrorInfoTag2) {
  return parseOverloadError(message, errorStatus, codexErrorInfoTag2) !== null;
}
var OVERLOAD_RETRY_MAX_ATTEMPTS = 4;
var OVERLOAD_RETRY_BASE_DELAY_MS = 2e3;
var OVERLOAD_RETRY_MAX_DELAY_MS = 3e4;
var OVERLOAD_RETRY_JITTER_RATIO = 0.25;
function overloadRetryDelayMs(attempt, random = Math.random) {
  const exponent = Math.max(0, attempt - 1);
  const base = Math.min(
    OVERLOAD_RETRY_BASE_DELAY_MS * 2 ** exponent,
    OVERLOAD_RETRY_MAX_DELAY_MS
  );
  const factor = 1 + (random() * 2 - 1) * OVERLOAD_RETRY_JITTER_RATIO;
  return Math.min(Math.round(base * factor), OVERLOAD_RETRY_MAX_DELAY_MS);
}

// errorRedaction.ts
var PROVIDER_SAFETY_REFUSAL_REASON = "provider-safety-refusal";
var SAFETY_REFUSAL_CODES = /* @__PURE__ */ new Set([
  "content_policy_violation",
  "safety_violation",
  "moderation_blocked",
  "cyber_policy_violation",
  "cyberpolicy",
  "misalignment_policy_violation",
  "misalignmentpolicyviolation",
  "bio_policy_violation",
  "content_filter",
  "content_filtering"
]);
var SAFETY_REFUSAL_STOP_REASONS = /* @__PURE__ */ new Set([
  "content_filter",
  "safety",
  "prohibited_content",
  "blocklist",
  "spii",
  "image_safety",
  "refusal"
]);
var UPSTREAM_ERROR_WRAPPER_PREFIX_RE = /^(?:\s*(?:(?:Azure\s+)?OpenAI\s+API\s+error|Anthropic\s+API\s+error|API\s+Error|SDK\s+API\s+request\s+failed|SDK\s+error|Request\s+rejected|stream\s+disconnected\s+before\s+completion|(?:unexpected\s+status|HTTP(?:\s+status)?)\s*:?\s*\d{3}(?:\s+[A-Za-z][A-Za-z -]{0,32})?|litellm\.\w+Error|\d{3})\s*(?:\(\s*\d{3}\s*\)|\d{3})?\s*[:·—-]?\s*)+/i;
var UPSTREAM_STATUS_SUFFIX_RE = /\s*\((?:HTTP\s+\d{3}(?:,\s*retry\s+\d+\/\d+)?|connection\s+error(?:,\s*retry\s+\d+\/\d+)?)\)\s*$/i;
var ANCHORED_UPSTREAM_SAFETY_TEXT_RE = /^(?:this request was flagged for (?:possible|potential) (?:cybersecurity|cbrn|biological|biosecurity) risk(?:\b|$)|output blocked by content filtering policy(?:\b|$)|(?:invalid prompt:\s*)?(?:your prompt|this request|the response|the output) (?:was )?(?:rejected as a result of our safety system|blocked by our safety system|flagged as potentially violating our usage polic(?:y|ies)|violates our usage polic(?:y|ies))(?:\b|$)|openai(?:'s)? safety system (?:has )?blocked the output stream\b[^\r\n]*\bsafety_violation\b|\[?(?:content_policy_violation|moderation_blocked|cyber_policy_violation|misalignment_policy_violation)\]?(?:\s*[:—.-]|$)|(?:the )?response was blocked due to (?:safety|prohibited content)(?:\b|$)|FinishReason\.SAFETY(?:\b|$))/i;
function unwrapUpstreamErrorBody(sample) {
  const withoutSuffix = sample.trim().replace(UPSTREAM_STATUS_SUFFIX_RE, "").trim();
  return withoutSuffix.replace(UPSTREAM_ERROR_WRAPPER_PREFIX_RE, "").trim();
}
function isParsedSafetyEnvelope(value, depth = 0) {
  if (depth > 10 || value == null) return false;
  if (typeof value === "string") {
    const body = unwrapUpstreamErrorBody(value);
    if (!body) return false;
    if (ANCHORED_UPSTREAM_SAFETY_TEXT_RE.test(body)) return true;
    if (body.startsWith("{") && body.endsWith("}")) {
      try {
        return isParsedSafetyEnvelope(JSON.parse(body), depth + 1);
      } catch {
        return false;
      }
    }
    return false;
  }
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value;
  for (const key of ["code", "type", "decline_code"]) {
    const raw = obj[key];
    if (typeof raw === "string" && SAFETY_REFUSAL_CODES.has(raw.trim().toLowerCase())) {
      return true;
    }
  }
  for (const key of [
    "finish_reason",
    "finishReason",
    "stop_reason",
    "stopReason",
    "blockReason",
    "block_reason"
  ]) {
    const raw = obj[key];
    if (typeof raw === "string" && SAFETY_REFUSAL_STOP_REASONS.has(raw.trim().toLowerCase())) {
      return true;
    }
  }
  if (isParsedSafetyEnvelope(obj.error, depth + 1)) return true;
  if (typeof obj.message === "string" && isParsedSafetyEnvelope(obj.message, depth + 1)) return true;
  if (typeof obj.detail === "string" && isParsedSafetyEnvelope(obj.detail, depth + 1)) return true;
  if (Array.isArray(obj.candidates)) {
    return obj.candidates.some((candidate) => isParsedSafetyEnvelope(candidate, depth + 1));
  }
  return false;
}
function isProviderSafetyRefusalError(message, reason) {
  if (reason === PROVIDER_SAFETY_REFUSAL_REASON) return true;
  if (!message) return false;
  const sample = message.length > 64e3 ? message.slice(0, 64e3) : message;
  return isParsedSafetyEnvelope(sample, 0);
}
var BILLING_CODES = [
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "insufficient_quota"
];
var billingCodes = new Set(BILLING_CODES);
var DETERMINISTIC_USAGE_EXHAUSTION_PATTERNS = [
  // #8705: LiteLLM may retain only the structured error type in the message.
  /\binsufficient_balance_error\b/i,
  /\binsufficient[-_ ]?quota\b/i,
  /\binsufficient.{0,12}\b(?:balance|credit|funds)\b/i,
  /\bquota\b.{0,24}\b(?:exhausted|exceeded|reached)\b/i,
  /\b(?:exhausted|exceeded|reached)\b.{0,24}\bquota\b/i,
  /\busage\s+limit\b/i,
  /\b(?:exceeded[-_]?budget|budget[-_]?exceeded)\b/i,
  /\b(?:account|session|usage)\s+budget\b.{0,16}\b(?:exhausted|exceeded)\b/i,
  /\b(?:exhausted|exceeded)\b.{0,16}\b(?:account|session|usage)\s+budget\b/i,
  // ChatGPT workspace member spend cap (Codex): "You hit your spend cap set by the
  // owner of your workspace". The owner must raise it; waiting does not help.
  /\bspend(?:ing)?[-_ ]?cap\b/i,
  /余额不足|欠费/i
];
function matchesDeterministicUsageExhaustionText(input) {
  return DETERMINISTIC_USAGE_EXHAUSTION_PATTERNS.some((pattern) => pattern.test(input));
}
var MCP_AUTO_BLOCK_REASONS = new Map([
  ...[
    "File-write review needs a concrete destination path.",
    "Command review needs concrete command text.",
    "Network review needs a concrete destination or query.",
    "Unknown actions cannot be reviewed without concrete action details.",
    "File-change review needs concrete paths."
  ].map((reason) => [reason, "MISSING_EVIDENCE"]),
  ["User instructions changed; retry against the current request.", "INSTRUCTIONS_CHANGED"],
  ["User instructions changed; retry against the latest authorization.", "INSTRUCTIONS_CHANGED"],
  ["Current user instructions are not synchronized with task history; automatic authorization is blocked.", "INSTRUCTIONS_CHANGED"],
  ["Directory permissions changed; retry with the current scope.", "PERMISSIONS_CHANGED"],
  ["Delegated authorization changed; retry against the current scope.", "AUTHORIZATION_CHANGED"],
  ["Plugin or task Auto authorization is no longer active.", "AUTHORIZATION_INACTIVE"],
  ["No user request authorizes this action; only reads may run without one.", "NO_USER_AUTHORIZATION"],
  ["Team plan exceeds the supported size; automatic authorization is blocked.", "PLAN_TOO_LARGE"],
  ["Coordinator does not match its registered route.", "PLAN_MISMATCH"],
  ["Worker does not match the active registered plan.", "PLAN_MISMATCH"],
  ["Task working directory changed.", "WORKING_DIRECTORY_CHANGED"],
  ["Host-registered delegated task scope is missing or invalid.", "DELEGATION_MISSING"]
]);

// interrupted.ts
function codexReconnectRecoveryNote(signals) {
  const status = signals.errorStatus;
  const http = status !== void 0 && Number.isInteger(status) && status >= 100 && status <= 599 ? ` (HTTP ${status})` : "";
  return `The model connection stalled during reconnection${http}.` + (signals.pendingToolCount && signals.pendingToolCount > 0 ? " Cindy had unconfirmed tool results at the time of interruption." : "") + " Review the recorded tool results and diagnose any reported failure. If a call has no result, verify its effects before attempting it again. Continue the unfinished work.";
}
var STREAM_TRUNCATION_PATTERN = /connection closed mid-response|response above may be incomplete|stream (?:closed|ended|interrupted) (?:unexpectedly|mid-response)/i;
var OAUTH_ACCOUNT_POOL_UNAVAILABLE_PATTERN = /\bno available oauth accounts\b/i;
function isOAuthAccountPoolUnavailableError(signals) {
  if (signals.errorStatus !== void 0 && signals.errorStatus !== 503) return false;
  return typeof signals.message === "string" && OAUTH_ACCOUNT_POOL_UNAVAILABLE_PATTERN.test(signals.message);
}
function isStreamTruncationError(signals) {
  if (signals.errorStatus !== void 0 && signals.errorStatus !== null) return false;
  if (signals.sdkError !== "server_error") return false;
  const message = signals.message;
  if (typeof message !== "string" || message.length === 0) return false;
  return STREAM_TRUNCATION_PATTERN.test(message);
}
function isAcceptedTurnContinuationOnlyReason(reason) {
  return reason === "turn_no_event_timeout" || reason === "upstream_response_idle_timeout" || reason === "codex_reconnect_stalled" || reason === "acp-agent-exited";
}
function isInterruptedTurnError(signals) {
  if (isOAuthAccountPoolUnavailableError(signals)) return false;
  const reason = typeof signals.reason === "string" ? signals.reason : "";
  if (signals.codexErrorInfo === "cyberPolicy" || signals.codexErrorInfo === "misalignmentPolicyViolation" || signals.sdkError === "content_filter" || isProviderSafetyRefusalError(typeof signals.message === "string" ? signals.message : "", reason)) {
    return false;
  }
  if (reason === UPSTREAM_OVERLOAD_REASON || reason === "acp-overloaded" || reason === "empty-response" || isAcceptedTurnContinuationOnlyReason(reason)) {
    return true;
  }
  if (reason.length > 0 && reason !== "acp-request-failed") return false;
  if (signals.usageLimit === true || signals.codexErrorInfo === "usageLimitExceeded" || signals.codexErrorInfo === "rateLimitExceeded") {
    return false;
  }
  const status = signals.errorStatus;
  if (status !== void 0 && status >= 400 && status < 500) return false;
  if ([
    "authentication_failed",
    "authentication_error",
    "billing_error",
    "rate_limit",
    "invalid_request",
    "permission_error",
    "insufficient_quota",
    "context_length_exceeded"
  ].includes(signals.sdkError ?? "")) return false;
  if ([502, 503, 504, 529].includes(status ?? 0)) return true;
  if (isStreamTruncationError(signals)) return true;
  const message = signals.message;
  if (typeof message !== "string" || message.length === 0) return false;
  if (isNetworkishErrorMessage(message)) return true;
  return isOverloadErrorMessage(message, signals.errorStatus ?? void 0);
}
var INTERRUPTED_TURN_MAX_CONSECUTIVE_ATTEMPTS = 5;
var INTERRUPTED_TURN_MAX_EPISODE_ATTEMPTS = 20;
var INTERRUPTED_TURN_EPISODE_WINDOW_MS = 30 * 6e4;
var RESUME_BACKOFF_BASE_MS = 3e3;
var RESUME_BACKOFF_MAX_MS = 2e4;
var RESUME_BACKOFF_JITTER_RATIO = 0.25;
function interruptedTurnResumeDelayMs(attempt, random = Math.random) {
  const exponent = Math.max(0, attempt - 1);
  const base = Math.min(RESUME_BACKOFF_BASE_MS * 2 ** exponent, RESUME_BACKOFF_MAX_MS);
  const factor = 1 + (random() * 2 - 1) * RESUME_BACKOFF_JITTER_RATIO;
  return Math.min(Math.round(base * factor), RESUME_BACKOFF_MAX_MS);
}
var InterruptedTurnAutoResumeGuard = class {
  constructor(deps) {
    this.deps = deps;
  }
  sessions = /* @__PURE__ */ new Map();
  /**
   * Consume the same bounded budget for recovery paths that do not create a
   * normal interrupted-turn attempt token (for example provider-group
   * failover). Progress and real user input still reset the same counters.
   */
  claimExternalAutomaticRecovery(sessionId) {
    const s = this.state(sessionId);
    const now = this.now();
    const episodeAttempts = this.pruneEpisodeWindow(s, now);
    const exhaustedReason = episodeAttempts >= INTERRUPTED_TURN_MAX_EPISODE_ATTEMPTS ? "episode" : s.consecutiveAttempts >= INTERRUPTED_TURN_MAX_CONSECUTIVE_ATTEMPTS ? "consecutive" : null;
    if (exhaustedReason) {
      if (!s.exhaustedWarned) {
        s.exhaustedWarned = true;
        this.deps.log.warn("automatic recovery budget exhausted", {
          sessionId,
          reason: exhaustedReason,
          consecutiveAttempts: s.consecutiveAttempts,
          episodeAttempts
        });
      }
      return {
        action: "exhausted",
        reason: exhaustedReason,
        consecutiveAttempts: s.consecutiveAttempts,
        episodeAttempts
      };
    }
    s.consecutiveAttempts += 1;
    s.episodeAttemptTimestamps.push(now);
    s.sessionTotalResumes += 1;
    s.externalRecoveryClaims += 1;
    return {
      action: "allow",
      attempt: s.consecutiveAttempts,
      maxAttempts: INTERRUPTED_TURN_MAX_CONSECUTIVE_ATTEMPTS,
      episodeAttempt: s.episodeAttemptTimestamps.length,
      maxEpisodeAttempts: INTERRUPTED_TURN_MAX_EPISODE_ATTEMPTS
    };
  }
  /** Return a provider-group reservation declined before it became a real resume. */
  releaseExternalAutomaticRecovery(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s || s.externalRecoveryClaims <= 0) return false;
    s.externalRecoveryClaims -= 1;
    s.consecutiveAttempts = Math.max(0, s.consecutiveAttempts - 1);
    s.episodeAttemptTimestamps.pop();
    s.sessionTotalResumes = Math.max(0, s.sessionTotalResumes - 1);
    const episodeAttempts = this.pruneEpisodeWindow(s, this.now());
    if (s.exhaustedWarned && episodeAttempts < INTERRUPTED_TURN_MAX_EPISODE_ATTEMPTS && s.consecutiveAttempts < INTERRUPTED_TURN_MAX_CONSECUTIVE_ATTEMPTS) {
      s.exhaustedWarned = false;
    }
    return true;
  }
  /** Mark a provider-group reservation as used by a real group handoff. */
  commitExternalAutomaticRecovery(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s || s.externalRecoveryClaims <= 0) return false;
    s.externalRecoveryClaims -= 1;
    return true;
  }
  isBudgetExhausted(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    const episodeAttempts = this.pruneEpisodeWindow(s, this.now());
    return Boolean(s.exhaustedWarned && (episodeAttempts >= INTERRUPTED_TURN_MAX_EPISODE_ATTEMPTS || s.consecutiveAttempts >= INTERRUPTED_TURN_MAX_CONSECUTIVE_ATTEMPTS));
  }
  now() {
    return this.deps.now ? this.deps.now() : Date.now();
  }
  pruneEpisodeWindow(s, now, maxEpisodeAttempts = INTERRUPTED_TURN_MAX_EPISODE_ATTEMPTS, maxConsecutiveAttempts = INTERRUPTED_TURN_MAX_CONSECUTIVE_ATTEMPTS) {
    if (s.episodeAttemptTimestamps.length > 0) {
      const cutoff = now - INTERRUPTED_TURN_EPISODE_WINDOW_MS;
      s.episodeAttemptTimestamps = s.episodeAttemptTimestamps.filter((ts) => ts > cutoff);
    }
    if (s.exhaustedWarned && s.episodeAttemptTimestamps.length < maxEpisodeAttempts && s.consecutiveAttempts < maxConsecutiveAttempts) {
      s.exhaustedWarned = false;
    }
    return s.episodeAttemptTimestamps.length;
  }
  state(sessionId) {
    let s = this.sessions.get(sessionId);
    if (!s) {
      s = {
        consecutiveAttempts: 0,
        episodeAttemptTimestamps: [],
        sessionTotalResumes: 0,
        lastTurnStartAt: 0,
        lastUserSendAt: 0,
        currentAttemptToken: null,
        pendingAttemptToken: null,
        sourceSwitched: false,
        exhaustedWarned: false,
        externalRecoveryClaims: 0
      };
      this.sessions.set(sessionId, s);
    }
    return s;
  }
  /**
   * 模型产出了实质内容（assistant 文本 / 工具调用）→ 连续失败计数归零。
   *
   * 这是整个额度模型的核心：**判据是「是否在推进」**。调用点必须只覆盖真实产出，
   * 不能把 thinking / 空消息 / 我们自己补发的续跑指令算进去，否则计数永不累积、
   * 「连不上就停下」这条保证会失效。
   *
   * 热路径友好：O(1)、无 IO、无日志（每条 assistant 消息与每次工具调用都会调）。
   */
  noteProgress(sessionId, attemptToken) {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    if (attemptToken !== void 0) {
      if (s.currentAttemptToken !== attemptToken) return false;
    } else if (s.currentAttemptToken !== null) {
      return false;
    }
    if (s.consecutiveAttempts === 0) return true;
    s.consecutiveAttempts = 0;
    s.exhaustedWarned = false;
    return true;
  }
  /** A confirmed source change starts a fresh consecutive retry budget, but keeps the episode total. */
  noteSourceSwitched(sessionId, attemptToken) {
    if (this.noteProgress(sessionId, attemptToken)) {
      const s = this.sessions.get(sessionId);
      if (s) s.sourceSwitched = true;
    }
  }
  /**
   * 真实用户消息发出 → 连续失败计数与滑动时间窗一并归零（人工介入是新起点）。
   * 自动补发的续跑指令**绝不能**调用本方法（调用方靠 `isAutoResumeUserMessage`
   * 排除），否则等于自己给自己重置，连续失败上限就形同虚设。
   */
  noteUserSend(sessionId) {
    const s = this.state(sessionId);
    s.consecutiveAttempts = 0;
    s.episodeAttemptTimestamps = [];
    s.currentAttemptToken = null;
    s.pendingAttemptToken = null;
    s.sourceSwitched = false;
    s.exhaustedWarned = false;
    s.externalRecoveryClaims = 0;
    s.lastUserSendAt = this.now();
  }
  /**
   * 后台自动输入（定时任务、协同消息、工具直投等，非自动续跑）开启新一轮独立 turn：
   * 重置上一轮残留的连续失败计数与陈旧 attempt 归属，避免早先的连续失败让后续新轮次
   * 0 次重试直接报错；同时保留滑动时间窗内的 episodeAttemptTimestamps，不推进
   * lastUserSendAt，确保自动输入无法绕过窗口硬上限。
   */
  noteAutomaticTurn(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    s.consecutiveAttempts = 0;
    s.currentAttemptToken = null;
    s.pendingAttemptToken = null;
    s.sourceSwitched = false;
    s.externalRecoveryClaims = 0;
    this.pruneEpisodeWindow(s, this.now());
  }
  /**
   * 新 turn 开始，记录时间做陈旧判定。
   *
   * 未携带 host token 的 status 可能只是 terminal error 之后补发的旧事件，不能清掉
   * 已排期的自动续跑；生产事件转发会据 token 选择性清理，旧测试/其它显式调用保持
   * 默认清 pending 的兼容语义。
   */
  noteTurnStarted(sessionId, opts) {
    const s = this.state(sessionId);
    s.lastTurnStartAt = this.now();
    if (opts?.clearPending === false) return;
    s.pendingAttemptToken = null;
  }
  /**
   * 自动续跑真正产生了属于自己的首个事件。
   *
   * 不能只依赖 status(isRunning=true)：Pi 进程退出、Claude 空响应等路径可能直接
   * 发 terminal error。首个带 token 的事件就是 provider 已接受该 attempt 的最早
   * 可靠边界；清 pending 后，下一次 terminal error 才能继续消耗预算，而旧 token
   * 或真人接管后的迟到事件不会碰当前 attempt。
   */
  noteAttemptEvent(sessionId, attemptToken) {
    const s = this.sessions.get(sessionId);
    if (!s || s.currentAttemptToken !== attemptToken) return false;
    if (s.pendingAttemptToken !== attemptToken) return false;
    s.pendingAttemptToken = null;
    s.lastTurnStartAt = this.now();
    return true;
  }
  /**
   * 自动续跑 turn 到达终态后退休 token owner。
   *
   * 首个 token 事件只证明 provider 已接受 attempt，不能在那里清 owner：同一个
   * turn 后续的 text/tool_use 仍需用该 token 结算。终态之后再清 owner，既拒绝
   * 迟到的旧 token 事件，也允许后续 scheduler/goal/Orca 等无 token 自动 turn 的
   * 实质产出重置连续失败计数。
   */
  noteAttemptSettled(sessionId, attemptToken) {
    const s = this.sessions.get(sessionId);
    if (!s || s.currentAttemptToken !== attemptToken) return false;
    s.currentAttemptToken = null;
    s.pendingAttemptToken = null;
    return true;
  }
  /**
   * 自动续跑投递失败时清 pending，避免卡死后续决策。
   * 计数不回退（安全方向：宁可少试一次，不可无限试）。
   */
  noteResumeSendFailed(sessionId, attemptToken) {
    const s = this.state(sessionId);
    if (s.currentAttemptToken !== attemptToken || s.pendingAttemptToken !== attemptToken) {
      return false;
    }
    s.pendingAttemptToken = null;
    s.currentAttemptToken = null;
    return true;
  }
  /**
   * 会话被重置（/clear）或中止（abort）时调用。清 pendingResume 并记录时刻，使
   * 退避窗口内已排期的续跑判为 superseded，不往清空 / 已喊停的会话里注入消息。
   * 连续计数一并归零：那是上一段上下文的账。
   */
  noteSessionReset(sessionId) {
    const s = this.state(sessionId);
    s.currentAttemptToken = null;
    s.pendingAttemptToken = null;
    s.consecutiveAttempts = 0;
    s.episodeAttemptTimestamps = [];
    s.sourceSwitched = false;
    s.exhaustedWarned = false;
    s.externalRecoveryClaims = 0;
    s.lastUserSendAt = this.now();
  }
  /** 迟到的异步结果只能结算自己那一轮。 */
  isCurrentAttempt(sessionId, attemptToken) {
    return this.sessions.get(sessionId)?.currentAttemptToken === attemptToken;
  }
  /**
   * 对一次「turn 被打断」做决策。`erroredAt` 是该 terminal error 的观察时刻，用于
   * 陈旧判定（其后用户已发消息 / 新 turn 已开始 → superseded）。
   *
   * 返回 resume 时已内部累加计数并置 pendingResume，调用方负责在 `delayMs` 后实际
   * 补发，并在补发前**再复核一次**会话状态（退避窗口内用户介入的概率不低）。
   */
  onInterruptedTurn(sessionId, erroredAt, options) {
    const s = this.state(sessionId);
    if (!(options?.enabled ?? this.deps.isEnabled(sessionId))) {
      this.deps.log.debug("interrupted-turn auto-resume disabled by kill switch", { sessionId });
      return { action: "skip", why: "disabled" };
    }
    if (s.pendingAttemptToken !== null) {
      this.deps.log.debug("interrupted-turn duplicate error while resume pending", { sessionId });
      return { action: "skip", why: "pending" };
    }
    if (s.lastUserSendAt > erroredAt || s.lastTurnStartAt > erroredAt) {
      this.deps.log.debug("interrupted-turn resume superseded by newer activity", {
        sessionId,
        erroredAt,
        lastUserSendAt: s.lastUserSendAt,
        lastTurnStartAt: s.lastTurnStartAt
      });
      return { action: "skip", why: "superseded" };
    }
    const now = this.now();
    const maxEpisodeAttempts = options?.maxEpisodeAttempts ?? INTERRUPTED_TURN_MAX_EPISODE_ATTEMPTS;
    const maxConsecutiveAttempts = options?.maxConsecutiveAttempts ?? INTERRUPTED_TURN_MAX_CONSECUTIVE_ATTEMPTS;
    const episodeAttempts = this.pruneEpisodeWindow(s, now, maxEpisodeAttempts, maxConsecutiveAttempts);
    const exhaustedReason = episodeAttempts >= maxEpisodeAttempts ? "episode" : s.consecutiveAttempts >= maxConsecutiveAttempts ? "consecutive" : null;
    if (exhaustedReason) {
      if (!s.exhaustedWarned) {
        s.exhaustedWarned = true;
        this.deps.log.warn(
          "interrupted-turn auto-resume exhausted",
          {
            sessionId,
            reason: exhaustedReason,
            consecutiveAttempts: s.consecutiveAttempts,
            episodeAttempts
          }
        );
      }
      return {
        action: "exhausted",
        reason: exhaustedReason,
        consecutiveAttempts: s.consecutiveAttempts,
        episodeAttempts
      };
    }
    s.consecutiveAttempts += 1;
    s.episodeAttemptTimestamps.push(now);
    const nextEpisodeAttempts = s.episodeAttemptTimestamps.length;
    s.sessionTotalResumes += 1;
    const attemptToken = s.sessionTotalResumes;
    s.currentAttemptToken = attemptToken;
    s.pendingAttemptToken = attemptToken;
    const attempt = s.consecutiveAttempts;
    const delayMs = interruptedTurnResumeDelayMs(attempt, this.deps.random);
    this.deps.log.debug("interrupted-turn auto-resume granted", {
      sessionId,
      attempt,
      maxAttempts: maxConsecutiveAttempts,
      episodeAttempt: nextEpisodeAttempts,
      maxEpisodeAttempts,
      sessionTotal: s.sessionTotalResumes,
      attemptToken,
      delayMs
    });
    return {
      action: "resume",
      attempt,
      maxAttempts: maxConsecutiveAttempts,
      episodeAttempt: nextEpisodeAttempts,
      maxEpisodeAttempts,
      sessionTotal: s.sessionTotalResumes,
      attemptToken,
      delayMs,
      ...s.sourceSwitched ? { sourceSwitched: true } : {}
    };
  }
};

// protocol.ts
function codexErrorInfoTag(info) {
  if (typeof info === "string") return info;
  if (info && typeof info === "object" && !Array.isArray(info)) {
    const keys = Object.keys(info);
    return keys.length === 1 ? keys[0] : void 0;
  }
  return void 0;
}

// rate.ts
var TERMINAL_RATE_LIMIT_RETRY_MAX_ATTEMPTS = 2;
var TERMINAL_RATE_LIMIT_RETRY_BASE_DELAY_MS = 15e3;
var TERMINAL_RATE_LIMIT_RETRY_MAX_DELAY_MS = 3e4;
var TERMINAL_RATE_LIMIT_RETRY_JITTER_RATIO = 0.25;
var RETRY_LIMIT_EXHAUSTED_PATTERN = /\b(?:exceeded\s+(?:the\s+)?retry\s+limit|retry\s+limit\s+exceeded|too\s+many\s+failed\s+attempts)\b/i;
function responseTooManyFailedAttemptsStatus(info) {
  if (!info || typeof info !== "object" || Array.isArray(info)) return void 0;
  if (!("responseTooManyFailedAttempts" in info)) return void 0;
  const detail = info.responseTooManyFailedAttempts;
  return typeof detail?.httpStatusCode === "number" ? detail.httpStatusCode : void 0;
}
function isTerminalRateLimitRetryExhaustion(message, errorStatus, info) {
  const tag = codexErrorInfoTag(info);
  if (tag === "usageLimitExceeded" || tag === "sessionBudgetExceeded") return false;
  if (matchesDeterministicUsageExhaustionText(message)) {
    return false;
  }
  const status = responseTooManyFailedAttemptsStatus(info) ?? errorStatus ?? (tag === "rateLimitExceeded" ? 429 : void 0);
  if (status !== 429) return false;
  return tag === "responseTooManyFailedAttempts" || RETRY_LIMIT_EXHAUSTED_PATTERN.test(message);
}
function terminalRateLimitRetryDelayMs(attempt, random = Math.random) {
  const exponent = Math.max(0, attempt - 1);
  const base = Math.min(
    TERMINAL_RATE_LIMIT_RETRY_BASE_DELAY_MS * 2 ** exponent,
    TERMINAL_RATE_LIMIT_RETRY_MAX_DELAY_MS
  );
  const factor = 1 + (random() * 2 - 1) * TERMINAL_RATE_LIMIT_RETRY_JITTER_RATIO;
  return Math.min(
    Math.round(base * factor),
    TERMINAL_RATE_LIMIT_RETRY_MAX_DELAY_MS
  );
}

// syntheticTrigger.ts
var UI_ACTION_TRIGGER_PREFIX = "[UI_ACTION_TRIGGER]";
var CONTINUE_COMMON = " Review the conversation above to determine how far the task progressed, then continue from where it left off. Do not repeat steps that already completed and had external effects (messages or comments already sent, commits already pushed, files already written).";
var CONTINUE_AFTER_APP_EXIT_PROMPT = `${UI_ACTION_TRIGGER_PREFIX} The previous turn was interrupted because the app exited mid-run.` + CONTINUE_COMMON;
var CONTINUE_AFTER_ERROR_PROMPT = `${UI_ACTION_TRIGGER_PREFIX} The previous turn errored partway through.` + CONTINUE_COMMON;
export {
  CONTINUE_AFTER_ERROR_PROMPT,
  InterruptedTurnAutoResumeGuard,
  OVERLOAD_RETRY_MAX_ATTEMPTS,
  RETRY_ESCALATION_MAX_COUNT,
  RETRY_ESCALATION_MAX_ELAPSED_MS,
  TERMINAL_RATE_LIMIT_RETRY_MAX_ATTEMPTS,
  TurnRetryTracker,
  codexErrorInfoTag,
  codexReconnectRecoveryNote,
  hasUserVisibleText,
  isAcceptedTurnContinuationOnlyReason,
  isInterruptedTurnError,
  isProviderSafetyRefusalError,
  isTerminalRateLimitRetryExhaustion,
  matchesDeterministicUsageExhaustionText,
  overloadRetryDelayMs,
  parseOverloadError,
  parseReconnectAttemptMessage,
  terminalRateLimitRetryDelayMs
};
