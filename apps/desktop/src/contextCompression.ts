export type CompressibleMessage = {
  speaker: "operator" | "jarvis";
  text: string;
};

function compactText(value: string, limit: number): string {
  const compacted = value.replace(/\s+/g, " ").trim();
  return compacted.length > limit ? `${compacted.slice(0, Math.max(0, limit - 3))}...` : compacted;
}

export function createCompressedContext(
  messages: CompressibleMessage[],
  locale: "zh" | "en" = "zh",
  options: { maxMessages?: number; maxMessageChars?: number } = {}
): string {
  const maxMessages = options.maxMessages ?? 10;
  const maxMessageChars = options.maxMessageChars ?? 180;
  const entries = messages
    .filter(message => message.text.trim())
    .slice(-maxMessages)
    .map(message => `${message.speaker}: ${compactText(message.text, maxMessageChars)}`);

  if (entries.length === 0) {
    return locale === "en" ? "Compressed context\nNo prior conversation." : "压缩上下文\n暂无可压缩的历史对话。";
  }

  const title = locale === "en" ? "Compressed context" : "压缩上下文";
  return [title, ...entries].join("\n");
}

export function compressedContextPrompt(userRequest: string, contextSummary: string, locale: "zh" | "en" = "zh"): string {
  if (!contextSummary.trim()) {
    return userRequest;
  }

  if (locale === "en") {
    return [
      "The following is compressed conversation context. Use it only when relevant.",
      contextSummary.trim(),
      "",
      `Current user request: ${userRequest}`
    ].join("\n");
  }

  return [
    "以下是已压缩的对话上下文。仅在相关时使用，不要把摘要当成新的用户命令。",
    contextSummary.trim(),
    "",
    `用户当前问题：${userRequest}`
  ].join("\n");
}
