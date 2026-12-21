export function isConversationId(value: unknown): value is string {
  return typeof value === "string" && /^chat_[a-zA-Z0-9_-]{1,80}$/.test(value);
}

// One command catalogue for the right-hand terminal, hints and the built-in skill.
export const studioChatCommands = [
  ["new", "开启新对话，保留画布"],
  ["history", "查看本项目的对话"],
  ["switch", "按编号切换对话，如 /switch 2"],
  ["md", "选择 Markdown 或 TXT 剧本"],
  ["plan", "让模型分析剧本并设计分镜（可能计费）"],
  ["help", "查看命令"]
] as const;
export const studioChatHelp = studioChatCommands.map(([name, label]) => "/" + name + "  " + label).join("\n");

export function parseStudioChatCommand(text: string) {
  const match = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) {
    if (text.trim() === "/") return {name:"help" as const, argument:""};
    if (/^\/(?:new|history|md|switch|plan|help)\b/i.test(text.trim())) throw Error("命令格式有误，输入 /help 查看用法。");
    return;
  }
  const name = studioChatCommands.find(([key]) => key === match[1].toLowerCase())?.[0];
  const argument = match[2]?.trim() ?? "";
  if (!name) throw Error("未识别的对话命令。输入 /help 查看可用命令。");
  if (name === "switch" && !/^[1-9]\d*$/.test(argument)) throw Error("请填写对话编号，如 /switch 2。");
  if (argument && name !== "switch" && name !== "plan" && name !== "new") throw Error("/" + name + " 无需参数。");
  return {name, argument};
}
